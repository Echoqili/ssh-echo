//! SSH Config 文件解析（兼容 OpenSSH 格式）
//!
//! 支持的指令：Host, HostName, Port, User, IdentityFile, PreferredAuthentications 等

use serde::{Deserialize, Serialize};
use std::path::Path;
use crate::{Error, Result};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct HostConfig {
    pub name: String,
    pub host: String,
    pub port: u16,
    pub user: String,
    pub auth_method: String,  // password, publickey, agent
    pub password: Option<String>,
    pub identity_file: Option<String>,
    pub identity_passphrase: Option<String>,
    pub timeout: u64,
    pub proxy_jump: Option<String>,
    pub group: Option<String>,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SshConfig {
    pub hosts: Vec<HostConfig>,
}

impl SshConfig {
    /// 从 ~/.ssh/config 加载
    pub fn from_default_path() -> Result<Self> {
        let home = dirs::home_dir()
            .ok_or_else(|| Error::Config("Cannot find home directory".into()))?;
        let path = home.join(".ssh").join("config");
        Self::from_file(&path)
    }

    /// 从指定文件加载
    pub fn from_file(path: &Path) -> Result<Self> {
        if !path.exists() {
            log::warn!("SSH config not found: {}", path.display());
            return Ok(Self::default());
        }
        let content = std::fs::read_to_string(path)
            .map_err(|e| Error::Config(format!("Read SSH config: {}", e)))?;
        Self::parse(&content)
    }

    /// 解析 SSH config 内容
    pub fn parse(content: &str) -> Result<Self> {
        let mut hosts = Vec::new();
        let mut current: Option<HostConfig> = None;

        for line in content.lines() {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }

            let parts: Vec<&str> = line.splitn(2, char::is_whitespace).collect();
            if parts.len() < 2 {
                continue;
            }
            let key = parts[0].to_lowercase();
            let value = parts[1].trim();

            if key == "host" {
                if let Some(host) = current.take() {
                    hosts.push(host);
                }
                // 跳过通配符
                if !value.contains('*') && !value.contains('?') {
                    current = Some(HostConfig {
                        name: value.to_string(),
                        host: value.to_string(),
                        port: 22,
                        user: whoami::username(),
                        auth_method: "publickey".to_string(),
                        password: None,
                        identity_file: None,
                        identity_passphrase: None,
                        timeout: 30,
                        proxy_jump: None,
                        group: None,
                        tags: vec![],
                    });
                } else {
                    current = None;
                }
            } else if let Some(host) = current.as_mut() {
                match key.as_str() {
                    "hostname" => host.host = value.to_string(),
                    "port" => host.port = value.parse().unwrap_or(22),
                    "user" => host.user = value.to_string(),
                    "identityfile" => host.identity_file = Some(value.to_string()),
                    "preferredauthentications" => {
                        if value.contains("password") {
                            host.auth_method = "password".to_string();
                        }
                    }
                    "proxyjump" => host.proxy_jump = Some(value.to_string()),
                    _ => {}
                }
            }
        }

        if let Some(host) = current.take() {
            hosts.push(host);
        }

        Ok(Self { hosts })
    }
}
