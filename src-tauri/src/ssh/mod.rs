//! SSH 客户端模块 - 基于 russh（纯 Rust，零 OpenSSL）
//!
//! 设计目标：
//! - 异步优先（tokio 运行时）
//! - 连接复用（同一主机多个会话共享连接）
//! - 自动重连（带退避策略）
//! - 主机密钥验证（TOFU + 持久化）
//! - 极低开销（不维护长连接池，按需连接）

pub mod client;
pub mod session;
pub mod command;
pub mod port_forward;
pub mod config_parser;
pub mod history;
pub mod autocomplete;
pub mod known_hosts;
pub mod proxy_jump;
pub mod audit;
pub mod recording;

use std::sync::Arc;
use std::time::Instant;
use tokio::sync::RwLock;
use tauri::{AppHandle, Manager, State};
use serde_json::json;

use crate::config::ConfigState;
use crate::{Error, Result};

pub use client::SshClient;
pub use session::{SshSession, SessionManager};
pub use command::CommandResult;
pub use config_parser::{SshConfig, HostConfig};
pub use history::{CommandHistory, HistoryEntry};
use audit::{AuditCategory, AuditFilter, AuditLog, AuditRecord, AuditStatus};
pub use recording::{RecordingStore, TerminalRecording, TerminalRecordingSummary};
use port_forward::{ForwardRule, PortForwardManager, RemoteForwardEvent};

/// 应用状态：会话 + 自动补全 + 历史
#[derive(Clone)]
pub struct SshState {
    pub sessions: Arc<SessionManager>,
    pub autocomplete: Arc<RwLock<autocomplete::AutocompleteEngine>>,
    pub history: Arc<RwLock<history::CommandHistory>>,
    pub audit: Arc<AuditLog>,
    pub recordings: Arc<RecordingStore>,
    pub forwards: Arc<PortForwardManager>,
}

impl SshState {
    pub fn new() -> Self {
        let sessions = Arc::new(SessionManager::new());
        let recordings = sessions.recordings();
        let forwards = Arc::new(PortForwardManager::new());

        // 远程端口转发事件通道：ClientHandler -> PortForwardManager
        let (remote_tx, mut remote_rx) = tokio::sync::mpsc::unbounded_channel::<RemoteForwardEvent>();
        sessions.set_forward_event_tx(remote_tx.clone());
        let forwards_for_receiver = forwards.clone();
        tauri::async_runtime::spawn(async move {
            while let Some(event) = remote_rx.recv().await {
                forwards_for_receiver.handle_remote_event(event).await;
            }
        });

        Self {
            sessions,
            autocomplete: Arc::new(RwLock::new(autocomplete::AutocompleteEngine::new())),
            history: Arc::new(RwLock::new(CommandHistory::new().unwrap_or_default())),
            audit: Arc::new(AuditLog::new(500)),
            recordings,
            forwards,
        }
    }
}

impl Default for SshState {
    fn default() -> Self {
        Self::new()
    }
}

/// 注册 Tauri 命令
pub fn register_commands(app: &AppHandle) -> Result<()> {
    // 初始化状态
    let state = SshState::new();
    state.sessions.set_app_handle(app.clone());
    app.manage(state);

    log::info!("📡 SSH module commands registered");
    Ok(())
}

// ============ Tauri Commands ============

pub(crate) async fn record_audit(audit: &AuditLog, record: AuditRecord) {
    if let Err(e) = audit.record(record).await {
        log::warn!("Failed to write audit event: {}", e);
    }
}

/// 连接 SSH（在线程池中执行，避免阻塞 Tauri 主线程）
#[tauri::command]
pub async fn ssh_connect(
    state: State<'_, SshState>,
    config_state: State<'_, ConfigState>,
    config: HostConfig,
) -> Result<String> {
    // 读取 keepalive_interval 配置
    let keepalive_interval = config_state.config.read().await.ssh.keepalive_interval;

    // russh 连接 Future 非 Send，无法直接 await；放到独立线程中运行，
    // 既不阻塞 Tauri 主线程，也能正确返回连接结果。
    let state = state.inner().clone();
    let cfg_for_blocking = config.clone();
    log::debug!(
        "[ssh_connect] offloading connection to blocking thread for {}@{}:{} (keepalive={}s)",
        cfg_for_blocking.user, cfg_for_blocking.host, cfg_for_blocking.port, keepalive_interval
    );
    let result = tokio::task::spawn_blocking(move || {
        // russh spawns connection tasks on the entered runtime. Use the
        // application's runtime so those tasks survive this command returning.
        tauri::async_runtime::block_on(ssh_connect_impl(&state, cfg_for_blocking, keepalive_interval))
    })
    .await
    .map_err(|e| Error::Other(e.to_string()))?;

    result
}

