//! 主机密钥验证（TOFU + 持久化）
//!
//! 设计参考：Oryxis / BaseMaster / OpenSSH known_hosts
//!
//! TOFU 流程（Trust On First Use）：
//! 1. 首次连接：记录服务器公钥 → 写入 known_hosts
//! 2. 再次连接：从 known_hosts 读取公钥 → 严格对比
//! 3. 不匹配：拒绝连接 + 提示用户
//!
//! 文件格式（兼容 OpenSSH）：
//! ```text
//! <host> <key-type> <base64-key>
//! ```
//!
//! 示例：
//! ```text
//! 192.168.58.130 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5...
//! |1|hmac-sha1-b64|salt-b64 base64-of-hashed-host
//! ```

use std::collections::HashMap;
use std::path::PathBuf;
use russh::keys::{PublicKey, HashAlg};
use crate::{Error, Result};

/// 已知主机记录
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownHost {
    pub host: String,
    pub port: u16,
    pub key_type: String,
    pub public_key: String, // base64
    pub fingerprint_sha256: String,
    pub added_at: u64,
}

#[derive(Debug, Clone, Default)]
pub enum HostKeyPolicy {
    /// 自动接受并保存（TOFU）
    #[default]
    AcceptNew,
    /// 严格模式：未见过的主机拒绝
    Strict,
    /// 关闭验证（不安全）
    NoVerify,
}

/// 已知主机存储
pub struct KnownHosts {
    hosts: HashMap<String, KnownHost>, // key = "host:port"
    path: PathBuf,
}

impl KnownHosts {
    /// 内存中的空实例（用于测试 / 兜底）
    pub fn empty() -> Self {
        Self {
            hosts: HashMap::new(),
            path: PathBuf::new(),
        }
    }

    /// 加载默认的 known_hosts 文件
    pub fn load_default() -> Result<Self> {
        let data_dir = dirs::data_dir()
            .ok_or_else(|| Error::Config("Cannot find data directory".into()))?;
        let path = data_dir.join("ssh-echo").join("known_hosts");
        Self::load(&path)
    }

    /// 从指定文件加载
    pub fn load(path: &std::path::Path) -> Result<Self> {
        let hosts = if path.exists() {
            let content = std::fs::read_to_string(path)
                .map_err(|e| Error::Config(format!("Read known_hosts: {}", e)))?;
            Self::parse(&content)?
        } else {
            // 确保目录存在
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            Vec::new()
        };

        let mut map = HashMap::new();
        for h in hosts {
            map.insert(Self::key(&h.host, h.port), h);
        }

        Ok(Self {
            hosts: map,
            path: path.to_path_buf(),
        })
    }

    /// 解析 OpenSSH 格式 known_hosts
    fn parse(content: &str) -> Result<Vec<KnownHost>> {
        let mut hosts = Vec::new();
        for line in content.lines() {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            // 简化版：只解析明文（不支持 hashed hostname）
            let parts: Vec<&str> = line.splitn(3, char::is_whitespace).collect();
            if parts.len() < 3 {
                continue;
            }
            let host_port = parts[0];
            let key_type = parts[1];
            let public_key = parts[2];
            let fingerprint_sha256 = fingerprint_from_parts(key_type, public_key);

            let (host, port) = if host_port.starts_with('[') {
                // IPv6: [::1]:22
                let end = host_port.find(']').unwrap_or(0);
                let h = &host_port[1..end];
                let p = host_port[end + 1..].trim_start_matches(':').parse().unwrap_or(22);
                (h.to_string(), p)
            } else if let Some(idx) = host_port.rfind(':') {
                // host:port
                let h = &host_port[..idx];
                let p = host_port[idx + 1..].parse().unwrap_or(22);
                (h.to_string(), p)
            } else {
                (host_port.to_string(), 22)
            };

            hosts.push(KnownHost {
                host,
                port,
                key_type: key_type.to_string(),
                public_key: public_key.to_string(),
                fingerprint_sha256,
                added_at: 0,
            });
        }
        Ok(hosts)
    }

