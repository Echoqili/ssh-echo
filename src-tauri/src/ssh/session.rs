//! SSH 会话管理 - 复用连接 + PTY Shell 实时数据流

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{Mutex, RwLock};
use std::sync::Mutex as StdMutex;
use uuid::Uuid;
use tauri::{AppHandle, Emitter};
use russh::Channel;
use tokio::sync::{mpsc, oneshot};
use super::client::SshClient;
use super::command::CommandResult;
use super::port_forward::RemoteForwardEvent;
use super::recording::RecordingStore;
use super::HostConfig;
use crate::{Error, Result};

/// 会话 ID 类型
pub type SessionId = String;

/// PTY Shell 状态
pub struct PtyShell {
    control: mpsc::Sender<ShellRequest>,
    task: tokio::task::JoinHandle<()>,
    app_handle: AppHandle,
}

enum ShellRequest {
    Write(String, oneshot::Sender<Result<()>>),
    Resize(u16, u16, oneshot::Sender<Result<()>>),
}

impl Drop for PtyShell {
    fn drop(&mut self) {
        self.task.abort();
    }
}

/// 会话摘要（返回给前端）
#[derive(Debug, Clone, serde::Serialize)]
pub struct SessionInfo {
    pub id: SessionId,
    pub host: String,
    pub username: String,
    pub status: String,
    pub created_at: i64,
}

/// 会话管理器
#[derive(Clone)]
pub struct SessionManager {
    sessions: Arc<Mutex<HashMap<SessionId, Arc<Mutex<SshClient>>>>>,
    shells: Arc<RwLock<HashMap<SessionId, Arc<Mutex<PtyShell>>>>>,
    app_handle: Arc<StdMutex<Option<AppHandle>>>,
    recordings: Arc<RecordingStore>,
    /// 会话元数据（host, username, created_at, status）
    metadata: Arc<StdMutex<HashMap<SessionId, SessionInfo>>>,
    /// 远程端口转发事件发送器
    forward_event_tx: Arc<StdMutex<Option<mpsc::UnboundedSender<RemoteForwardEvent>>>>,
    /// 会话原始 HostConfig（用于自动重连 / 手动重连）
    host_configs: Arc<StdMutex<HashMap<SessionId, HostConfig>>>,
    /// 每会话的 keepalive 监控任务句柄（断开时 abort）
    keepalive_tasks: Arc<StdMutex<HashMap<SessionId, tokio::task::JoinHandle<()>>>>,
}

/// SSH 会话（轻量句柄，零拷贝）
#[derive(Clone)]
pub struct SshSession {
    id: SessionId,
    client: Arc<Mutex<SshClient>>,
    shells: Arc<RwLock<HashMap<SessionId, Arc<Mutex<PtyShell>>>>>,
    app_handle: Arc<StdMutex<Option<AppHandle>>>,
    recordings: Arc<RecordingStore>,
}

