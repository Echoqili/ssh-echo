//! ProxyJump / 多跳 SSH 支持
//!
//! 设计参考：OpenSSH `-J jump@host`、Purple、ESSH
//!
//! 流程：
//! 1. 连接跳板机（jump host）
//! 2. 在跳板机上打开 `direct-tcpip` 通道指向目标
//! 3. 通过该通道进行第二次 SSH 握手（到目标）
//! 4. 递归支持多跳（链式 ProxyJump）
//!
//! 用法：
//! ```ignore
//! let client = SshClient::new(target_config);
//! client.connect_via_jump(&[&jump_config1, &jump_config2]).await?;
//! ```

use std::sync::Arc;
use std::time::Duration;
use tokio::time::timeout;
use russh::client::Config;
use russh::keys::{PrivateKeyWithHashAlg, decode_secret_key};
use crate::{Error, Result};

use super::client::{authenticate_with_agent, ClientHandler, SshClient};
use super::HostConfig;

/// 通过跳板机连接到目标
pub async fn connect_through_jumps(
    target: &HostConfig,
    jumps: &[HostConfig],
) -> Result<SshClient> {
    if jumps.is_empty() {
        return Err(Error::Ssh("ProxyJump: no jump hosts specified".into()));
    }

    // 1. 连接到第一台跳板机
    let mut current_client = SshClient::new(jumps[0].clone());
    current_client.connect().await?;
    log::info!("🔗 Connected to jump1: {}", jumps[0].host);

    // 2. 链式：通过每台跳板机连接到下一台
    for (i, next) in jumps.iter().enumerate().skip(1) {
        current_client = hop_through(&current_client, next).await?;
        log::info!("🔗 Connected to jump{}: {}", i + 1, next.host);
    }

    // 3. 最后一跳：连接到目标
    let final_client = hop_through(&current_client, target).await?;
    log::info!("🎯 Reached target: {}@{}", target.user, target.host);
    Ok(final_client)
}

/// 通过现有 SSH 连接跳到下一台主机
async fn hop_through(
    current: &SshClient,
    next: &HostConfig,
) -> Result<SshClient> {
    // 在跳板机上打开 direct-tcpip 通道
    let handle = current.handle();
    let channel = handle
        .channel_open_direct_tcpip(
            next.host.clone(),
            next.port as u32,
            "127.0.0.1".to_string(),
            0,
        )
        .await
        .map_err(|e| Error::Ssh(format!("Channel open failed: {}", e)))?;

    // 将 Channel 转为 AsyncRead+AsyncWrite stream
    let stream = channel.into_stream();

    // 配置 SSH 客户端
    let config = Arc::new(Config {
        inactivity_timeout: Some(Duration::from_secs(next.timeout)),
        ..Default::default()
    });

    // 复用 first jump 的 ClientHandler（共享 known_hosts）
    let handler = ClientHandler::for_next_hop(next.clone());

    // 通过隧道流进行第二次 SSH 握手
    let mut new_handle = timeout(
        Duration::from_secs(next.timeout),
        russh::client::connect_stream(config, stream, handler),
    )
    .await
    .map_err(|_| Error::Ssh(format!("Connection to {} timed out", next.host)))?
    .map_err(|e| Error::Ssh(format!("SSH handshake with {} failed: {}", next.host, e)))?;

    // 认证
    let authenticated = match next.auth_method.as_str() {
        "password" => {
            let password = next.password.as_deref().unwrap_or("");
            new_handle
                .authenticate_password(&next.user, password)
                .await?
        }
        "publickey" => {
            let key_path = next
                .identity_file
                .as_deref()
                .ok_or_else(|| Error::SshAuth("No identity file".into()))?;
            let key = load_private_key(key_path, next.identity_passphrase.as_deref())?;
            let key_with_alg = PrivateKeyWithHashAlg::new(Arc::new(key), None);
            new_handle.authenticate_publickey(&next.user, key_with_alg).await?
        }
        "agent" => authenticate_with_agent(&mut new_handle, &next.user).await?,
        _ => {
            return Err(Error::SshAuth(format!(
                "Unsupported auth method: {}",
                next.auth_method
            )))
        }
    };

    if !authenticated.success() {
        return Err(Error::SshAuth(format!(
            "Auth failed on hop {}",
            next.host
        )));
    }

    Ok(SshClient::from_handle(next.clone(), new_handle))
}

