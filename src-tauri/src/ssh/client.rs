//! russh 客户端封装
//!
//! 设计目标：
//! - 异步优先（tokio 运行时）
//! - 连接复用（同一主机多个会话共享连接）
//! - 自动重连（带退避策略）
//! - 主机密钥验证（TOFU + 持久化）

use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, Mutex};
use russh::{
    client::{AuthResult, Handle},
    Channel, Disconnect, Preferred,
};
use super::port_forward::{RemoteForwardEvent};
use russh::kex;
use russh::keys::{
    agent::client::{AgentClient, AgentStream},
    decode_secret_key,
    PrivateKeyWithHashAlg,
    PublicKey,
};

use super::HostConfig;
use super::command::CommandResult;
use super::known_hosts::{KnownHosts, HostKeyPolicy};
use crate::{Error, Result};

/// 重连配置
#[derive(Clone, Debug)]
pub struct ReconnectConfig {
    /// 是否启用自动重连
    pub enabled: bool,
    /// 最大重连次数
    pub max_attempts: u32,
    /// 初始延迟（毫秒）
    pub initial_delay_ms: u64,
    /// 最大延迟（毫秒）
    pub max_delay_ms: u64,
    /// 退避倍数
    pub multiplier: f64,
}

impl Default for ReconnectConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            max_attempts: 5,
            initial_delay_ms: 1000,
            max_delay_ms: 30000,
            multiplier: 2.0,
        }
    }
}

/// SSH 客户端
pub struct SshClient {
    config: HostConfig,
    handle: Option<Handle<ClientHandler>>,
    reconnect_config: ReconnectConfig,
    reconnect_attempts: u32,
    session_id: Option<String>,
    forward_event_tx: Option<mpsc::UnboundedSender<RemoteForwardEvent>>,
    policy: HostKeyPolicy,
    upstream: Vec<SshClient>,
}

impl SshClient {
    /// 从已有的 handle 构造（用于 ProxyJump）
    pub fn from_handle(config: HostConfig, handle: Handle<ClientHandler>) -> Self {
        Self {
            config,
            handle: Some(handle),
            reconnect_config: ReconnectConfig::default(),
            reconnect_attempts: 0,
            session_id: None,
            forward_event_tx: None,
            policy: HostKeyPolicy::AcceptNew,
            upstream: Vec::new(),
        }
    }

    /// 设置会话 ID（用于远程端口转发事件关联）
    pub fn set_session_id(&mut self, id: String) {
        self.session_id = Some(id);
    }

    /// 设置远程转发事件发送器
    pub fn set_forward_event_tx(&mut self, tx: mpsc::UnboundedSender<RemoteForwardEvent>) {
        self.forward_event_tx = Some(tx);
    }

    /// 获取底层 russh handle（用于打开直连通道）
    pub fn handle(&self) -> &Handle<ClientHandler> {
        self.handle.as_ref()
            .expect("SshClient not connected")
    }

    /// 接管 handle（消耗 self）
    pub fn into_handle(self) -> Option<Handle<ClientHandler>> {
        self.handle
    }

    /// 设置重连配置
    pub fn with_reconnect_config(self, config: ReconnectConfig) -> Self {
        Self {
            reconnect_config: config,
            ..self
        }
    }
}

/// 客户端处理器（主机密钥验证 + 连接事件）
#[derive(Clone)]
pub struct ClientHandler {
    config: HostConfig,
    known_hosts: Arc<Mutex<KnownHosts>>,
    policy: HostKeyPolicy,
    session_id: Option<String>,
    forward_event_tx: Option<mpsc::UnboundedSender<RemoteForwardEvent>>,
}

impl russh::client::Handler for ClientHandler {
    type Error = russh::Error;

