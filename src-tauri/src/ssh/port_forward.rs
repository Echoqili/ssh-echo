//! 端口转发（本地/远程/动态 SOCKS5）
//!
//! 管理一组与 SSH 会话绑定的端口转发规则。
//! - Local:  本地端口 -> SSH 服务器视角的 remote_addr
//! - Remote: 远程端口（SSH 服务器上）-> 本地 local_addr
//! - Dynamic: 本地 SOCKS5 代理
//!
//! russh::Channel 不实现 AsyncRead/AsyncWrite，因此使用 ChannelMsg 手动桥接数据。

use std::collections::HashMap;
use std::net::SocketAddr;
use std::pin::Pin;
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::Mutex;
use tokio::task::JoinHandle;
use crate::{Error, Result};

/// 转发规则类型
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ForwardKind {
    Local,
    Remote,
    Dynamic,
}

/// 转发规则摘要（返回给前端）
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ForwardRule {
    pub id: String,
    pub kind: ForwardKind,
    pub local_addr: String,
    pub remote_addr: String,
    pub session_id: String,
    pub active: bool,
}

/// 远程转发接收到的新连接事件
#[derive(Debug)]
pub struct RemoteForwardEvent {
    pub session_id: String,
    pub channel: russh::Channel<russh::client::Msg>,
    pub connected_address: String,
    pub connected_port: u32,
    pub originator_address: String,
    pub originator_port: u32,
}

/// 单个本地/动态/远程转发任务句柄
struct ForwardTask {
    local_addr: SocketAddr,
    kind: ForwardKind,
    remote_addr: String,
    session_id: String,
    handle: JoinHandle<Result<()>>,
    /// 远程转发取消回调（调用 cancel_tcpip_forward）
    cancel: Option<Box<dyn Fn() -> Pin<Box<dyn std::future::Future<Output = Result<()>> + Send>> + Send + Sync>>,
}

/// 端口转发管理器
#[derive(Default, Clone)]
pub struct PortForwardManager {
    rules: Arc<Mutex<HashMap<String, ForwardTask>>>,
    remote_event_tx: Arc<Mutex<Option<tokio::sync::mpsc::UnboundedSender<RemoteForwardEvent>>>>,
}

impl PortForwardManager {
    pub fn new() -> Self {
        Self {
            rules: Arc::new(Mutex::new(HashMap::new())),
            remote_event_tx: Arc::new(Mutex::new(None)),
        }
    }

    /// 设置远程转发事件发送器（由 SshState 初始化时注入）
    pub async fn set_remote_event_sender(&self, tx: tokio::sync::mpsc::UnboundedSender<RemoteForwardEvent>) {
        *self.remote_event_tx.lock().await = Some(tx);
    }

    /// 启动本地端口转发
    pub async fn start_local<F, Fut>(
        &self,
        session_id: &str,
        local_bind: &str,
        remote_host: &str,
        remote_port: u16,
        open_channel: F,
    ) -> Result<ForwardRule>
    where
        F: Fn(String, u16) -> Fut + Clone + Send + 'static,
        Fut: std::future::Future<Output = Result<russh::Channel<russh::client::Msg>>> + Send,
    {
        let local_addr: SocketAddr = local_bind.parse()
            .map_err(|e| Error::Ssh(format!("Invalid local bind: {}", e)))?;
        let remote_addr = format!("{}:{}", remote_host, remote_port);

        let listener = TcpListener::bind(local_addr).await
            .map_err(|e| Error::Ssh(format!("Bind {} failed: {}", local_addr, e)))?;
        let actual_addr = listener.local_addr()?;

        let rule_id = uuid::Uuid::new_v4().to_string();
        let remote_target = remote_addr.clone();
        let sid = session_id.to_string();

        let open_channel_clone = open_channel.clone();

        let handle = tokio::spawn(async move {
            loop {
                let (local, peer) = match listener.accept().await {
                    Ok(v) => v,
                    Err(e) => {
                        log::warn!("Local forward accept failed: {}", e);
                        continue;
                    }
                };
                log::debug!("Local forward connection from {}", peer);

                let parts: Vec<&str> = remote_target.split(':').collect();
                let host = parts[0].to_string();
                let port: u16 = parts.get(1).and_then(|s| s.parse().ok()).unwrap_or(22);
                let open_channel = open_channel_clone.clone();

                tokio::spawn(async move {
                    let channel = match open_channel(host.clone(), port).await {
                        Ok(c) => c,
                        Err(e) => {
                            log::warn!("Open tunnel {}:{} failed: {}", host, port, e);
                            return;
                        }
                    };
                    bridge_local_and_channel(local, channel).await;
                });
            }
        });

        let rule = ForwardRule {
            id: rule_id.clone(),
            kind: ForwardKind::Local,
            local_addr: actual_addr.to_string(),
            remote_addr,
            session_id: sid.clone(),
            active: true,
        };

        self.rules.lock().await.insert(rule_id, ForwardTask {
            local_addr: actual_addr,
            kind: ForwardKind::Local,
            remote_addr: rule.remote_addr.clone(),
            session_id: sid,
            handle,
            cancel: None,
        });

        Ok(rule)
    }