async fn ssh_connect_impl(state: &SshState, config: HostConfig, keepalive_interval: u32) -> Result<String> {
    let started = Instant::now();
    let host = config.host.clone();
    let username = config.user.clone();
    let port = config.port;
    let auth_method = config.auth_method.clone();

    record_audit(
        &state.audit,
        AuditRecord::new(
            AuditCategory::Connection,
            "connect",
            AuditStatus::Started,
            format!("Connecting to {}@{}:{}", username, host, port),
        )
        .host(host.clone())
        .username(username.clone())
        .details(json!({ "port": port, "authMethod": auth_method })),
    )
    .await;

    log::info!("[ssh_connect] creating session for {}@{}:{}", username, host, port);
    let create_started = Instant::now();
    match state.sessions.create(config, keepalive_interval).await {
        Ok(session) => {
            let session_id = session.id().to_string();
            log::info!(
                "[ssh_connect] session created in {}ms: {}",
                create_started.elapsed().as_millis(),
                session_id
            );
            record_audit(
                &state.audit,
                AuditRecord::new(
                    AuditCategory::Connection,
                    "connect",
                    AuditStatus::Success,
                    format!("Connected to {}@{}:{}", username, host, port),
                )
                .session(session_id.clone())
                .host(host)
                .username(username)
                .details(json!({ "port": port, "authMethod": auth_method }))
                .duration_ms(started.elapsed().as_millis() as u64),
            )
            .await;
            log::info!("✅ SSH connected: {}", session_id);
            Ok(session_id)
        }
        Err(e) => {
            let error = e.to_string();
            log::error!(
                "❌ SSH connection failed for {}@{}:{} after {}ms: {}",
                username, host, port, create_started.elapsed().as_millis(), error
            );
            record_audit(
                &state.audit,
                AuditRecord::new(
                    AuditCategory::Connection,
                    "connect",
                    AuditStatus::Failure,
                    format!("Failed to connect to {}@{}:{}", username, host, port),
                )
                .host(host)
                .username(username)
                .details(json!({
                    "port": port,
                    "authMethod": auth_method,
                    "error": error,
                }))
                .duration_ms(started.elapsed().as_millis() as u64),
            )
            .await;
            Err(e)
        }
    }
}

/// 断开 SSH
#[tauri::command]
pub async fn ssh_disconnect(state: State<'_, SshState>, session_id: String) -> Result<()> {
    let started = Instant::now();
    let info = state.sessions.info(&session_id);

    match state.sessions.close(&session_id).await {
        Ok(()) => {
            let mut record = AuditRecord::new(
                AuditCategory::Connection,
                "disconnect",
                AuditStatus::Success,
                "Disconnected SSH session",
            )
            .session(session_id)
            .duration_ms(started.elapsed().as_millis() as u64);

            if let Some(info) = info {
                record = record.host(info.host).username(info.username);
            }

            record_audit(&state.audit, record).await;
            Ok(())
        }
        Err(e) => {
            let error = e.to_string();
            record_audit(
                &state.audit,
                AuditRecord::new(
                    AuditCategory::Connection,
                    "disconnect",
                    AuditStatus::Failure,
                    "Failed to disconnect SSH session",
                )
                .session(session_id)
                .details(json!({ "error": error }))
                .duration_ms(started.elapsed().as_millis() as u64),
            )
            .await;
            Err(e)
        }
    }
}

