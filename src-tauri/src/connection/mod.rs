//! SSH 连接配置持久化（加密存储）
//!
//! 所有连接配置以 AES-256-GCM 加密后保存到本地文件。
//! 加密密钥由用户主密码经 Argon2id 派生，盐值随文件保存。

use std::path::PathBuf;
use base64::Engine;
use aes_gcm::aead::{Aead, KeyInit, OsRng};
use aes_gcm::{Aes256Gcm, Nonce, Key};
use argon2::password_hash::SaltString;
use argon2::{Argon2, PasswordHasher};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use crate::{Error, Result};

pub fn register_commands(_app: &AppHandle) -> Result<()> {
    log::info!("🔌 Connection module commands registered");
    Ok(())
}

/// 前端传入的明文连接配置
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionConfig {
    pub id: String,
    pub name: String,
    pub host: String,
    pub port: u16,
    pub user: String,
    pub auth_method: String,
    pub password: Option<String>,
    pub identity_file: Option<String>,
    pub passphrase: Option<String>,
    pub tags: Vec<String>,
}

/// 存储到磁盘的加密容器
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EncryptedConnectionStore {
    pub salt: String,
    pub nonce: String,
    pub ciphertext: String,
    pub version: u32,
}

impl Default for EncryptedConnectionStore {
    fn default() -> Self {
        Self {
            salt: String::new(),
            nonce: String::new(),
            ciphertext: String::new(),
            version: 1,
        }
    }
}

/// 从密码派生 32 字节密钥（Argon2id）
fn derive_key(password: &str, salt: &SaltString) -> Result<[u8; 32]> {
    let argon2 = Argon2::default();
    let hash = argon2
        .hash_password(password.as_bytes(), salt)
        .map_err(|e| Error::Crypto(format!("Argon2 hash: {}", e)))?;
    let mut key = [0u8; 32];
    key.copy_from_slice(&hash.hash.unwrap().as_bytes()[..32]);
    Ok(key)
}

/// 加密配置列表
fn encrypt_configs(
    configs: &[ConnectionConfig],
    password: &str,
) -> Result<EncryptedConnectionStore> {
    let salt = SaltString::generate(&mut OsRng);
    let key = derive_key(password, &salt)?;

    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key));

    let mut nonce_bytes = [0u8; 12];
    OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);

    let plaintext = serde_json::to_vec(configs)
        .map_err(|e| Error::Config(format!("Serialize configs: {}", e)))?;

    let ciphertext = cipher
        .encrypt(nonce, plaintext.as_ref())
        .map_err(|e| Error::Crypto(format!("Encrypt: {}", e)))?;

    Ok(EncryptedConnectionStore {
        salt: salt.to_string(),
        nonce: base64::engine::general_purpose::STANDARD.encode(nonce_bytes),
        ciphertext: base64::engine::general_purpose::STANDARD.encode(ciphertext),
        version: 1,
    })
}

/// 解密配置列表
fn decrypt_configs(
    store: &EncryptedConnectionStore,
    password: &str,
) -> Result<Vec<ConnectionConfig>> {
    let salt = SaltString::from_b64(&store.salt)
        .map_err(|e| Error::Crypto(format!("Invalid salt: {}", e)))?;
    let key = derive_key(password, &salt)?;

    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key));

    let nonce_bytes = base64::engine::general_purpose::STANDARD
        .decode(&store.nonce)
        .map_err(|e| Error::Crypto(format!("Invalid nonce: {}", e)))?;
    let nonce = Nonce::from_slice(&nonce_bytes);

    let ciphertext = base64::engine::general_purpose::STANDARD
        .decode(&store.ciphertext)
        .map_err(|e| Error::Crypto(format!("Invalid ciphertext: {}", e)))?;

    let plaintext = cipher
        .decrypt(nonce, ciphertext.as_ref())
        .map_err(|e| Error::Crypto(format!("Decrypt failed (wrong password?): {}", e)))?;

    serde_json::from_slice(&plaintext)
        .map_err(|e| Error::Config(format!("Parse configs: {}", e)))
}

fn store_path() -> Result<PathBuf> {
    let dir = dirs::config_dir()
        .ok_or_else(|| Error::Config("No config dir".into()))?
        .join("sshlicco");
    std::fs::create_dir_all(&dir)?;
    Ok(dir.join("connections.enc"))
}

/// 保存加密连接配置
#[tauri::command]
pub fn connection_save(
    configs: Vec<ConnectionConfig>,
    master_password: String,
) -> Result<()> {
    let store = encrypt_configs(&configs, &master_password)?;
    let path = store_path()?;
    let content = serde_json::to_string_pretty(&store)
        .map_err(|e| Error::Config(format!("Serialize store: {}", e)))?;
    std::fs::write(path, content)?;
    Ok(())
}

/// 加载加密连接配置
#[tauri::command]
pub fn connection_load(
    master_password: String,
) -> Result<Vec<ConnectionConfig>> {
    let path = store_path()?;
    if !path.exists() {
        return Ok(Vec::new());
    }
    let content = std::fs::read_to_string(&path)
        .map_err(|e| Error::Config(format!("Read store: {}", e)))?;
    let store: EncryptedConnectionStore = serde_json::from_str(&content)
        .map_err(|e| Error::Config(format!("Parse store: {}", e)))?;
    decrypt_configs(&store, &master_password)
}

/// 检查是否已保存过连接配置
#[tauri::command]
pub fn connection_has_store() -> Result<bool> {
    Ok(store_path()?.exists())
}