    async fn server_channel_open_forwarded_tcpip(
        &mut self,
        channel: Channel<russh::client::Msg>,
        connected_address: &str,
        connected_port: u32,
        originator_address: &str,
        originator_port: u32,
        _session: &mut russh::client::Session,
    ) -> std::result::Result<(), Self::Error> {
        if let (Some(session_id), Some(tx)) = (self.session_id.clone(), self.forward_event_tx.clone()) {
            let event = RemoteForwardEvent {
                session_id,
                channel,
                connected_address: connected_address.to_string(),
                connected_port,
                originator_address: originator_address.to_string(),
                originator_port,
            };
            let _ = tx.send(event);
        }
        Ok(())
    }

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKey,
    ) -> std::result::Result<bool, Self::Error> {
        use russh::keys::HashAlg;
        let fp = server_public_key.fingerprint(HashAlg::Sha256);
        log::debug!("Server key fingerprint: {}", fp);

        let mut known = self.known_hosts.lock().await;

        match self.policy {
            HostKeyPolicy::NoVerify => {
                log::warn!("⚠️  Host key verification DISABLED (insecure)");
                Ok(true)
            }
            HostKeyPolicy::AcceptNew => {
                // TOFU: 如果已存在，验证；否则接受并保存
                if let Some(existing) = known.lookup(&self.config.host, self.config.port) {
                    if existing.fingerprint_sha256 == fp.to_string() {
                        log::info!("✅ Host key matched: {}", self.config.host);
                        Ok(true)
                    } else {
                        log::error!(
                            "🚨 HOST KEY CHANGED for {}! Possible MITM attack.\n  Expected: {}\n  Got: {}",
                            self.config.host, existing.fingerprint_sha256, fp
                        );
                        Ok(false)
                    }
                } else {
                    // 首次连接，保存
                    match known.add(&self.config.host, self.config.port, server_public_key) {
                        Ok(saved_fp) => {
                            log::info!("🆕 New host key trusted (TOFU): {} -> {}", self.config.host, saved_fp);
                            Ok(true)
                        }
                        Err(e) => {
                            log::error!("Failed to save host key: {}", e);
                            Ok(false)
                        }
                    }
                }
            }
            HostKeyPolicy::Strict => {
                if let Some(existing) = known.lookup(&self.config.host, self.config.port) {
                    if existing.fingerprint_sha256 == fp.to_string() {
                        Ok(true)
                    } else {
                        log::error!("🚨 HOST KEY MISMATCH (strict mode): {}", self.config.host);
                        Ok(false)
                    }
                } else {
                    log::error!("🚨 Unknown host (strict mode): {}", self.config.host);
                    Ok(false)
                }
            }
        }
    }
}

impl SshClient {
    /// 创建新的 SSH 客户端
    pub fn new(config: HostConfig) -> Self {
        // 首次建立连接时不自动重试，避免用户长时间无反馈。
        // 自动重连策略仅适用于后续断线恢复场景。
        let mut reconnect_config = ReconnectConfig::default();
        reconnect_config.enabled = false;

        Self {
            config,
            handle: None,
            reconnect_config,
            reconnect_attempts: 0,
            session_id: None,
            forward_event_tx: None,
            policy: HostKeyPolicy::AcceptNew,
            upstream: Vec::new(),
        }
    }

    /// 使用指定的主机密钥策略
    pub fn with_policy(mut self, policy: HostKeyPolicy) -> Self {
        self.policy = policy;
        self
    }

    /// Connect through explicit hops, retaining every upstream handle for the
    /// entire target lifetime. Each hop has a bounded establishment deadline.
    pub async fn connect_with_jumps(&mut self, jumps: &[HostConfig]) -> Result<()> {
        if jumps.is_empty() { return Err(Error::Ssh("ProxyJump: no jump hosts specified".into())); }
        let mut upstream: Vec<SshClient> = Vec::with_capacity(jumps.len());
        for jump in jumps {
            let mut client = SshClient::new(jump.clone()).with_policy(self.policy.clone());
            if let Some(previous) = upstream.last() {
                client.connect_over(previous).await?;
            } else {
                client.connect_once().await?;
            }
            upstream.push(client);
        }
        self.connect_over(upstream.last().unwrap()).await?;
        self.upstream = upstream;
        Ok(())
    }

    async fn connect_over(&mut self, previous: &SshClient) -> Result<()> {
        let deadline = Duration::from_secs(self.config.timeout.max(1));
        tokio::time::timeout(deadline, async {
            let channel = previous.handle().channel_open_direct_tcpip(
                self.config.host.clone(), self.config.port.into(), "127.0.0.1", 0).await
                .map_err(|e| Error::Ssh(format!("ProxyJump channel failed: {e}")))?;
            let config = Arc::new(self.transport_config());
            let handler = self.handler()?;
            let handle = russh::client::connect_stream(config, channel.into_stream(), handler).await
                .map_err(|e| Error::Ssh(format!("ProxyJump handshake failed: {e}")))?;
            self.authenticate(handle).await
        }).await.map_err(|_| Error::Ssh("ProxyJump connection/authentication timed out".into()))?
    }