    /// 启动远程端口转发
    ///
    /// 请求 SSH 服务器在 remote_bind 上监听，收到连接后转发到 local_host:local_port
    pub async fn start_remote<F, Fut>(
        &self,
        session_id: &str,
        remote_bind: &str,
        local_host: &str,
        local_port: u16,
        request_forward: F,
    ) -> Result<ForwardRule>
    where
        F: Fn() -> Fut + Clone + Send + 'static,
        Fut: std::future::Future<Output = Result<()>> + Send,
    {
        let remote_addr = if remote_bind.contains(':') {
            remote_bind.to_string()
        } else {
            format!("{}:0", remote_bind)
        };

        request_forward().await?;

        let rule_id = uuid::Uuid::new_v4().to_string();
        let sid = session_id.to_string();
        let local_target = format!("{}:{}", local_host, local_port);

        // 远程转发没有本地监听任务，handle 仅作为占位/取消信号
        let handle = tokio::spawn(async move {
            // 保持任务存活，直到被 abort
            tokio::time::sleep(std::time::Duration::from_secs(u64::MAX / 4)).await;
            Ok(())
        });

        let rule = ForwardRule {
            id: rule_id.clone(),
            kind: ForwardKind::Remote,
            local_addr: local_target.clone(),
            remote_addr: remote_addr.clone(),
            session_id: sid.clone(),
            active: true,
        };

        self.rules.lock().await.insert(rule_id, ForwardTask {
            local_addr: "0.0.0.0:0".parse().unwrap(),
            kind: ForwardKind::Remote,
            remote_addr: rule.remote_addr.clone(),
            session_id: sid,
            handle,
            cancel: None,
        });

        Ok(rule)
    }

    /// 注册远程转发的取消回调（用于 stop 时调用 cancel_tcpip_forward）
    pub async fn set_remote_cancel(&self, rule_id: &str, cancel: Box<dyn Fn() -> Pin<Box<dyn std::future::Future<Output = Result<()>> + Send>> + Send + Sync>) {
        let mut rules = self.rules.lock().await;
        if let Some(task) = rules.get_mut(rule_id) {
            task.cancel = Some(cancel);
        }
    }

    /// 启动动态 SOCKS5 转发
    pub async fn start_dynamic<F, Fut>(
        &self,
        session_id: &str,
        local_bind: &str,
        open_channel: F,
    ) -> Result<ForwardRule>
    where
        F: Fn(String, u16) -> Fut + Clone + Send + 'static,
        Fut: std::future::Future<Output = Result<russh::Channel<russh::client::Msg>>> + Send,
    {
        let local_addr: SocketAddr = local_bind.parse()
            .map_err(|e| Error::Ssh(format!("Invalid local bind: {}", e)))?;

        let listener = TcpListener::bind(local_addr).await
            .map_err(|e| Error::Ssh(format!("Bind {} failed: {}", local_addr, e)))?;
        let actual_addr = listener.local_addr()?;

        let rule_id = uuid::Uuid::new_v4().to_string();
        let sid = session_id.to_string();
        let open_channel_clone = open_channel.clone();

        let handle = tokio::spawn(async move {
            loop {
                let (local, peer) = match listener.accept().await {
                    Ok(v) => v,
                    Err(e) => {
                        log::warn!("Dynamic forward accept failed: {}", e);
                        continue;
                    }
                };
                log::debug!("SOCKS5 connection from {}", peer);

                let open_channel = open_channel_clone.clone();
                tokio::spawn(async move {
                    if let Err(e) = handle_socks5_connection(local, open_channel).await {
                        log::debug!("SOCKS5 handler error: {}", e);
                    }
                });
            }
        });

        let rule = ForwardRule {
            id: rule_id.clone(),
            kind: ForwardKind::Dynamic,
            local_addr: actual_addr.to_string(),
            remote_addr: "dynamic".to_string(),
            session_id: sid.clone(),
            active: true,
        };

        self.rules.lock().await.insert(rule_id, ForwardTask {
            local_addr: actual_addr,
            kind: ForwardKind::Dynamic,
            remote_addr: "dynamic".to_string(),
            session_id: sid,
            handle,
            cancel: None,
        });

        Ok(rule)
    }

