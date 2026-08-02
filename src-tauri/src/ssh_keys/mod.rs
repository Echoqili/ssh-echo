//! SSH 密钥管理（引用模式）
//!
//! 设计：
//! - 仅记录已存在私钥文件的**元数据**（路径 + 指纹 + 公钥文本 + 类型），不复制/加密存储私钥本体
//! - 与 `ssh/client.rs::load_private_key` 完全兼容（连接时仍按路径加载）
//! - 元数据持久化到 `data_dir/ssh-echo/ssh_keys.json`（明文，不含私钥本体）
//! - passphrase 不落盘，使用时由调用方提供
//!
//! 参考：`ssh/known_hosts.rs` 的文件持久化 + 增删查架构

use std::collections::HashMap;
use std::path::PathBuf;

use russh::keys::{decode_secret_key, HashAlg, PrivateKey};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::{Error, Result};

pub fn register_commands(_app: &AppHandle) -> Result<()> {
    log::info!("🔑 SSH Keys module commands registered");
    Ok(())
}

/// 已管理的 SSH 密钥（元数据，不含私钥本体）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshKey {
    pub id: String,
    pub name: String,
    /// ed25519 / rsa-sha2-512 / ecdsa-sha2-nistp256 等
    pub key_type: String,
    /// SHA256:base64 格式指纹
    pub fingerprint: String,
    /// 私钥文件路径（原位引用，不复制）
    pub path: String,
    /// OpenSSH 格式公钥文本（"ssh-ed25519 AAAA... comment"）
    pub public_key: String,
    /// 私钥是否需要 passphrase（导入时检测）
    pub has_passphrase: bool,
    /// 密钥长度（RSA bits / Ed25519 固定 256；其他 None）
    pub bits: Option<u32>,
    /// 注释（公钥末尾 comment 字段，若有）
    pub comment: Option<String>,
    pub added_at: i64,
}

/// 解析私钥文件得到的瞬时信息（不持久化）
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshKeyInfo {
    pub key_type: String,
    pub fingerprint: String,
    pub public_key: String,
    pub has_passphrase: bool,
    pub bits: Option<u32>,
    pub comment: Option<String>,
}

/// 密钥库（持久化到 JSON 文件）
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct SshKeyFile {
    keys: Vec<SshKey>,
}

pub struct SshKeyStore {
    keys: HashMap<String, SshKey>, // key = id
    path: PathBuf,
}

impl SshKeyStore {
    pub fn empty() -> Self {
        Self {
            keys: HashMap::new(),
            path: PathBuf::new(),
        }
    }

    /// 加载默认存储（`data_dir/ssh-echo/ssh_keys.json`）
    pub fn load_default() -> Result<Self> {
        let data_dir = dirs::data_dir()
            .ok_or_else(|| Error::Config("Cannot find data directory".into()))?;
        let path = data_dir.join("ssh-echo").join("ssh_keys.json");
        Self::load(&path)
    }

    pub fn load(path: &std::path::Path) -> Result<Self> {
        let file: SshKeyFile = if path.exists() {
            let content = std::fs::read_to_string(path)
                .map_err(|e| Error::Config(format!("Read ssh_keys.json: {}", e)))?;
            if content.trim().is_empty() {
                SshKeyFile::default()
            } else {
                serde_json::from_str(&content)
                    .map_err(|e| Error::Config(format!("Parse ssh_keys.json: {}", e)))?
            }
        } else {
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            SshKeyFile::default()
        };

        let mut map = HashMap::new();
        for k in file.keys {
            map.insert(k.id.clone(), k);
        }
        Ok(Self {
            keys: map,
            path: path.to_path_buf(),
        })
    }

    pub fn save(&self) -> Result<()> {
        if self.path.as_os_str().is_empty() {
            return Ok(());
        }
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let file = SshKeyFile {
            keys: self.keys.values().cloned().collect(),
        };
        let content = serde_json::to_string_pretty(&file)
            .map_err(|e| Error::Config(format!("Serialize ssh_keys.json: {}", e)))?;
        std::fs::write(&self.path, content)
            .map_err(|e| Error::Config(format!("Write ssh_keys.json: {}", e)))?;
        Ok(())
    }

    pub fn list(&self) -> Vec<&SshKey> {
        let mut v: Vec<&SshKey> = self.keys.values().collect();
        v.sort_by(|a, b| b.added_at.cmp(&a.added_at));
        v
    }

    pub fn get(&self, id: &str) -> Option<&SshKey> {
        self.keys.get(id)
    }

    pub fn add(&mut self, key: SshKey) -> Result<()> {
        self.keys.insert(key.id.clone(), key);
        self.save()
    }

    pub fn remove(&mut self, id: &str) -> Result<bool> {
        let removed = self.keys.remove(id).is_some();
        if removed {
            self.save()?;
        }
        Ok(removed)
    }
}

/// 解析私钥文件，返回公钥信息（不持久化）
///
/// 复用 `ssh/client.rs::load_private_key` 的解析逻辑。
fn parse_private_key(path: &str, passphrase: Option<&str>) -> Result<(PrivateKey, bool)> {
    let key_data = std::fs::read_to_string(path)
        .map_err(|e| Error::Ssh(format!("Failed to read key {}: {}", path, e)))?;

    // 是否看起来像加密私钥（OpenSSH 格式头包含 ENCRYPTED）
    let looks_encrypted = key_data.contains("ENCRYPTED");

    let key = match passphrase {
        Some(pass) => decode_secret_key(&key_data, Some(pass))
            .map_err(|e| Error::Ssh(format!("Failed to decrypt key: {}", e)))?,
        None => PrivateKey::from_openssh(&key_data)
            .or_else(|_| decode_secret_key(&key_data, None))
            .map_err(|e| Error::Ssh(format!("Failed to parse key: {}", e)))?,
    };

    Ok((key, looks_encrypted))
}