impl SessionManager {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            shells: Arc::new(RwLock::new(HashMap::new())),
            app_handle: Arc::new(StdMutex::new(None)),
            recordings: Arc::new(RecordingStore::new(100)),
            metadata: Arc::new(StdMutex::new(HashMap::new())),
            forward_event_tx: Arc::new(StdMutex::new(None)),
            host_configs: Arc::new(StdMutex::new(HashMap::new())),
            keepalive_tasks: Arc::new(StdMutex::new(HashMap::new())),
        }
    }

    /// 设置远程转发事件发送器
    pub fn set_forward_event_tx(&self, tx: mpsc::UnboundedSender<RemoteForwardEvent>) {
        *self.forward_event_tx.lock().unwrap() = Some(tx);
    }

    /// 设置 AppHandle（用于事件推送）
    pub fn set_app_handle(&self, handle: AppHandle) {
        *self.app_handle.lock().unwrap() = Some(handle);
    }

    /// 创建新会话
    ///
    /// `keepalive_interval_secs`：keepalive 监控任务的探测间隔（秒）。0 表示禁用。
    pub async fn create(&self, config: HostConfig, keepalive_interval_secs: u32) -> Result<SshSession> {
        let id = Uuid::new_v4().to_string();
        let host = config.host.clone();
        let username = config.user.clone();
        let now = chrono::Utc::now().timestamp_millis();

        log::info!(
            "[session:{}] creating session for {}@{}:{}",
            id, username, host, config.port
        );
        let started = Instant::now();

        // 保存 HostConfig 副本用于后续重连
        self.host_configs.lock().unwrap().insert(id.clone(), config.clone());

        let mut client = SshClient::new(config);
        client.set_session_id(id.clone());
        if let Some(tx) = self.forward_event_tx.lock().unwrap().clone() {
            client.set_forward_event_tx(tx);
        }
        client.connect().await.map_err(|e| {
            log::error!(
                "[session:{}] failed to connect {}@{}:{} after {}ms: {}",
                id, username, host, client.config().port, started.elapsed().as_millis(), e
            );
            // 连接失败时清理已保存的 host_configs
            self.host_configs.lock().unwrap().remove(&id);
            e
        })?;

        log::info!(
            "[session:{}] session established in {}ms",
            id,
            started.elapsed().as_millis()
        );

        let client = Arc::new(Mutex::new(client));
        let session = SshSession {
            id: id.clone(),
            client: client.clone(),
            shells: self.shells.clone(),
            app_handle: self.app_handle.clone(),
            recordings: self.recordings.clone(),
        };

        // 记录元数据
        self.metadata.lock().unwrap().insert(id.clone(), SessionInfo {
            id: id.clone(),
            host,
            username,
            status: "connected".to_string(),
            created_at: now,
        });
        self.sessions.lock().await.insert(id.clone(), client.clone());

        // 启动 keepalive 监控任务
        self.spawn_keepalive_task(id.clone(), client, keepalive_interval_secs);

        Ok(session)
    }

    /// 启动 keepalive 监控任务
    ///
    /// 定期调用 `SshClient::is_closed()` 探测底层连接状态。
    /// 检测到断开时发射 `ssh://closed` 事件并更新会话状态。
    ///
    /// 注意：russh 0.50 不支持主动发送 keepalive 包（`send_keepalive` 在 0.62+ 才有），
    /// 这里仅做**死连接检测**。真正的保活依赖 TCP keepalive 与 SSH inactivity_timeout。
    fn spawn_keepalive_task(
        &self,
        session_id: SessionId,
        client: Arc<Mutex<SshClient>>,
        interval_secs: u32,
    ) {
        if interval_secs == 0 {
            log::debug!("[session:{}] keepalive disabled (interval=0)", session_id);
            return;
        }

        let app_handle = self.app_handle.lock().unwrap().clone();
        let metadata = self.metadata.clone();
        let interval = Duration::from_secs(interval_secs.max(5) as u64);
        let id_for_task = session_id.clone();

        let handle = tokio::spawn(async move {
            let mut ticker = tokio::time::interval(interval);
            // 跳过第一次立即触发（刚建立连接，无需检测）
            ticker.tick().await;

            loop {
                ticker.tick().await;
                let client_guard = client.lock().await;
                if client_guard.is_closed() {
                    drop(client_guard);
                    log::warn!(
                        "[session:{}] keepalive detected closed connection",
                        id_for_task
                    );
                    // 更新元数据状态
                    if let Some(info) = metadata.lock().unwrap().get_mut(&id_for_task) {
                        info.status = "disconnected".to_string();
                    }
                    // 通知前端连接已断开
                    if let Some(app) = &app_handle {
                        app.emit(
                            "ssh://closed",
                            serde_json::json!({
                                "sessionId": id_for_task,
                                "code": -1,
                                "reason": "keepalive_detected_closed"
                            }),
                        ).ok();
                    }
                    break;
                }
            }
        });

        self.keepalive_tasks.lock().unwrap().insert(session_id, handle);
    }

    /// 更新会话状态（用于重连流程）
    pub fn update_status(&self, id: &str, status: &str) {
        if let Some(info) = self.metadata.lock().unwrap().get_mut(id) {
            info.status = status.to_string();
        }
    }

    /// 重连会话（使用已保存的 HostConfig 重建连接）
    ///
    /// 流程：
    /// 1. abort 旧的 keepalive 任务
    /// 2. 断开旧 client（如仍存在）
    /// 3. 用保存的 HostConfig 创建新 client
    /// 4. 替换 sessions map 中的句柄
    /// 5. 重启 keepalive 任务
    /// 6. 更新状态为 connected
    ///
    /// 注意：重连后**不会自动恢复 PTY Shell**，前端需要重新调用 `ssh_start_shell`。
    pub async fn reconnect(&self, id: &str, keepalive_interval_secs: u32) -> Result<()> {
        let config = self.host_configs.lock().unwrap().get(id).cloned()
            .ok_or_else(|| Error::SessionNotFound(id.to_string()))?;

        log::info!("[session:{}] reconnecting with saved HostConfig", id);

        // 1. abort 旧的 keepalive 任务
        if let Some(handle) = self.keepalive_tasks.lock().unwrap().remove(id) {
            handle.abort();
        }

        // 2. 断开并移除旧 client
        let old_client = self.sessions.lock().await.remove(id);
        if let Some(old_client) = old_client {
            let mut old = old_client.lock().await;
            let _ = old.disconnect().await; // 忽略错误，可能已断开
        }
        // 移除旧 shell
        if let Some(shell) = self.shells.write().await.remove(id) {
            drop(shell);
        }

        // 3. 更新状态为 connecting
        self.update_status(id, "connecting");

        // 4. 创建新 client
        let mut new_client = SshClient::new(config);
        new_client.set_session_id(id.to_string());
        if let Some(tx) = self.forward_event_tx.lock().unwrap().clone() {
            new_client.set_forward_event_tx(tx);
        }
        if let Err(error) = new_client.connect().await {
            self.update_status(id, "error");
            return Err(error);
        }

        let new_client = Arc::new(Mutex::new(new_client));
        // 5. 替换 sessions map
        self.sessions.lock().await.insert(id.to_string(), new_client.clone());

        // 6. 更新状态为 connected
        self.update_status(id, "connected");

        // 7. 重启 keepalive 任务
        self.spawn_keepalive_task(id.to_string(), new_client, keepalive_interval_secs);

        log::info!("[session:{}] reconnected successfully", id);
        Ok(())
    }

    /// 获取会话
    pub async fn get(&self, id: &str) -> Option<SshSession> {
        let guard = self.sessions.lock().await;
        guard.get(id).map(|c| SshSession {
            id: id.to_string(),
            client: c.clone(),
            shells: self.shells.clone(),
            app_handle: self.app_handle.clone(),
            recordings: self.recordings.clone(),
        })
    }

    /// 获取会话内部的 client 句柄（高级 API，用于需要直接访问 russh handle 的场景）
    pub async fn get_client(
        &self,
        id: &str,
    ) -> Option<Arc<tokio::sync::Mutex<SshClient>>> {
        let guard = self.sessions.lock().await;
        guard.get(id).cloned()
    }

    /// 关闭会话
    pub async fn close(&self, id: &str) -> Result<()> {
        // abort keepalive 监控任务
        if let Some(handle) = self.keepalive_tasks.lock().unwrap().remove(id) {
            handle.abort();
        }

        // 先关闭所有 PTY Shell
        let shell = self.shells.write().await.remove(id);
        if let Some(shell) = shell {
            let shell = shell.lock().await;
            shell.task.abort();
            // 发送关闭事件
            shell.app_handle.emit("ssh://closed", serde_json::json!({
                "sessionId": id,
                "code": 0
            })).ok();
        }

        // Remove bookkeeping even when reconnect failed before installing a new
        // client. Release the sessions-map lock before any network operation.
        let client = self.sessions.lock().await.remove(id);
        let had_metadata = self.metadata.lock().unwrap().remove(id).is_some();
        let had_config = self.host_configs.lock().unwrap().remove(id).is_some();
        match client {
            Some(client) => client.lock().await.disconnect().await,
            None if had_metadata || had_config => Ok(()),
            None => Err(Error::SessionNotFound(id.to_string())),
        }
    }

    /// 获取所有会话
    pub async fn list(&self) -> Vec<SessionId> {
        self.sessions.lock().await.keys().cloned().collect()
    }

    /// 获取会话元数据
    pub fn info(&self, id: &str) -> Option<SessionInfo> {
        self.metadata.lock().unwrap().get(id).cloned()
    }

    /// 获取终端录制存储
    pub fn recordings(&self) -> Arc<RecordingStore> {
        self.recordings.clone()
    }
}