    fn handler(&self) -> Result<ClientHandler> {
        // A corrupt/unreadable trust store is an error, never a new TOFU store.
        let known_hosts = KnownHosts::load_default()?;
        Ok(ClientHandler {
            config:self.config.clone(), known_hosts:Arc::new(Mutex::new(known_hosts)),
            policy:self.policy.clone(), session_id:self.session_id.clone(),
            forward_event_tx:self.forward_event_tx.clone(),
        })
    }

    /// 计算下一次重连延迟（指数退避）
    fn calculate_reconnect_delay(&self) -> Duration {
        if self.reconnect_attempts == 0 {
            return Duration::from_millis(self.reconnect_config.initial_delay_ms);
        }

        let delay_ms = self.reconnect_config.initial_delay_ms
            * (self.reconnect_config.multiplier.powi(self.reconnect_attempts as i32) as u64);

        Duration::from_millis(delay_ms.min(self.reconnect_config.max_delay_ms))
    }

    /// 连接到 SSH 服务器（带自动重连）
    pub async fn connect(&mut self) -> Result<()> {
        if let Some(specification) = self.config.proxy_jump.as_deref() {
            let jumps = super::proxy_jump::parse_proxy_jump(specification)?;
            if !jumps.is_empty() {
                let jumps: Vec<_> = jumps.into_iter().map(|jump| {
                    let mut config = jump.to_host_config();
                    config.timeout = self.config.timeout;
                    config
                }).collect();
                return self.connect_with_jumps(&jumps).await;
            }
        }
        loop {
            match self.connect_once().await {
                Ok(_) => {
                    self.reconnect_attempts = 0;
                    return Ok(());
                }
                Err(e) => {
                    log::warn!(
                        "⚠️  Connection attempt failed for {}@{}: {}",
                        self.config.user, self.config.host, e
                    );
                    if !self.reconnect_config.enabled {
                        return Err(e);
                    }

                    self.reconnect_attempts += 1;
                    if self.reconnect_attempts > self.reconnect_config.max_attempts {
                        log::error!(
                            "❌ Max reconnect attempts ({}) reached for {}",
                            self.reconnect_config.max_attempts,
                            self.config.host
                        );
                        return Err(e);
                    }

                    let delay = self.calculate_reconnect_delay();
                    log::warn!(
                        "⚠️  Connection failed (attempt {}): {}. Retrying in {}ms...",
                        self.reconnect_attempts,
                        e,
                        delay.as_millis()
                    );

                    tokio::time::sleep(delay).await;
                }
            }
        }
    }

    /// 单次连接尝试（带整体超时）
    async fn connect_once(&mut self) -> Result<()> {
        log::info!("🔌 Connecting to {}@{}:{}", self.config.user, self.config.host, self.config.port);
        let timeout = Duration::from_secs(self.config.timeout.max(1));
        log::debug!("⏱️  connection timeout set to {}s", timeout.as_secs());

        let started = Instant::now();
        match tokio::time::timeout(timeout, self.connect_once_inner()).await {
            Ok(result) => {
                log::info!(
                    "✅ Connected to {} (elapsed {}ms)",
                    self.config.host,
                    started.elapsed().as_millis()
                );
                result
            }
            Err(_) => {
                log::error!(
                    "⏱️  Connection timeout for {}@{}:{} after {}ms (timeout {}s)",
                    self.config.user,
                    self.config.host,
                    self.config.port,
                    started.elapsed().as_millis(),
                    timeout.as_secs()
                );
                Err(Error::Ssh(format!(
                    "连接 {}:{} 超时（{} 秒），请检查主机地址、端口和网络",
                    self.config.host, self.config.port, self.config.timeout
                )))
            }
        }
    }

    fn transport_config(&self) -> russh::client::Config {
        log::debug!(
            "[{}] building russh config (no idle timeout, kex={:?})",
            self.config.host,
            &[
                "curve25519-sha256",
                "curve25519-sha256@libssh.org",
                "diffie-hellman-group14-sha256",
            ][..]
        );

        russh::client::Config {
            // connect_once enforces the establishment deadline separately.
            // Idle terminals must remain connected until explicitly closed.
            inactivity_timeout: None,
            preferred: Preferred {
                kex: std::borrow::Cow::Owned(vec![
                    kex::Name::try_from("curve25519-sha256").unwrap(),
                    kex::Name::try_from("curve25519-sha256@libssh.org").unwrap(),
                    kex::Name::try_from("diffie-hellman-group14-sha256").unwrap(),
                ]),
                ..Default::default()
            },
            ..Default::default()
        }
    }