/// 从 PrivateKey 提取元信息
fn extract_info(key: &PrivateKey, looks_encrypted: bool) -> SshKeyInfo {
    let public = key.public_key();
    let fingerprint = public.fingerprint(HashAlg::Sha256).to_string();
    let openssh = public
        .to_openssh()
        .unwrap_or_default();

    // openssh 格式: "ssh-ed25519 AAAA...comment" 或 "ssh-ed25519 AAAA..."
    let mut parts = openssh.split_whitespace();
    let key_type = parts.next().unwrap_or("unknown").to_string();
    let _key_data = parts.next().unwrap_or("");
    let comment = parts.next().map(|s| s.to_string());

    // 密钥长度估算
    let bits = estimate_bits(key, &key_type);

    SshKeyInfo {
        key_type,
        fingerprint,
        public_key: openssh,
        has_passphrase: looks_encrypted,
        bits,
        comment,
    }
}

/// 估算密钥长度（bits）
fn estimate_bits(key: &PrivateKey, key_type: &str) -> Option<u32> {
    // russh-keys 0.50 beta 没有统一的 bits() 接口，按 key_type 兜底
    if key_type.starts_with("ssh-ed25519") {
        Some(256)
    } else if key_type.starts_with("ecdsa") {
        // ecdsa-sha2-nistp256 / 384 / 521
        if key_type.contains("256") {
            Some(256)
        } else if key_type.contains("384") {
            Some(384)
        } else if key_type.contains("521") {
            Some(521)
        } else {
            None
        }
    } else if key_type.starts_with("ssh-rsa") {
        // RSA bits 无法稳定从 PublicKey 拿到（beta API 限制），返回 None
        // 真实长度可通过解析 PEM 头获取，但当前最小可用版本不追求
        let _ = key;
        None
    } else {
        None
    }
}

// ============= Tauri 命令 =============

/// 列出所有已管理的 SSH 密钥
#[tauri::command]
pub async fn ssh_key_list() -> Result<Vec<SshKey>> {
    let store = SshKeyStore::load_default().unwrap_or_else(|_| SshKeyStore::empty());
    Ok(store.list().into_iter().cloned().collect())
}

/// 导入（注册）一个已存在的私钥文件
///
/// 仅记录元数据，不复制私钥本体。passphrase 仅用于本次解析验证，不落盘。
#[tauri::command]
pub async fn ssh_key_import(
    name: String,
    path: String,
    passphrase: Option<String>,
) -> Result<SshKey> {
    // 路径展开 ~ 与校验存在性
    let expanded = expand_path(&path);
    if !std::path::Path::new(&expanded).exists() {
        return Err(Error::Ssh(format!("Key file not found: {}", path)));
    }

    let parse_path = expanded.clone();
    let (key, looks_encrypted) =
        tokio::task::spawn_blocking(move || parse_private_key(&parse_path, passphrase.as_deref()))
            .await
            .map_err(|e| Error::Ssh(format!("Parse task join error: {}", e)))??;

    let info = extract_info(&key, looks_encrypted);

    let ssh_key = SshKey {
        id: uuid::Uuid::new_v4().to_string(),
        name,
        key_type: info.key_type,
        fingerprint: info.fingerprint,
        path: expanded,
        public_key: info.public_key,
        has_passphrase: info.has_passphrase,
        bits: info.bits,
        comment: info.comment,
        added_at: chrono::Utc::now().timestamp(),
    };

    let mut store = SshKeyStore::load_default().unwrap_or_else(|_| SshKeyStore::empty());
    store.add(ssh_key.clone())?;
    Ok(ssh_key)
}

/// 测试私钥文件能否被解析（不持久化）
#[tauri::command]
pub async fn ssh_key_test(
    path: String,
    passphrase: Option<String>,
) -> Result<SshKeyInfo> {
    let expanded = expand_path(&path);
    if !std::path::Path::new(&expanded).exists() {
        return Err(Error::Ssh(format!("Key file not found: {}", path)));
    }

    let (key, looks_encrypted) =
        tokio::task::spawn_blocking(move || parse_private_key(&expanded, passphrase.as_deref()))
            .await
            .map_err(|e| Error::Ssh(format!("Parse task join error: {}", e)))??;

    Ok(extract_info(&key, looks_encrypted))
}

/// 删除已管理的密钥（仅移除元数据，不删除私钥文件）
#[tauri::command]
pub async fn ssh_key_delete(id: String) -> Result<bool> {
    let mut store = SshKeyStore::load_default().unwrap_or_else(|_| SshKeyStore::empty());
    store.remove(&id)
}

/// 展开 `~` 为 home 目录
fn expand_path(path: &str) -> String {
    if let Some(rest) = path.strip_prefix("~/") {
        if let Some(home) = dirs::home_dir() {
            return home.join(rest).to_string_lossy().into_owned();
        }
    }
    path.to_string()
}