/// 执行命令（阻塞直到完成）
#[tauri::command]
pub async fn ssh_execute(
    state: State<'_, SshState>,
    session_id: String,
    command: String,
) -> Result<CommandResult> {
    let started = Instant::now();
    let info = state.sessions.info(&session_id);
    let session = state.sessions.get(&session_id).await
        .ok_or_else(|| Error::SessionNotFound(session_id.clone()))?;
    match session.execute(&command).await {
        Ok(result) => {
            let mut record = AuditRecord::new(
                AuditCategory::Command,
                "execute",
                if result.exit_code == 0 {
                    AuditStatus::Success
                } else {
                    AuditStatus::Failure
                },
                command.clone(),
            )
            .session(session_id)
            .details(json!({ "exitCode": result.exit_code }))
            .duration_ms(result.duration_ms);

            if let Some(info) = info {
                record = record.host(info.host).username(info.username);
            }

            record_audit(&state.audit, record).await;
            Ok(result)
        }
        Err(e) => {
            let error = e.to_string();
            let mut record = AuditRecord::new(
                AuditCategory::Command,
                "execute",
                AuditStatus::Failure,
                command,
            )
            .session(session_id)
            .details(json!({ "error": error }))
            .duration_ms(started.elapsed().as_millis() as u64);

            if let Some(info) = info {
                record = record.host(info.host).username(info.username);
            }

            record_audit(&state.audit, record).await;
            Err(e)
        }
    }
}

/// 启动 PTY Shell（实时数据流）
#[tauri::command]
pub async fn ssh_start_shell(
    state: State<'_, SshState>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<()> {
    let started = Instant::now();
    let info = state.sessions.info(&session_id);
    let session = state.sessions.get(&session_id).await
        .ok_or_else(|| Error::SessionNotFound(session_id.clone()))?;
    match session.start_shell(cols, rows).await {
        Ok(()) => {
            let mut record = AuditRecord::new(
                AuditCategory::Shell,
                "start_shell",
                AuditStatus::Success,
                "PTY shell started",
            )
            .session(session_id.clone())
            .details(json!({ "cols": cols, "rows": rows }))
            .duration_ms(started.elapsed().as_millis() as u64);

            if let Some(info) = info {
                record = record.host(info.host).username(info.username);
            }

            record_audit(&state.audit, record).await;
            log::info!("✅ PTY Shell started: {}", session_id);
            Ok(())
        }
        Err(e) => {
            let error = e.to_string();
            let mut record = AuditRecord::new(
                AuditCategory::Shell,
                "start_shell",
                AuditStatus::Failure,
                "Failed to start PTY shell",
            )
            .session(session_id)
            .details(json!({ "cols": cols, "rows": rows, "error": error }))
            .duration_ms(started.elapsed().as_millis() as u64);

            if let Some(info) = info {
                record = record.host(info.host).username(info.username);
            }

            record_audit(&state.audit, record).await;
            Err(e)
        }
    }
}

/// 向 PTY Shell 写入数据
#[tauri::command]
pub async fn ssh_write_shell(
    state: State<'_, SshState>,
    session_id: String,
    data: String,
) -> Result<()> {
    let session = state.sessions.get(&session_id).await
        .ok_or_else(|| Error::SessionNotFound(session_id.clone()))?;
    session.write_shell(&data).await
}

/// 调整 PTY Shell 大小
#[tauri::command]
pub async fn ssh_resize_shell(
    state: State<'_, SshState>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<()> {
    let session = state.sessions.get(&session_id).await
        .ok_or_else(|| Error::SessionNotFound(session_id.clone()))?;
    session.resize_shell(cols, rows).await
}

/// 列出所有活跃会话
#[tauri::command]
pub async fn ssh_list_sessions(state: State<'_, SshState>) -> Result<Vec<String>> {
    Ok(state.sessions.list().await)
}

/// 重连 SSH 会话（使用已保存的 HostConfig 重建连接）
///
/// 用于网络中断 / 服务器主动断开后恢复连接。
/// 重连后前端需要重新调用 `ssh_start_shell` 打开新的 PTY Shell。
#[tauri::command]
pub async fn ssh_reconnect(
    state: State<'_, SshState>,
    config_state: State<'_, ConfigState>,
    session_id: String,
) -> Result<()> {
    let keepalive_interval = config_state.config.read().await.ssh.keepalive_interval;
    let state = state.inner().clone();
    let id_for_blocking = session_id.clone();
    let sessions = state.sessions.clone();

    log::info!("[ssh_reconnect] offloading reconnect to blocking thread for session {}", session_id);

    let result = tokio::task::spawn_blocking(move || {
        tauri::async_runtime::block_on(sessions.reconnect(&id_for_blocking, keepalive_interval))
    })
    .await
    .map_err(|e| Error::Other(e.to_string()))?;

    // 记录审计
    let info = state.sessions.info(&session_id);
    record_audit(
        &state.audit,
        AuditRecord::new(
            AuditCategory::Connection,
            "reconnect",
            if result.is_ok() { AuditStatus::Success } else { AuditStatus::Failure },
            if result.is_ok() {
                "Session reconnected".to_string()
            } else {
                "Failed to reconnect session".to_string()
            },
        )
        .session(session_id)
        .host(info.as_ref().map(|i| i.host.clone()).unwrap_or_default())
        .username(info.as_ref().map(|i| i.username.clone()).unwrap_or_default()),
    )
    .await;

    result
}