impl Default for SessionManager {
    fn default() -> Self {
        Self::new()
    }
}

impl SshSession {
    pub fn id(&self) -> &str {
        &self.id
    }

    pub fn client(&self) -> Arc<Mutex<SshClient>> {
        self.client.clone()
    }

    /// 执行命令并返回结果
    pub async fn execute(&self, cmd: &str) -> Result<CommandResult> {
        let mut client = self.client.lock().await;
        client.exec(cmd).await
    }

    /// 启动 PTY Shell（实时数据流）
    pub async fn start_shell(&self, cols: u16, rows: u16) -> Result<()> {
        let mut client = self.client.lock().await;
        let mut channel = client.open_shell(cols, rows).await?;

        let app_handle = self.app_handle.lock().unwrap().clone()
            .ok_or_else(|| Error::Ssh("AppHandle not set".into()))?;

        // One task owns the channel and selects between output and controls.
        // Waiting for output must never hold the lock needed by input/resize.
        let (control, mut requests) = mpsc::channel::<ShellRequest>(32);
        let session_id = self.id.clone();
        let recordings = self.recordings.clone();
        let output_app = app_handle.clone();
        let task = tokio::spawn(async move {
            use russh::ChannelMsg;

            loop {
                let msg = tokio::select! {
                    request = requests.recv() => {
                        match request {
                            Some(ShellRequest::Write(data, reply)) => {
                                let result = channel.data(data.as_bytes()).await.map_err(Error::from);
                                let _ = reply.send(result);
                            }
                            Some(ShellRequest::Resize(cols, rows, reply)) => {
                                let result = channel.window_change(cols.into(), rows.into(), 0, 0).await.map_err(Error::from);
                                let _ = reply.send(result);
                            }
                            None => {
                                let _ = channel.close().await;
                                break;
                            }
                        }
                        continue;
                    }
                    msg = channel.wait() => msg,
                };
                let Some(msg) = msg else { break; };
                match msg {
                    ChannelMsg::Data { ref data } => {
                        let output = String::from_utf8_lossy(data);
                        output_app.emit("ssh://output", serde_json::json!({
                            "sessionId": session_id.clone(),
                            "data": output
                        })).ok();
                        recordings.append_output(&session_id, output.as_ref()).await;
                    }
                    ChannelMsg::ExtendedData { ref data, ext: 1 } => {
                        let output = String::from_utf8_lossy(data);
                        output_app.emit("ssh://output", serde_json::json!({
                            "sessionId": session_id.clone(),
                            "data": output
                        })).ok();
                        recordings.append_output(&session_id, output.as_ref()).await;
                    }
                    ChannelMsg::ExitStatus { exit_status } => {
                        output_app.emit("ssh://closed", serde_json::json!({
                            "sessionId": session_id.clone(),
                            "code": exit_status
                        })).ok();
                        break;
                    }
                    ChannelMsg::Eof => {
                        output_app.emit("ssh://closed", serde_json::json!({
                            "sessionId": session_id.clone(),
                            "code": 0
                        })).ok();
                        break;
                    }
                    _ => {}
                }
            }
        });

        let shell = Arc::new(Mutex::new(PtyShell { control, task, app_handle }));
        self.shells.write().await.insert(self.id.clone(), shell);

        Ok(())
    }

