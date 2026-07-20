//! SSH Config 文件解析（兼容 OpenSSH 格式）
//!
//! 支持的指令：Host, HostName, Port, User, IdentityFile, PreferredAuthentications 等

use serde::{Deserialize, Serialize};
use std::path::Path;
use crate::{Error, Result};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostConfig {
    pub name: String,
    pub host: String,
    #[serde(default = "default_port")]
    pub port: u16,
    pub user: String,
    #[serde(default = "default_auth_method", alias = "auth_method")]
    pub auth_method: String,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default, alias = "identity_file")]
    pub identity_file: Option<String>,
    #[serde(default, alias = "identity_passphrase")]
    pub identity_passphrase: Option<String>,
    #[serde(default = "default_timeout")]
    pub timeout: u64,
    #[serde(default, alias = "proxy_jump")]
    pub proxy_jump: Option<String>,
    #[serde(default)]
    pub group: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
}

impl std::fmt::Debug for HostConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("HostConfig")
            .field("name", &self.name)
            .field("host", &self.host)
            .field("port", &self.port)
            .field("user", &self.user)
            .field("auth_method", &self.auth_method)
            .field("password", &crate::security::redact(self.password.as_deref().unwrap_or("")))
            .field("identity_file", &self.identity_file)
            .field("identity_passphrase", &crate::security::redact(self.identity_passphrase.as_deref().unwrap_or("")))
            .field("timeout", &self.timeout)
            .field("proxy_jump", &self.proxy_jump)
            .field("group", &self.group)
            .field("tags", &self.tags)
            .finish()
    }
}

fn default_port() -> u16 { 22 }
fn default_auth_method() -> String { "password".into() }
fn default_timeout() -> u64 { 10 }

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
                        timeout: 10,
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn host_config_accepts_legacy_snake_case_input_and_serializes_camel_case() {
        let config: HostConfig = serde_json::from_value(json!({
            "name": "prod",
            "host": "example.com",
            "port": 22,
            "user": "root",
            "auth_method": "publickey",
            "identity_file": "~/.ssh/id_ed25519",
            "identity_passphrase": "secret",
            "proxy_jump": "jump"
        }))
        .unwrap();

        assert_eq!(config.auth_method, "publickey");
        assert_eq!(config.identity_file.as_deref(), Some("~/.ssh/id_ed25519"));

        let serialized = serde_json::to_value(config).unwrap();
        assert_eq!(serialized["authMethod"], "publickey");
        assert_eq!(serialized["identityFile"], "~/.ssh/id_ed25519");
        assert!(serialized.get("identity_file").is_none());
    }
}