/// 查询会话详情（含状态）
#[tauri::command]
pub async fn ssh_session_info(
    state: State<'_, SshState>,
    session_id: String,
) -> Result<Option<session::SessionInfo>> {
    Ok(state.sessions.info(&session_id))
}

/// 从 ~/.ssh/config 导入主机
#[tauri::command]
pub async fn ssh_import_config() -> Result<Vec<HostConfig>> {
    let cfg = SshConfig::from_default_path()?;
    Ok(cfg.hosts)
}

/// 获取命令补全建议
#[tauri::command]
pub async fn ssh_autocomplete(
    state: State<'_, SshState>,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<autocomplete::Suggestion>> {
    let engine = state.autocomplete.read().await;
    Ok(engine.suggest(&query, limit.unwrap_or(20)))
}

/// 记录命令到历史
#[tauri::command]
pub async fn ssh_record_command(
    state: State<'_, SshState>,
    command: String,
    session_id: Option<String>,
) -> Result<()> {
    let mut engine = state.autocomplete.write().await;
    engine.record(&command);

    let mut record = AuditRecord::new(
        AuditCategory::Command,
        "shell_command",
        AuditStatus::Info,
        command.clone(),
    )
    .details(json!({ "commandLength": command.chars().count() }));

    if let Some(session_id) = session_id {
        if let Some(info) = state.sessions.info(&session_id) {
            record = record.host(info.host).username(info.username);
        }
        record = record.session(session_id);
    }

    record_audit(&state.audit, record).await;
    Ok(())
}

/// 搜索历史
#[tauri::command]
pub async fn ssh_search_history(
    state: State<'_, SshState>,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<history::HistoryEntry>> {
    let engine = state.autocomplete.read().await;
    let results = engine.suggest(&query, limit.unwrap_or(50));
    Ok(results.into_iter().map(|s| history::HistoryEntry {
        id: uuid::Uuid::new_v4().to_string(),
        session_id: String::new(),
        host: String::new(),
        command: s.text,
        timestamp: chrono::Utc::now(),
        exit_code: 0,
    }).collect())
}

/// 列出结构化活动日志
#[tauri::command]
pub async fn ssh_audit_list(
    state: State<'_, SshState>,
    filter: Option<AuditFilter>,
) -> Result<Vec<audit::AuditEvent>> {
    Ok(state.audit.list(filter.unwrap_or_default()).await)
}

/// 清空结构化活动日志
#[tauri::command]
pub async fn ssh_audit_clear(state: State<'_, SshState>) -> Result<()> {
    state.audit.clear().await
}

/// 开始终端录制
#[tauri::command]
pub async fn ssh_recording_start(
    state: State<'_, SshState>,
    session_id: String,
) -> Result<TerminalRecordingSummary> {
    let info = state
        .sessions
        .info(&session_id)
        .ok_or_else(|| Error::SessionNotFound(session_id.clone()))?;

    let summary = state
        .recordings
        .start(session_id.clone(), info.host.clone(), info.username.clone())
        .await?;

    record_audit(
        &state.audit,
        AuditRecord::new(
            AuditCategory::Shell,
            "recording_start",
            AuditStatus::Success,
            "Terminal recording started",
        )
        .session(session_id)
        .host(info.host)
        .username(info.username)
        .details(json!({ "recordingId": summary.id })),
    )
    .await;

    Ok(summary)
}

/// 停止终端录制
#[tauri::command]
pub async fn ssh_recording_stop(
    state: State<'_, SshState>,
    session_id: String,
) -> Result<TerminalRecording> {
    let recording = state.recordings.stop(&session_id).await?;

    record_audit(
        &state.audit,
        AuditRecord::new(
            AuditCategory::Shell,
            "recording_stop",
            AuditStatus::Success,
            "Terminal recording stopped",
        )
        .session(session_id)
        .host(recording.summary.host.clone())
        .username(recording.summary.username.clone())
        .details(json!({
            "recordingId": recording.summary.id,
            "frames": recording.summary.frame_count,
            "bytes": recording.summary.bytes,
        }))
        .duration_ms(recording.summary.duration_ms),
    )
    .await;

    Ok(recording)
}