    /// 向 PTY Shell 写入数据（用户输入）
    pub async fn write_shell(&self, data: &str) -> Result<()> {
        let control = self.shell_control().await?;
        let (reply, response) = oneshot::channel();
        control.send(ShellRequest::Write(data.to_string(), reply)).await
            .map_err(|_| Error::Ssh("Shell closed".into()))?;
        response.await.map_err(|_| Error::Ssh("Shell closed".into()))?
    }

    /// 调整 PTY Shell 大小
    pub async fn resize_shell(&self, cols: u16, rows: u16) -> Result<()> {
        let control = self.shell_control().await?;
        let (reply, response) = oneshot::channel();
        control.send(ShellRequest::Resize(cols, rows, reply)).await
            .map_err(|_| Error::Ssh("Shell closed".into()))?;
        response.await.map_err(|_| Error::Ssh("Shell closed".into()))?
    }

    async fn shell_control(&self) -> Result<mpsc::Sender<ShellRequest>> {
        let shells = self.shells.read().await;
        let shell = shells.get(&self.id)
            .ok_or_else(|| Error::Ssh("Shell not started".into()))?;
        let shell = shell.lock().await;
        Ok(shell.control.clone())
    }

    /// 打开 direct-tcpip 通道（用于端口转发 / 数据库隧道）
    ///
    /// `remote_host:remote_port` 是 SSH 服务器视角的目标
    pub async fn open_tunnel(
        &self,
        remote_host: &str,
        remote_port: u16,
    ) -> Result<Channel<russh::client::Msg>> {
        let client = self.client.lock().await;
        let handle = client.handle();
        let channel = handle
            .channel_open_direct_tcpip(
                remote_host.to_string(),
                remote_port as u32,
                "127.0.0.1".to_string(),
                0,
            )
            .await
            .map_err(|e| Error::Ssh(format!(
                "open direct-tcpip {}:{} failed: {}",
                remote_host, remote_port, e
            )))?;
        Ok(channel)
    }