    /// 单次连接尝试内部逻辑
    async fn connect_once_inner(&mut self) -> Result<()> {
        let started = Instant::now();
        let config = Arc::new(self.transport_config());

        let handler = self.handler()?;

        let addr = format!("{}:{}", self.config.host, self.config.port);
        log::debug!("[{}] starting TCP/SSH handshake to {}", self.config.host, addr);
        let handle = russh::client::connect(config, (self.config.host.as_str(), self.config.port), handler).await.map_err(|e| {
            log::error!(
                "[{}] SSH handshake failed after {}ms: {}",
                self.config.host,
                started.elapsed().as_millis(),
                e
            );
            Error::Ssh(format!("SSH handshake failed: {}", e))
        })?;
        log::debug!(
            "[{}] SSH handshake completed in {}ms",
            self.config.host,
            started.elapsed().as_millis()
        );

        self.authenticate(handle).await
    }

    async fn authenticate(&mut self, mut handle: Handle<ClientHandler>) -> Result<()> {
        let started = Instant::now();
        log::info!(
            "[{}] authenticating user '{}' via {}",
            self.config.host,
            self.config.user,
            self.config.auth_method
        );
        let auth_started = Instant::now();
        let authenticated = match self.config.auth_method.as_str() {
            "password" => {
                let has_password = self
                    .config
                    .password
                    .as_ref()
                    .map(|p| !p.is_empty())
                    .unwrap_or(false);
                log::debug!(
                    "[{}] trying password authentication (password_provided={})",
                    self.config.host, has_password
                );
                handle
                    .authenticate_password(&self.config.user, self.config.password.as_deref().unwrap_or(""))
                    .await
                    .map_err(|e| Error::Ssh(format!("Password authentication failed: {}", e)))
            }
            "publickey" => {
                let key_path = self.config.identity_file.as_deref().ok_or_else(|| {
                    Error::SshAuth("No identity file specified".into())
                })?;
                log::debug!(
                    "[{}] trying publickey authentication with key '{}'",
                    self.config.host, key_path
                );
                let key = load_private_key(key_path, self.config.identity_passphrase.as_deref())?;
                let hash_alg = handle.best_supported_rsa_hash().await?.flatten();
                let key_with_alg = PrivateKeyWithHashAlg::new(Arc::new(key), hash_alg);
                handle
                    .authenticate_publickey(&self.config.user, key_with_alg)
                    .await
                    .map_err(|e| Error::Ssh(format!("Public key authentication failed: {}", e)))
            }
            "agent" => {
                log::debug!("[{}] trying SSH agent authentication", self.config.host);
                authenticate_with_agent(&mut handle, &self.config.user).await
            }
            method => {
                log::error!("[{}] unknown auth method '{}'", self.config.host, method);
                return Err(Error::SshAuth(format!("Unknown auth method: {}", method)));
            }
        }
        .map_err(|e| {
            log::error!(
                "[{}] authentication error after {}ms: {}",
                self.config.host,
                auth_started.elapsed().as_millis(),
                e
            );
            Error::SshAuth(format!("Authentication failed: {}", e))
        })?;

        if !authenticated.success() {
            log::error!(
                "[{}] authentication failed (method={}) after {}ms",
                self.config.host,
                self.config.auth_method,
                auth_started.elapsed().as_millis()
            );
            return Err(Error::SshAuth("Authentication failed".into()));
        }
        log::info!(
            "[{}] authentication succeeded in {}ms",
            self.config.host,
            auth_started.elapsed().as_millis()
        );

        self.handle = Some(handle);
        log::info!(
            "[{}] connection fully established in {}ms",
            self.config.host,
            started.elapsed().as_millis()
        );
        Ok(())
    }

    /// 打开新通道
    pub async fn open_channel(&self) -> Result<Channel<russh::client::Msg>> {
        let handle = self.handle.as_ref()
            .ok_or_else(|| Error::Ssh("Not connected".into()))?;
        let channel = handle.channel_open_session().await?;
        Ok(channel)
    }

