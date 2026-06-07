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

use std::sync::Arc;
use tokio::sync::RwLock;
use tauri::{AppHandle, Manager, State};

use crate::{Error, Result};

pub use client::SshClient;
pub use session::{SshSession, SessionManager};
pub use command::CommandResult;
pub use config_parser::{SshConfig, HostConfig};
pub use history::{CommandHistory, HistoryEntry};

/// 应用状态：会话 + 自动补全 + 历史
pub struct SshState {
    pub sessions: Arc<SessionManager>,
    pub autocomplete: Arc<RwLock<autocomplete::AutocompleteEngine>>,
    pub history: Arc<RwLock<history::CommandHistory>>,
}

impl SshState {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(SessionManager::new()),
            autocomplete: Arc::new(RwLock::new(autocomplete::AutocompleteEngine::new())),
            history: Arc::new(RwLock::new(history::CommandHistory::new().unwrap_or_default())),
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

/// 连接 SSH
#[tauri::command]
pub async fn ssh_connect(
    state: State<'_, SshState>,
    config: HostConfig,
) -> Result<String> {
    let session = state.sessions.create(config).await?;
    log::info!("✅ SSH connected: {}", session.id());
    Ok(session.id().to_string())
}

/// 断开 SSH
#[tauri::command]
pub async fn ssh_disconnect(state: State<'_, SshState>, session_id: String) -> Result<()> {
    state.sessions.close(&session_id).await
}

/// 执行命令（阻塞直到完成）
#[tauri::command]
pub async fn ssh_execute(
    state: State<'_, SshState>,
    session_id: String,
    command: String,
) -> Result<CommandResult> {
    let session = state.sessions.get(&session_id).await
        .ok_or_else(|| Error::SessionNotFound(session_id.clone()))?;
    session.execute(&command).await
}

/// 启动 PTY Shell（实时数据流）
#[tauri::command]
pub async fn ssh_start_shell(
    state: State<'_, SshState>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<()> {
    let session = state.sessions.get(&session_id).await
        .ok_or_else(|| Error::SessionNotFound(session_id.clone()))?;
    session.start_shell(cols, rows).await?;
    log::info!("✅ PTY Shell started: {}", session_id);
    Ok(())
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
) -> Result<()> {
    let mut engine = state.autocomplete.write().await;
    engine.record(&command);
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

/// 同步远程 shell 命令（连接建立后调用一次）
#[tauri::command]
pub async fn ssh_sync_remote_commands(
    state: State<'_, SshState>,
    session_id: String,
) -> Result<()> {
    // TODO: 在 session 中执行 `compgen -c` 并将结果同步到 autocomplete
    let _ = (&state, &session_id);
    Ok(())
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