    /// 请求远程端口转发（服务器监听 remote_host:remote_port）
    /// 返回实际分配的端口（请求 port == 0 时由服务器分配）。
    pub async fn request_remote_forward(
        &self,
        remote_host: &str,
        remote_port: u16,
    ) -> Result<u16> {
        let mut client = self.client.lock().await;
        client.request_remote_forward(remote_host, remote_port).await
    }

    /// 取消远程端口转发
    pub async fn cancel_remote_forward(
        &self,
        remote_host: &str,
        remote_port: u16,
    ) -> Result<()> {
        let mut client = self.client.lock().await;
        client.cancel_remote_forward(remote_host, remote_port).await
    }
}

#[cfg(test)]
mod recovery_regressions {
    use super::*;
    #[tokio::test]
    async fn failed_reconnect_sets_error_and_retains_retry_configuration() {
        let manager = SessionManager::new();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        let config: HostConfig = serde_json::from_value(serde_json::json!({
            "name":"closed", "host":"127.0.0.1", "port":port,"user":"test", "timeout":1
        })).unwrap();
        manager.host_configs.lock().unwrap().insert("retry".into(), config);
        manager.metadata.lock().unwrap().insert("retry".into(), SessionInfo {
            id:"retry".into(),host:"127.0.0.1".into(),username:"test".into(),status:"connected".into(),created_at:0
        });
        assert!(manager.reconnect("retry",0).await.is_err());
        assert_eq!(manager.info("retry").unwrap().status,"error");
        assert!(manager.host_configs.lock().unwrap().contains_key("retry"));
        assert!(manager.get("retry").await.is_none());
        manager.close("retry").await.expect("closing a failed reconnect must clear retained retry credentials");
        assert!(manager.info("retry").is_none());
        assert!(!manager.host_configs.lock().unwrap().contains_key("retry"));
        assert!(matches!(manager.close("retry").await, Err(Error::SessionNotFound(_))));
    }
    #[tokio::test]
    async fn configured_jump_is_used_instead_of_direct_target() {
        let manager = SessionManager::new();
        let config: HostConfig = serde_json::from_value(serde_json::json!({
            "name":"target", "host":"127.0.0.1", "port":1,"user":"test", "timeout":1,
            "proxyJump":"user@127.0.0.1:0"
        })).unwrap();
        let err = match manager.create(config,0).await { Ok(_) => panic!("invalid jump accepted"), Err(e) => e.to_string() };
        assert!(err.contains("ProxyJump"), "must reject jump before direct target: {err}");
    }
}
