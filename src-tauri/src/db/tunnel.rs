//! SSH 动态端口转发（用于数据库内网穿透）
//!
//! 原理：
//! 1. 在本地 127.0.0.1:0 启动 TCP 监听
//! 2. 每个连接到来时，通过现有 SSH 会话打开 `direct-tcpip` 通道到内网 DB
//! 3. 本地 socket ⇄ SSH 通道 双向字节桥接
//! 4. DB 驱动（sqlx）连接 127.0.0.1:<local_port>，对应用层无感知
//!
//! 参考：
//! - OpenSSH `-L local:remote`（LocalForward）
//! - russh proxy_jump.rs 的 `channel_open_direct_tcpip` 用法

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;
use tokio::net::TcpListener;
use tokio::task::JoinHandle;

use crate::db::SshTunnelConfig;
use crate::ssh::SshState;
use crate::{Error, Result};

/// 隧道句柄
///
/// 持有此对象期间隧道保持活跃。
/// `Drop` 时自动停止监听（通过 abort 后台 task）。
pub struct TunnelHandle {
    pub local_addr: SocketAddr,
    pub remote: String,
    /// 后台 accept 任务
    _accept_task: JoinHandle<()>,
}

impl std::fmt::Debug for TunnelHandle {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("TunnelHandle")
            .field("local_addr", &self.local_addr)
            .field("remote", &self.remote)
            .finish()
    }
}

impl Drop for TunnelHandle {
    fn drop(&mut self) {
        log::info!(
            "🛑 Stopping SSH tunnel {} -> {}",
            self.local_addr,
            self.remote
        );
        self._accept_task.abort();
    }
}

/// 启动 SSH 动态端口转发
///
/// 返回的 `TunnelHandle` 必须保持存活；drop 时隧道自动关闭。
pub async fn start(ssh_state: &SshState, cfg: &SshTunnelConfig) -> Result<TunnelHandle> {
    // 1. 验证 SSH 会话存在并获取 client 句柄
    let client = ssh_state.sessions.get_client(&cfg.ssh_session_id).await
        .ok_or_else(|| Error::SessionNotFound(cfg.ssh_session_id.clone()))?;

    // 2. 绑定本地随机端口（127.0.0.1:0 → OS 自动分配）
    let listener = TcpListener::bind("127.0.0.1:0").await
        .map_err(|e| Error::Other(format!("Bind local port failed: {}", e)))?;
    let local_addr = listener
        .local_addr()
        .map_err(|e| Error::Other(format!("Get local addr failed: {}", e)))?;
    let remote = format!("{}:{}", cfg.remote_host, cfg.remote_port);

    log::info!(
        "🔒 SSH tunnel up: {} -> {} (via session {})",
        local_addr,
        remote,
        &cfg.ssh_session_id[..8]
    );

    // 3. 启动后台 accept 循环
    let session_id = cfg.ssh_session_id.clone();
    let remote_for_task = remote.clone();

    let accept_task = tokio::spawn(async move {
        accept_loop(listener, client, session_id, remote_for_task).await;
    });

    Ok(TunnelHandle {
        local_addr,
        remote,
        _accept_task: accept_task,
    })
}

/// accept 循环：每个新连接派发到独立任务
async fn accept_loop(
    listener: TcpListener,
    client: Arc<tokio::sync::Mutex<crate::ssh::SshClient>>,
    session_id: String,
    remote: String,
) {
    loop {
        match listener.accept().await {
            Ok((stream, peer)) => {
                log::debug!("🔗 Tunnel new conn from {}", peer);
                let client = client.clone();
                let session_id = session_id.clone();
                let remote = remote.clone();
                tokio::spawn(async move {
                    if let Err(e) = bridge_connection(client, &session_id, &remote, stream).await {
                        log::warn!("⚠️  Tunnel conn error: {}", e);
                    }
                });
            }
            Err(e) => {
                log::error!("❌ Tunnel accept error: {}", e);
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        }
    }
}

/// 处理单个连接：建立 SSH direct-tcpip 通道并桥接字节
async fn bridge_connection(
    client: Arc<tokio::sync::Mutex<crate::ssh::SshClient>>,
    _ssh_session_id: &str,
    remote: &str,
    local_stream: tokio::net::TcpStream,
) -> Result<()> {
    // 解析 remote: host:port
    let (host, port) = parse_host_port(remote)?;

    // 打开 direct-tcpip 通道
    let channel = {
        let mut guard = client.lock().await;
        let handle = guard.handle();
        handle
            .channel_open_direct_tcpip(host.clone(), port, "127.0.0.1".to_string(), 0)
            .await
            .map_err(|e| Error::Ssh(format!(
                "open direct-tcpip {}:{} failed: {}",
                host, port, e
            )))?
    };

    // 转为双向流
    let ssh_stream = channel.into_stream();
    let (mut ssh_read, mut ssh_write) = tokio::io::split(ssh_stream);
    let (mut local_read, mut local_write) = local_stream.into_split();

    // 双向桥接：spawn 两个独立 copy，任一 EOF 自动停止
    let up_task = tokio::spawn(async move {
        tokio::io::copy(&mut local_read, &mut ssh_write).await
    });
    let down_task = tokio::spawn(async move {
        tokio::io::copy(&mut ssh_read, &mut local_write).await
    });

    // 等待任一方向结束（对端断开）
    let (up_res, down_res) = tokio::join!(up_task, down_task);
    let up = up_res.ok().and_then(|r| r.ok()).unwrap_or(0);
    let down = down_res.ok().and_then(|r| r.ok()).unwrap_or(0);
    log::debug!("🔌 Tunnel closed (↓{} ↑{} bytes)", down, up);

    Ok(())
}

/// 解析 "host:port" 字符串
fn parse_host_port(s: &str) -> Result<(String, u32)> {
    let (host, port_str) = s
        .rsplit_once(':')
        .ok_or_else(|| Error::Other(format!("Invalid host:port: {}", s)))?;
    let port: u32 = port_str
        .parse()
        .map_err(|e| Error::Other(format!("Invalid port {}: {}", port_str, e)))?;
    Ok((host.to_string(), port))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_host_port() {
        assert_eq!(
            parse_host_port("127.0.0.1:3306").unwrap(),
            ("127.0.0.1".to_string(), 3306)
        );
        assert_eq!(
            parse_host_port("db.internal:5432").unwrap(),
            ("db.internal".to_string(), 5432)
        );
        assert!(parse_host_port("invalid").is_err());
    }
}
