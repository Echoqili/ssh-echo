//! 端口转发（本地/远程/动态）

use std::net::SocketAddr;
use tokio::net::TcpListener;
use crate::Result;

pub struct PortForward {
    pub local_addr: SocketAddr,
    pub remote_addr: String,
    pub kind: ForwardKind,
}

pub enum ForwardKind {
    Local,
    Remote,
    Dynamic,
}

impl PortForward {
    pub async fn start_local(local: SocketAddr, remote: String) -> Result<Self> {
        let listener = TcpListener::bind(local).await?;
        let actual_addr = listener.local_addr()?;
        log::info!("🔌 Local port forward: {} -> {}", actual_addr, remote);
        Ok(Self {
            local_addr: actual_addr,
            remote_addr: remote,
            kind: ForwardKind::Local,
        })
    }
}