    /// 请求远程端口转发（服务器监听 remote_host:remote_port）
    /// 返回实际分配的端口；当请求 port == 0 时，服务器会分配一个可用端口。
    pub async fn request_remote_forward(&mut self, remote_host: &str, remote_port: u16) -> Result<u16> {
        let handle = self.handle.as_mut()
            .ok_or_else(|| Error::Ssh("Not connected".into()))?;
        let allocated = handle
            .tcpip_forward(remote_host.to_string(), remote_port as u32)
            .await
            .map_err(|e| Error::Ssh(format!(
                "tcpip_forward {}:{} failed: {}",
                remote_host, remote_port, e
            )))?;
        Ok(allocated as u16)
    }

    /// 取消远程端口转发
    pub async fn cancel_remote_forward(&mut self, remote_host: &str, remote_port: u16) -> Result<()> {
        let handle = self.handle.as_mut()
            .ok_or_else(|| Error::Ssh("Not connected".into()))?;
        handle
            .cancel_tcpip_forward(remote_host.to_string(), remote_port as u32)
            .await
            .map_err(|e| Error::Ssh(format!(
                "cancel_tcpip_forward {}:{} failed: {}",
                remote_host, remote_port, e
            )))?;
        Ok(())
    }

    /// 执行命令（同步模式 - 等待完成）
    pub async fn exec(&mut self, cmd: &str) -> Result<CommandResult> {
        use std::time::Instant;
        let handle = self.handle.as_ref()
            .ok_or_else(|| Error::Ssh("Not connected".into()))?;
        let mut channel = handle.channel_open_session().await?;
        channel.exec(true, cmd).await?;

        let mut stdout = String::new();
        let mut stderr = String::new();
        let mut exit_code = 0;
        let start = Instant::now();

        // 读取直到通道关闭
        use russh::ChannelMsg;
        while let Some(msg) = channel.wait().await {
            match msg {
                ChannelMsg::Data { ref data } => {
                    stdout.push_str(&String::from_utf8_lossy(data));
                }
                ChannelMsg::ExtendedData { ref data, ext: 1 } => {
                    stderr.push_str(&String::from_utf8_lossy(data));
                }
                ChannelMsg::ExitStatus { exit_status } => {
                    exit_code = exit_status as i32;
                }
                _ => {}
            }
        }

        Ok(CommandResult {
            stdout,
            stderr,
            exit_code,
            duration_ms: start.elapsed().as_millis() as u64,
        })
    }

    /// 打开交互式 Shell（用于 PTY）
    pub async fn open_shell(&mut self, cols: u16, rows: u16) -> Result<Channel<russh::client::Msg>> {
        let handle = self.handle.as_ref()
            .ok_or_else(|| Error::Ssh("Not connected".into()))?;
        let channel = handle.channel_open_session().await?;
        // 请求 PTY
        channel.request_pty(
            true,
            "xterm-256color",
            cols.into(),
            rows.into(),
            0u32,
            0u32,
            &[],
        ).await?;
        channel.request_shell(true).await?;
        Ok(channel)
    }

    /// 断开连接
    pub async fn disconnect(&mut self) -> Result<()> {
        let result = if let Some(handle) = self.handle.take() {
            handle.disconnect(Disconnect::ByApplication, "Client disconnecting", "en").await.map_err(Error::from)
        } else { Ok(()) };
        // Close target first, then intermediate transports from nearest to farthest.
        for upstream in self.upstream.iter_mut().rev() {
            if let Some(handle) = upstream.handle.take() {
                let _ = handle.disconnect(Disconnect::ByApplication, "Jump disconnecting", "en").await;
            }
        }
        self.upstream.clear();
        result
    }

    /// 获取配置
    pub fn config(&self) -> &HostConfig {
        &self.config
    }

    /// 检测底层 SSH 连接是否已断开
    ///
    /// russh 0.50 的 `Handle::is_closed()` 同步返回连接状态。
    /// 用于 keepalive 监控任务定期探测死连接。
    pub fn is_closed(&self) -> bool {
        self.handle.as_ref().map(|h| h.is_closed()).unwrap_or(true)
    }
}

#[cfg(test)]
mod live_transport_tests {
    use super::*;