/// 列出终端录制
#[tauri::command]
pub async fn ssh_recording_list(
    state: State<'_, SshState>,
) -> Result<Vec<TerminalRecordingSummary>> {
    Ok(state.recordings.list().await)
}

/// 读取终端录制
#[tauri::command]
pub async fn ssh_recording_get(
    state: State<'_, SshState>,
    recording_id: String,
) -> Result<TerminalRecording> {
    state.recordings.get(&recording_id).await
}

/// 删除终端录制
#[tauri::command]
pub async fn ssh_recording_delete(
    state: State<'_, SshState>,
    recording_id: String,
) -> Result<()> {
    let recording = state.recordings.get(&recording_id).await?;
    state.recordings.delete(&recording_id).await?;

    record_audit(
        &state.audit,
        AuditRecord::new(
            AuditCategory::Shell,
            "recording_delete",
            AuditStatus::Success,
            "Terminal recording deleted",
        )
        .session(recording.summary.session_id)
        .host(recording.summary.host)
        .username(recording.summary.username)
        .details(json!({ "recordingId": recording_id })),
    )
    .await;

    Ok(())
}

/// 导出终端录制为 asciicast v2
#[tauri::command]
pub async fn ssh_recording_export_asciicast(
    state: State<'_, SshState>,
    recording_id: String,
    width: Option<u16>,
    height: Option<u16>,
) -> Result<String> {
    state
        .recordings
        .export_asciicast(&recording_id, width.unwrap_or(120), height.unwrap_or(32))
        .await
}

/// 查询当前会话是否正在录制
#[tauri::command]
pub async fn ssh_recording_is_active(
    state: State<'_, SshState>,
    session_id: String,
) -> Result<bool> {
    Ok(state.recordings.is_active(&session_id).await)
}

/// 同步远程 shell 命令（连接建立后调用一次）。
///
/// 通过 `compgen -c`（bash 内建命令）获取远端可用命令名，去重限长后写入自动补全引擎。
/// 返回本次成功同步的命令数量；远端为非 bash shell 或执行失败时返回 0（保持既有命令表不变）。
#[tauri::command]
pub async fn ssh_sync_remote_commands(
    state: State<'_, SshState>,
    session_id: String,
) -> Result<usize> {
    let session = state
        .sessions
        .get(&session_id)
        .await
        .ok_or_else(|| Error::SessionNotFound(session_id.clone()))?;

    // compgen 是 bash 内建命令：优先用 bash 执行，失败则降级（如远端为非 bash shell）
    let cmd = "bash -c 'compgen -c' 2>/dev/null || compgen -c 2>/dev/null || true";
    let result = session.execute(cmd).await?;

    if result.exit_code != 0 || result.stdout.trim().is_empty() {
        // 远端不支持 compgen，保持既有命令表不变
        return Ok(0);
    }

    let cmds = autocomplete::AutocompleteEngine::parse_compgen_output(&result.stdout, 2000);
    let count = cmds.len();
    let mut engine = state.autocomplete.write().await;
    engine.set_remote_commands(cmds);
    Ok(count)
}

/// 列出所有已知主机
#[tauri::command]
pub async fn ssh_list_known_hosts() -> Result<Vec<known_hosts::KnownHost>> {
    let kh = known_hosts::KnownHosts::load_default().unwrap_or_else(|_| known_hosts::KnownHosts::empty());
    Ok(kh.list().into_iter().cloned().collect())
}

/// 移除已知主机
#[tauri::command]
pub async fn ssh_remove_known_host(host: String, port: u16) -> Result<()> {
    let mut kh = known_hosts::KnownHosts::load_default().unwrap_or_else(|_| known_hosts::KnownHosts::empty());
    kh.remove(&host, port)
}

/// 自动检测并导入其他客户端的连接
#[tauri::command]
pub async fn ssh_auto_import() -> Result<Vec<crate::import::ImportResult>> {
    Ok(crate::import::auto_import())
}

/// 导入 DBeaver 连接
#[tauri::command]
pub async fn ssh_import_dbeaver() -> Result<Option<crate::import::ImportResult>> {
    Ok(crate::import::try_import_dbeaver())
}