    /// 处理远程转发收到的新连接
    pub async fn handle_remote_event(&self, event: RemoteForwardEvent) {
        let local_target = {
            let rules = self.rules.lock().await;
            let key = rules.iter()
                .filter(|(_, t)| {
                    t.kind == ForwardKind::Remote
                        && t.session_id == event.session_id
                        && t.remote_addr.starts_with(&event.connected_address)
                        && t.remote_addr.ends_with(&format!(":{}", event.connected_port))
                })
                .map(|(id, _)| id.clone())
                .next();
            key.and_then(|id| rules.get(&id).map(|t| t.local_addr.to_string()))
        };

        let Some(local_target) = local_target else {
            log::warn!(
                "No remote forward rule for {}:{} on session {}",
                event.connected_address, event.connected_port, event.session_id
            );
            return;
        };

        tokio::spawn(async move {
            let local = match TcpStream::connect(&local_target).await {
                Ok(s) => s,
                Err(e) => {
                    log::warn!("Remote forward connect to {} failed: {}", local_target, e);
                    return;
                }
            };
            bridge_local_and_channel(local, event.channel).await;
        });
    }

    /// 停止转发
    pub async fn stop(&self, rule_id: &str) -> Result<()> {
        let mut task = self.rules.lock().await.remove(rule_id)
            .ok_or_else(|| Error::Ssh(format!("Forward rule not found: {}", rule_id)))?;

        if let Some(cancel) = task.cancel.take() {
            if let Err(e) = cancel().await {
                log::warn!("Remote forward cancel failed: {}", e);
            }
        }
        task.handle.abort();
        log::info!("Stopped forward {}", rule_id);
        Ok(())
    }

    /// 停止某会话的所有转发
    pub async fn stop_by_session(&self, session_id: &str) {
        let mut rules = self.rules.lock().await;
        let ids: Vec<String> = rules.iter()
            .filter(|(_, t)| t.session_id == session_id)
            .map(|(id, _)| id.clone())
            .collect();
        for id in ids {
            if let Some(mut t) = rules.remove(&id) {
                if let Some(cancel) = t.cancel.take() {
                    let _ = cancel().await;
                }
                t.handle.abort();
            }
        }
    }

    /// 列出所有转发规则
    pub async fn list(&self) -> Vec<ForwardRule> {
        let rules = self.rules.lock().await;
        rules.iter().map(|(id, t)| ForwardRule {
            id: id.clone(),
            kind: t.kind,
            local_addr: t.local_addr.to_string(),
            remote_addr: t.remote_addr.clone(),
            session_id: t.session_id.clone(),
            active: !t.handle.is_finished(),
        }).collect()
    }
}

/// 桥接本地 TCP 流和 SSH 通道的数据
///
/// 使用单个 select 循环同时处理双向数据，避免 Channel 需要同时读写导致的借用冲突。
async fn bridge_local_and_channel(
    mut local: TcpStream,
    mut channel: russh::Channel<russh::client::Msg>,
) {
    let mut buf = vec![0u8; 8192];
    use russh::ChannelMsg;

    loop {
        tokio::select! {
            biased;

            res = local.read(&mut buf) => match res {
                Ok(0) => break,
                Ok(n) => {
                    if channel.data(&buf[..n]).await.is_err() {
                        break;
                    }
                }
                Err(_) => break,
            },

            msg = channel.wait() => match msg {
                Some(ChannelMsg::Data { data }) => {
                    if local.write_all(&data).await.is_err() {
                        break;
                    }
                }
                Some(ChannelMsg::ExtendedData { data, ext: 1 }) => {
                    if local.write_all(&data).await.is_err() {
                        break;
                    }
                }
                Some(ChannelMsg::Close) | Some(ChannelMsg::Eof) => break,
                Some(_) => {}
                None => break,
            },
        }
    }
}