    #[tokio::test]
    async fn abrupt_transport_loss_is_isolated_and_auth_failure_can_be_retried() {
        struct Server;
        impl russh::server::Handler for Server {
            type Error = russh::Error;
            async fn auth_password(&mut self, _: &str, password: &str) -> std::result::Result<russh::server::Auth, Self::Error> {
                Ok(if password == "test-only" { russh::server::Auth::Accept }
                    else { russh::server::Auth::Reject { proceed_with_methods: None } })
            }
            async fn channel_open_session(&mut self, _: Channel<russh::server::Msg>, _: &mut russh::server::Session) -> std::result::Result<bool, Self::Error> {
                Ok(true)
            }
            async fn exec_request(&mut self, id: russh::ChannelId, command: &[u8], session: &mut russh::server::Session) -> std::result::Result<(), Self::Error> {
                session.channel_success(id)?;
                session.data(id, russh::CryptoVec::from_slice(command))?;
                session.exit_status_request(id, 0)?;
                session.eof(id)?;
                session.close(id)?;
                Ok(())
            }
        }
        struct AbortOnDrop(tokio::task::AbortHandle);
        impl Drop for AbortOnDrop { fn drop(&mut self) { self.0.abort(); } }
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let server_address = listener.local_addr().unwrap();
        let mut config = russh::server::Config::default();
        config.auth_rejection_time = Duration::ZERO;
        config.keys.push(russh::keys::PrivateKey::random(&mut rand::rngs::OsRng, russh::keys::Algorithm::Ed25519).unwrap());
        let config = Arc::new(config);
        let server = tokio::spawn(async move {
            let mut connections = tokio::task::JoinSet::new();
            loop {
                let (stream, _) = listener.accept().await.unwrap();
                let config = config.clone();
                connections.spawn(async move {
                    if let Ok(session) = russh::server::run_stream(config, stream, Server).await { let _ = session.await; }
                });
            }
        });
        let _server_cleanup = AbortOnDrop(server.abort_handle());
        // Drop just one TCP bridge to simulate network loss, never host networking.
        let proxy_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let proxy_port = proxy_listener.local_addr().unwrap().port();
        let (bridges, mut bridge_rx) = tokio::sync::mpsc::unbounded_channel();
        let proxy = tokio::spawn(async move {
            let mut connections = tokio::task::JoinSet::new();
            loop {
                let (mut incoming, _) = proxy_listener.accept().await.unwrap();
                let mut outgoing = tokio::net::TcpStream::connect(server_address).await.unwrap();
                let handle = connections.spawn(async move {
                    let _ = tokio::io::copy_bidirectional(&mut incoming, &mut outgoing).await;
                });
                let _ = bridges.send(handle);
            }
        });
        let _proxy_cleanup = AbortOnDrop(proxy.abort_handle());
        tokio::time::timeout(Duration::from_secs(15), async {
            let host: HostConfig = serde_json::from_value(serde_json::json!({
                "name":"isolated-fault-test", "host":"127.0.0.1", "port":proxy_port,
                "user":"test", "password":"test-only", "authMethod":"password", "timeout":2
            })).unwrap();
            // Only this generated loopback fixture bypasses trust persistence.
            let mut first = SshClient::new(host.clone()).with_policy(HostKeyPolicy::NoVerify);
            let mut second = SshClient::new(host).with_policy(HostKeyPolicy::NoVerify);
            first.connect().await.unwrap();
            let first_bridge = bridge_rx.recv().await.unwrap();
            second.connect().await.unwrap();
            let _second_bridge = bridge_rx.recv().await.unwrap();
            assert_eq!(first.exec("before-loss").await.unwrap().stdout, "before-loss");
            first_bridge.abort();
            tokio::time::timeout(Duration::from_secs(2), async {
                while !first.is_closed() { tokio::task::yield_now().await; }
            }).await.expect("transport closure must be observable");
            assert!(first.exec("unavailable").await.is_err());
            assert_eq!(second.exec("independent").await.unwrap().stdout, "independent");
            first.config.password = Some("wrong-test-only".into());
            assert!(first.connect().await.is_err(), "wrong credentials must fail");
            first.config.password = Some("test-only".into());
            first.connect().await.expect("retry after authentication failure");
            assert_eq!(first.exec("recovered").await.unwrap().stdout, "recovered");
            assert_eq!(second.exec("still-independent").await.unwrap().stdout, "still-independent");
            first.disconnect().await.unwrap();
            second.disconnect().await.unwrap();
            assert!(first.is_closed() && second.is_closed());
        }).await.expect("fault recovery check exceeded its deadline");
    }