/// 导入 DataGrip 连接
#[tauri::command]
pub async fn ssh_import_datagrip() -> Result<Option<crate::import::ImportResult>> {
    Ok(crate::import::try_import_datagrip())
}

/// 导入 MobaXterm 连接
#[tauri::command]
pub async fn ssh_import_mobaxterm() -> Result<Option<crate::import::ImportResult>> {
    Ok(crate::import::try_import_mobaxterm())
}

/// 导入 WinSCP 连接
#[tauri::command]
pub async fn ssh_import_winscp() -> Result<Option<crate::import::ImportResult>> {
    Ok(crate::import::try_import_winscp())
}

/// 列出当前端口转发规则
#[tauri::command]
pub async fn ssh_list_port_forwards(
    state: State<'_, SshState>,
) -> Result<Vec<ForwardRule>> {
    Ok(state.forwards.list().await)
}

/// 创建本地端口转发
#[tauri::command]
pub async fn ssh_add_local_forward(
    state: State<'_, SshState>,
    session_id: String,
    local_bind: String,
    remote_host: String,
    remote_port: u16,
) -> Result<ForwardRule> {
    let session = state.sessions.get(&session_id).await
        .ok_or_else(|| Error::SessionNotFound(session_id.clone()))?;

    let rule = state.forwards.start_local(
        &session_id,
        &local_bind,
        &remote_host,
        remote_port,
        move |host, port| {
            let session = session.clone();
            async move { session.open_tunnel(&host, port).await }
        },
    ).await?;

    Ok(rule)
}

/// 创建动态 SOCKS5 转发
#[tauri::command]
pub async fn ssh_add_dynamic_forward(
    state: State<'_, SshState>,
    session_id: String,
    local_bind: String,
) -> Result<ForwardRule> {
    let session = state.sessions.get(&session_id).await
        .ok_or_else(|| Error::SessionNotFound(session_id.clone()))?;

    let rule = state.forwards.start_dynamic(
        &session_id,
        &local_bind,
        move |host: String, port: u16| {
            let session = session.clone();
            async move { session.open_tunnel(&host, port).await }
        },
    ).await?;

    Ok(rule)
}

/// 创建远程端口转发
#[tauri::command]
pub async fn ssh_add_remote_forward(
    state: State<'_, SshState>,
    session_id: String,
    remote_bind: String,
    local_host: String,
    local_port: u16,
) -> Result<ForwardRule> {
    let session = state.sessions.get(&session_id).await
        .ok_or_else(|| Error::SessionNotFound(session_id.clone()))?;

    let remote_bind_clone = remote_bind.clone();
    let rule = state.forwards.start_remote(
        &session_id,
        &remote_bind,
        &local_host,
        local_port,
        move || {
            let session = session.clone();
            let remote_bind = remote_bind_clone.clone();
            async move {
                let parts: Vec<&str> = remote_bind.rsplitn(2, ':').collect();
                let (host, port) = match parts.len() {
                    2 => {
                        let port: u16 = parts[0].parse().unwrap_or(0);
                        (parts[1].to_string(), port)
                    }
                    _ => (remote_bind.clone(), 0),
                };
                session.request_remote_forward(&host, port).await
            }
        },
    ).await?;

    // 注册取消回调
    let session_for_cancel = state.sessions.get(&session_id).await;
    let remote_addr = rule.remote_addr.clone();
    let rule_id = rule.id.clone();
    state.forwards.set_remote_cancel(&rule_id, Box::new(move || {
        let remote_addr = remote_addr.clone();
        let session = session_for_cancel.clone();
        Box::pin(async move {
            let Some(session) = session else { return Ok(()); };
            let parts: Vec<&str> = remote_addr.rsplitn(2, ':').collect();
            let (host, port) = match parts.len() {
                2 => {
                    let port: u16 = parts[0].parse().unwrap_or(0);
                    (parts[1].to_string(), port)
                }
                _ => (remote_addr.clone(), 0),
            };
            session.cancel_remote_forward(&host, port).await
        })
    })).await;

    Ok(rule)
}

/// 停止端口转发
#[tauri::command]
pub async fn ssh_stop_port_forward(
    state: State<'_, SshState>,
    rule_id: String,
) -> Result<()> {
    state.forwards.stop(&rule_id).await
}