/// 加载私钥
fn load_private_key(path: &str, passphrase: Option<&str>) -> Result<russh::keys::PrivateKey> {
    let key_data = std::fs::read_to_string(path)
        .map_err(|e| Error::Ssh(format!("Read key {}: {}", path, e)))?;
    match passphrase {
        Some(pass) => decode_secret_key(&key_data, Some(pass))
            .map_err(|e| Error::Ssh(format!("Decrypt key: {}", e))),
        None => russh::keys::PrivateKey::from_openssh(&key_data)
            .or_else(|_| decode_secret_key(&key_data, None))
            .map_err(|e| Error::Ssh(format!("Parse key: {}", e))),
    }
}

/// 检查 target 是否有 ProxyJump 配置
pub fn has_jump(config: &HostConfig) -> bool {
    config.proxy_jump.is_some() && !config.proxy_jump.as_deref().unwrap_or("").is_empty()
}

/// 解析 ProxyJump 字符串（逗号分隔）
///
/// OpenSSH 支持的格式：
/// - `user@host:port` - 单跳
/// - `user@host:port,user2@host2:port2` - 多跳
/// - `none` - 显式禁用
pub fn parse_proxy_jump(s: &str) -> Vec<JumpSpec> {
    if s.trim().eq_ignore_ascii_case("none") {
        return Vec::new();
    }
    s.split(',')
        .filter_map(|part| JumpSpec::parse(part.trim()))
        .collect()
}

/// 单个跳板机规范
#[derive(Debug, Clone)]
pub struct JumpSpec {
    pub user: String,
    pub host: String,
    pub port: u16,
}

impl JumpSpec {
    pub fn parse(s: &str) -> Option<Self> {
        if s.is_empty() {
            return None;
        }
        // user@host:port
        let (user, rest) = if let Some(idx) = s.find('@') {
            (s[..idx].to_string(), &s[idx + 1..])
        } else {
            (whoami::username(), s)
        };
        let (host, port) = if let Some(idx) = rest.rfind(':') {
            let p = rest[idx + 1..].parse().unwrap_or(22);
            (rest[..idx].to_string(), p)
        } else {
            (rest.to_string(), 22)
        };
        Some(Self { user, host, port })
    }

    pub fn to_host_config(&self) -> HostConfig {
        HostConfig {
            name: format!("{}@{}", self.user, self.host),
            host: self.host.clone(),
            port: self.port,
            user: self.user.clone(),
            auth_method: "agent".to_string(),
            password: None,
            identity_file: None,
            identity_passphrase: None,
            timeout: 30,
            proxy_jump: None,
            group: Some("jump".to_string()),
            tags: vec!["jump".to_string()],
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_single() {
        let jumps = parse_proxy_jump("user@jump.example.com:2222");
        assert_eq!(jumps.len(), 1);
        assert_eq!(jumps[0].user, "user");
        assert_eq!(jumps[0].host, "jump.example.com");
        assert_eq!(jumps[0].port, 2222);
    }

    #[test]
    fn test_parse_multi() {
        let jumps = parse_proxy_jump("a@b:22,c@d:2222");
        assert_eq!(jumps.len(), 2);
        assert_eq!(jumps[1].user, "c");
        assert_eq!(jumps[1].port, 2222);
    }

    #[test]
    fn test_parse_none() {
        let jumps = parse_proxy_jump("none");
        assert!(jumps.is_empty());
    }

    #[test]
    fn test_jump_spec_defaults_to_agent_auth() {
        let jump = JumpSpec::parse("user@jump.example.com:2222").unwrap();
        let config = jump.to_host_config();

        assert_eq!(config.auth_method, "agent");
        assert_eq!(config.identity_file, None);
    }
}
