//! SSH 会话管理 - 复用连接 + PTY Shell 实时数据流

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Instant;
use tokio::sync::{Mutex, RwLock};
use std::sync::Mutex as StdMutex;
use uuid::Uuid;
use tauri::{AppHandle, Emitter};
use russh::Channel;
use tokio::sync::mpsc;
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
    channel: Channel<russh::client::Msg>,
    app_handle: AppHandle,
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
    /// 会话元数据（host, username, created_at）
    metadata: Arc<StdMutex<HashMap<SessionId, SessionInfo>>>,
    /// 远程端口转发事件发送器
    forward_event_tx: Arc<StdMutex<Option<mpsc::UnboundedSender<RemoteForwardEvent>>>>,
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
    pub async fn create(&self, config: HostConfig) -> Result<SshSession> {
        let id = Uuid::new_v4().to_string();
        let host = config.host.clone();
        let username = config.user.clone();
        let now = chrono::Utc::now().timestamp_millis();

        log::info!(
            "[session:{}] creating session for {}@{}:{}",
            id, username, host, config.port
        );
        let started = Instant::now();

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
        self.sessions.lock().await.insert(id.clone(), client);
        Ok(session)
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
        // 先关闭所有 PTY Shell
        let shells = self.shells.read().await;
        if let Some(shell) = shells.get(id) {
            let shell = shell.lock().await;
            // 发送关闭事件
            shell.app_handle.emit("ssh://closed", serde_json::json!({
                "sessionId": id,
                "code": 0
            })).ok();
        }

        let client = self
            .sessions
            .lock()
            .await
            .remove(id)
            .ok_or_else(|| Error::SessionNotFound(id.to_string()))?;

        let mut client = client.lock().await;
        client.disconnect().await?;
        Ok(())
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
        let channel = client.open_shell(cols, rows).await?;

        let app_handle = self.app_handle.lock().unwrap().clone()
            .ok_or_else(|| Error::Ssh("AppHandle not set".into()))?;

        let shell = PtyShell {
            channel,
            app_handle,
        };

        let shell = Arc::new(Mutex::new(shell));
        self.shells.write().await.insert(self.id.clone(), shell.clone());

        // 启动后台任务读取输出并推送事件
        let session_id = self.id.clone();
        let recordings = self.recordings.clone();
        tokio::spawn(async move {
            let mut shell = shell.lock().await;
            use russh::ChannelMsg;

            while let Some(msg) = shell.channel.wait().await {
                match msg {
                    ChannelMsg::Data { ref data } => {
                        let output = String::from_utf8_lossy(data);
                        shell.app_handle.emit("ssh://output", serde_json::json!({
                            "sessionId": session_id.clone(),
                            "data": output
                        })).ok();
                        recordings.append_output(&session_id, output.as_ref()).await;
                    }
                    ChannelMsg::ExtendedData { ref data, ext: 1 } => {
                        let output = String::from_utf8_lossy(data);
                        shell.app_handle.emit("ssh://output", serde_json::json!({
                            "sessionId": session_id.clone(),
                            "data": output
                        })).ok();
                        recordings.append_output(&session_id, output.as_ref()).await;
                    }
                    ChannelMsg::ExitStatus { exit_status } => {
                        shell.app_handle.emit("ssh://closed", serde_json::json!({
                            "sessionId": session_id.clone(),
                            "code": exit_status
                        })).ok();
                        break;
                    }
                    ChannelMsg::Eof => {
                        shell.app_handle.emit("ssh://closed", serde_json::json!({
                            "sessionId": session_id.clone(),
                            "code": 0
                        })).ok();
                        break;
                    }
                    _ => {}
                }
            }
        });

        Ok(())
    }

    /// 向 PTY Shell 写入数据（用户输入）
    pub async fn write_shell(&self, data: &str) -> Result<()> {
        let shells = self.shells.read().await;
        let shell = shells.get(&self.id)
            .ok_or_else(|| Error::Ssh("Shell not started".into()))?;

        let shell = shell.lock().await;
        shell.channel.data(data.as_bytes()).await?;
        Ok(())
    }

    /// 调整 PTY Shell 大小
    pub async fn resize_shell(&self, cols: u16, rows: u16) -> Result<()> {
        let shells = self.shells.read().await;
        let shell = shells.get(&self.id)
            .ok_or_else(|| Error::Ssh("Shell not started".into()))?;

        let shell = shell.lock().await;
        shell.channel.window_change(cols.into(), rows.into(), 0u32, 0u32).await?;
        Ok(())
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