    #[tokio::test]
    async fn explicit_strict_policy_rejects_unknown_loopback_host() {
        struct Server;
        impl russh::server::Handler for Server {
            type Error = russh::Error;
            async fn auth_password(&mut self, _: &str, _: &str) -> std::result::Result<russh::server::Auth, Self::Error> {
                Ok(russh::server::Auth::Accept)
            }
        }
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let mut config = russh::server::Config::default();
        config.keys.push(russh::keys::PrivateKey::random(&mut rand::rngs::OsRng, russh::keys::Algorithm::Ed25519).unwrap());
        let task = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            if let Ok(session) = russh::server::run_stream(Arc::new(config), stream, Server).await { let _ = session.await; }
        });
        let host: HostConfig = serde_json::from_value(serde_json::json!({
            "name":"strict", "host":"127.0.0.1", "port":port, "user":"test", "timeout":2
        })).unwrap();
        let mut client = SshClient::new(host).with_policy(HostKeyPolicy::Strict);
        let result = client.connect().await;
        if result.is_ok() { client.disconnect().await.unwrap(); }
        task.abort();
        assert!(result.is_err(), "explicit strict policy must refuse an untrusted host");
    }

    #[tokio::test]
    async fn two_jump_transports_survive_idle_and_close_with_target() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        #[derive(Clone)]
        struct Server(Arc<AtomicUsize>);
        impl russh::server::Handler for Server {
            type Error = russh::Error;
            async fn auth_password(&mut self, _: &str, _: &str) -> std::result::Result<russh::server::Auth, Self::Error> {
                Ok(russh::server::Auth::Accept)
            }
            async fn channel_open_session(&mut self, _: Channel<russh::server::Msg>, _: &mut russh::server::Session) -> std::result::Result<bool, Self::Error> { Ok(true) }
            async fn channel_open_direct_tcpip(&mut self, channel: Channel<russh::server::Msg>, host: &str, port: u32, _: &str, _: u32, _: &mut russh::server::Session) -> std::result::Result<bool, Self::Error> {
                assert!(host.ends_with(".invalid"), "test must reach the destination through the forwarding channel");
                let socket = tokio::net::TcpStream::connect(("127.0.0.1", port as u16)).await.unwrap();
                self.0.fetch_add(1, Ordering::SeqCst);
                tokio::spawn(async move {
                    let mut socket = socket;
                    let mut stream = channel.into_stream();
                    let _ = tokio::io::copy_bidirectional(&mut stream, &mut socket).await;
                });
                Ok(true)
            }
        }
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let routes = Arc::new(AtomicUsize::new(0));
        let mut config = russh::server::Config::default();
        config.keys.push(russh::keys::PrivateKey::random(&mut rand::rngs::OsRng, russh::keys::Algorithm::Ed25519).unwrap());
        let config = Arc::new(config);
        let server = Server(routes.clone());
        let server_task = tokio::spawn(async move {
            let mut tasks = tokio::task::JoinSet::new();
            loop {
                let (stream, _) = listener.accept().await.unwrap();
                let config = config.clone(); let handler = server.clone();
                tasks.spawn(async move { if let Ok(session) = russh::server::run_stream(config, stream, handler).await { let _ = session.await; } });
            }
        });
        let first: HostConfig = serde_json::from_value(serde_json::json!({
            "name":"loopback", "host":"127.0.0.1", "port":port,"user":"test", "timeout":1
        })).unwrap();
        let mut second = first.clone(); second.host = "hop.invalid".into();
        let mut target = first.clone(); target.host = "target.invalid".into();
        let mut client = SshClient::new(target).with_policy(HostKeyPolicy::NoVerify);
        client.connect_with_jumps(&[first, second]).await.unwrap();
        assert_eq!(client.upstream.len(), 2);
        assert_eq!(routes.load(Ordering::SeqCst), 2);
        tokio::time::sleep(Duration::from_millis(1300)).await;
        assert!(!client.is_closed());
        let channel = client.open_channel().await.unwrap();
        channel.close().await.unwrap();
        client.disconnect().await.unwrap();
        assert!(client.upstream.is_empty());
        assert!(client.is_closed());
        server_task.abort();
    }

    #[tokio::test]
    async fn idle_connection_outlives_establishment_timeout() {
        struct Server;
        impl russh::server::Handler for Server {
            type Error = russh::Error;
            async fn auth_none(&mut self, _: &str) -> std::result::Result<russh::server::Auth, Self::Error> {
                Ok(russh::server::Auth::Accept)
            }
        }
        struct Client;
        impl russh::client::Handler for Client {
            type Error = russh::Error;
            async fn check_server_key(&mut self, _: &PublicKey) -> std::result::Result<bool, Self::Error> {
                Ok(true) // Ephemeral key for this isolated loopback connection only.
            }
        }
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let mut config = russh::server::Config::default();
        config.keys.push(russh::keys::PrivateKey::random(&mut rand::rngs::OsRng, russh::keys::Algorithm::Ed25519).unwrap());
        let server_task = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            russh::server::run_stream(Arc::new(config), stream, Server).await.unwrap().await
        });
        let host: HostConfig = serde_json::from_value(serde_json::json!({
            "name": "loopback", "host": "127.0.0.1", "user": "test", "timeout": 1
        })).unwrap();
        let config = SshClient::new(host).transport_config();
        let mut handle = russh::client::connect(Arc::new(config), address, Client).await.unwrap();
        assert!(handle.authenticate_none("test").await.unwrap().success());
        tokio::time::sleep(Duration::from_millis(1300)).await;
        let still_connected = !handle.is_closed();
        let _ = handle.disconnect(Disconnect::ByApplication, "test complete", "en").await;
        server_task.abort();
        assert!(still_connected, "connection timeout must not terminate an established idle SSH session");
    }
}