    /// 序列化为 OpenSSH 格式
    fn serialize(&self) -> String {
        self.hosts
            .values()
            .map(|h| {
                let host_port = if h.host.contains(':') {
                    format!("[{}]:{}", h.host, h.port)
                } else {
                    format!("{}:{}", h.host, h.port)
                };
                format!("{} {} {}", host_port, h.key_type, h.public_key)
            })
            .collect::<Vec<_>>()
            .join("\n")
    }

    /// 查找主机密钥
    pub fn lookup(&self, host: &str, port: u16) -> Option<&KnownHost> {
        self.hosts.get(&Self::key(host, port))
    }

    /// 添加新主机密钥
    pub fn add(&mut self, host: &str, port: u16, key: &PublicKey) -> Result<String> {
        let fp = key.fingerprint(HashAlg::Sha256);
        let encoded = key
            .to_openssh()
            .map_err(|e| Error::Config(format!("Encode host key: {}", e)))?;
        let mut parts = encoded.split_whitespace();
        let key_type = parts
            .next()
            .ok_or_else(|| Error::Config("Encoded host key missing key type".into()))?
            .to_string();
        let public_key = parts
            .next()
            .ok_or_else(|| Error::Config("Encoded host key missing key data".into()))?
            .to_string();

        let record = KnownHost {
            host: host.to_string(),
            port,
            key_type,
            public_key,
            fingerprint_sha256: fp.to_string(),
            added_at: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0),
        };

        self.hosts
            .insert(Self::key(host, port), record.clone());
        self.save()?;
        Ok(fp.to_string())
    }

    /// 移除主机
    pub fn remove(&mut self, host: &str, port: u16) -> Result<()> {
        self.hosts.remove(&Self::key(host, port));
        self.save()
    }

    /// 列出所有已知主机
    pub fn list(&self) -> Vec<&KnownHost> {
        self.hosts.values().collect()
    }

    fn key(host: &str, port: u16) -> String {
        if host.contains(':') {
            format!("[{}]:{}", host, port)
        } else {
            format!("{}:{}", host, port)
        }
    }

    fn save(&self) -> Result<()> {
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let content = self.serialize();
        std::fs::write(&self.path, content)
            .map_err(|e| Error::Config(format!("Write known_hosts: {}", e)))?;
        Ok(())
    }
}

fn fingerprint_from_parts(key_type: &str, public_key: &str) -> String {
    let encoded = format!("{} {}", key_type, public_key);
    PublicKey::from_openssh(&encoded)
        .map(|key| key.fingerprint(HashAlg::Sha256).to_string())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_simple() {
        let content = "192.168.58.130 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAbcDef123\n";
        let hosts = KnownHosts::parse(content).unwrap();
        assert_eq!(hosts.len(), 1);
        assert_eq!(hosts[0].host, "192.168.58.130");
        assert_eq!(hosts[0].port, 22);
        assert_eq!(hosts[0].key_type, "ssh-ed25519");
    }

    #[test]
    fn test_parse_with_port() {
        let content = "192.168.58.130:2222 ssh-rsa AAAAB3NzaC1yc2EAAAADAQAB\n";
        let hosts = KnownHosts::parse(content).unwrap();
        assert_eq!(hosts[0].port, 2222);
    }

    #[test]
    fn test_parse_ipv6() {
        let content = "[::1]:22 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5\n";
        let hosts = KnownHosts::parse(content).unwrap();
        assert_eq!(hosts[0].host, "::1");
        assert_eq!(hosts[0].port, 22);
    }

    #[test]
    fn test_parse_valid_key_rebuilds_fingerprint() {
        let content = "example.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAILM+rvN+ot98qgEN796jTiQfZfG1KaT0PtFDJ/XFSqti\n";
        let hosts = KnownHosts::parse(content).unwrap();
        assert_eq!(
            hosts[0].fingerprint_sha256,
            "SHA256:UCUiLr7Pjs9wFFJMDByLgc3NrtdU344OgUM45wZPcIQ"
        );
    }
}