/// 极简 SOCKS5 握手 + CONNECT，通过 SSH direct-tcpip 转发
async fn handle_socks5_connection<F, Fut>(
    mut local: TcpStream,
    open_channel: F,
) -> Result<()>
where
    F: Fn(String, u16) -> Fut + Send,
    Fut: std::future::Future<Output = Result<russh::Channel<russh::client::Msg>>> + Send,
{
    // 1. 读取版本和认证方法数
    let mut buf = [0u8; 2];
    local.read_exact(&mut buf).await
        .map_err(|e| Error::Ssh(format!("SOCKS5 read version: {}", e)))?;
    if buf[0] != 0x05 {
        return Err(Error::Ssh("Unsupported SOCKS version".into()));
    }
    let nmethods = buf[1] as usize;
    let mut methods = vec![0u8; nmethods];
    local.read_exact(&mut methods).await
        .map_err(|e| Error::Ssh(format!("SOCKS5 read methods: {}", e)))?;

    // 2. 回复无认证
    local.write_all(&[0x05, 0x00]).await
        .map_err(|e| Error::Ssh(format!("SOCKS5 write auth: {}", e)))?;

    // 3. 读取请求
    let mut header = [0u8; 4];
    local.read_exact(&mut header).await
        .map_err(|e| Error::Ssh(format!("SOCKS5 read request: {}", e)))?;
    if header[1] != 0x01 {
        local.write_all(&[0x05, 0x07, 0x00, 0x01, 0, 0, 0, 0, 0, 0]).await.ok();
        return Err(Error::Ssh("SOCKS5 only CONNECT supported".into()));
    }

    let (host, port) = match header[3] {
        0x01 => {
            let mut ip = [0u8; 4];
            local.read_exact(&mut ip).await
                .map_err(|e| Error::Ssh(format!("SOCKS5 read ipv4: {}", e)))?;
            let mut port_buf = [0u8; 2];
            local.read_exact(&mut port_buf).await
                .map_err(|e| Error::Ssh(format!("SOCKS5 read port: {}", e)))?;
            let port = u16::from_be_bytes(port_buf);
            (std::net::IpAddr::from(ip).to_string(), port)
        }
        0x03 => {
            let mut len = [0u8; 1];
            local.read_exact(&mut len).await
                .map_err(|e| Error::Ssh(format!("SOCKS5 read domain len: {}", e)))?;
            let mut domain = vec![0u8; len[0] as usize];
            local.read_exact(&mut domain).await
                .map_err(|e| Error::Ssh(format!("SOCKS5 read domain: {}", e)))?;
            let mut port_buf = [0u8; 2];
            local.read_exact(&mut port_buf).await
                .map_err(|e| Error::Ssh(format!("SOCKS5 read port: {}", e)))?;
            let port = u16::from_be_bytes(port_buf);
            let host = String::from_utf8_lossy(&domain).to_string();
            (host, port)
        }
        _ => {
            local.write_all(&[0x05, 0x08, 0x00, 0x01, 0, 0, 0, 0, 0, 0]).await.ok();
            return Err(Error::Ssh("SOCKS5 unsupported address type".into()));
        }
    };

    // 4. 通过 SSH 打开通道
    let channel = open_channel(host.clone(), port).await
        .map_err(|e| Error::Ssh(format!("SOCKS5 tunnel {}:{} failed: {}", host, port, e)))?;

    // 5. 回复成功
    local.write_all(&[0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]).await
        .map_err(|e| Error::Ssh(format!("SOCKS5 write reply: {}", e)))?;

    // 6. 桥接
    bridge_local_and_channel(local, channel).await;

    Ok(())
}