/// 加载 SSH 私钥
fn load_private_key(path: &str, passphrase: Option<&str>) -> Result<russh::keys::PrivateKey> {
    let key_data = std::fs::read_to_string(path)
        .map_err(|e| Error::Ssh(format!("Failed to read key {}: {}", path, e)))?;

    let key = match passphrase {
        Some(pass) => decode_secret_key(&key_data, Some(pass))
            .map_err(|e| Error::Ssh(format!("Failed to decrypt key: {}", e)))?,
        None => russh::keys::PrivateKey::from_openssh(&key_data)
            .or_else(|_| decode_secret_key(&key_data, None))
            .map_err(|e| Error::Ssh(format!("Failed to parse key: {}", e)))?,
    };

    Ok(key)
}

type DynamicAgentClient = AgentClient<Box<dyn AgentStream + Send + Unpin + 'static>>;

pub(super) async fn authenticate_with_agent(
    handle: &mut Handle<ClientHandler>,
    user: &str,
) -> Result<AuthResult> {
    let mut agent = connect_ssh_agent().await?;
    let identities = agent.request_identities().await.map_err(|e| {
        Error::SshAuth(format!("SSH agent identity lookup failed: {}", e))
    })?;

    if identities.is_empty() {
        return Err(Error::SshAuth("SSH agent has no identities loaded".into()));
    }

    let hash_alg = handle.best_supported_rsa_hash().await?.flatten();
    let mut last_result = None;

    for identity in identities {
        let result = handle
            .authenticate_publickey_with(user.to_string(), identity, hash_alg, &mut agent)
            .await
            .map_err(|e| Error::SshAuth(format!("SSH agent signing failed: {}", e)))?;

        if result.success() {
            return Ok(result);
        }
        last_result = Some(result);
    }

    Ok(last_result.expect("agent identities were checked before authentication"))
}

#[cfg(unix)]
async fn connect_ssh_agent() -> Result<DynamicAgentClient> {
    let agent = AgentClient::connect_env()
        .await
        .map_err(|e| Error::SshAuth(format!("SSH agent unavailable: {}", e)))?;
    Ok(agent.dynamic())
}

#[cfg(windows)]
async fn connect_ssh_agent() -> Result<DynamicAgentClient> {
    const WINDOWS_OPENSSH_AGENT_PIPE: &str = r"\\.\pipe\openssh-ssh-agent";

    let pipe = std::env::var("SSH_AUTH_SOCK")
        .unwrap_or_else(|_| WINDOWS_OPENSSH_AGENT_PIPE.to_string());

    match AgentClient::connect_named_pipe(&pipe).await {
        Ok(agent) => Ok(agent.dynamic()),
        Err(e) => {
            log::debug!("Windows OpenSSH agent pipe unavailable: {}", e);
            Ok(AgentClient::connect_pageant().await.dynamic())
        }
    }
}
