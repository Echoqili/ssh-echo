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
#[derive(Clone, Serialize, Deserialize)]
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

impl std::fmt::Debug for ConnectionConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ConnectionConfig")
            .field("id", &self.id)
            .field("name", &self.name)
            .field("host", &self.host)
            .field("port", &self.port)
            .field("user", &self.user)
            .field("auth_method", &self.auth_method)
            .field("password", &crate::security::redact(self.password.as_deref().unwrap_or("")))
            .field("identity_file", &self.identity_file)
            .field("passphrase", &crate::security::redact(self.passphrase.as_deref().unwrap_or("")))
            .field("tags", &self.tags)
            .finish()
    }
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

/// 导出加密连接配置到指定路径
#[tauri::command]
pub fn connection_export(
    configs: Vec<ConnectionConfig>,
    master_password: String,
    target_path: String,
) -> Result<()> {
    let store = encrypt_configs(&configs, &master_password)?;
    let content = serde_json::to_string_pretty(&store)
        .map_err(|e| Error::Config(format!("Serialize store: {}", e)))?;
    std::fs::write(&target_path, content)
        .map_err(|e| Error::Config(format!("Write export file {}: {}", target_path, e)))?;
    log::info!("📤 Exported encrypted connection store to {}", target_path);
    Ok(())
}

/// 从指定路径导入加密连接配置
#[tauri::command]
pub fn connection_import(
    master_password: String,
    source_path: String,
) -> Result<Vec<ConnectionConfig>> {
    let content = std::fs::read_to_string(&source_path)
        .map_err(|e| Error::Config(format!("Read import file {}: {}", source_path, e)))?;
    let store: EncryptedConnectionStore = serde_json::from_str(&content)
        .map_err(|e| Error::Config(format!("Parse import file {}: {}", source_path, e)))?;
    log::info!("📥 Imported encrypted connection store from {}", source_path);
    decrypt_configs(&store, &master_password)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_config() -> ConnectionConfig {
        ConnectionConfig {
            id: "c1".into(),
            name: "prod".into(),
            host: "192.168.1.1".into(),
            port: 22,
            user: "root".into(),
            auth_method: "password".into(),
            password: Some("secret".into()),
            identity_file: Some("~/.ssh/id_ed25519".into()),
            passphrase: Some("pass".into()),
            tags: vec!["prod".into()],
        }
    }

    #[test]
    fn export_import_roundtrip_preserves_data() {
        let password = "master-password";
        let configs = vec![sample_config()];
        let dir = std::env::temp_dir();
        let path = dir.join(format!("ssh-echo-export-test-{}.json", uuid::Uuid::new_v4()));

        connection_export(configs.clone(), password.into(), path.to_string_lossy().to_string())
            .unwrap();

        let loaded = connection_import(password.into(), path.to_string_lossy().to_string())
            .unwrap();

        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].id, configs[0].id);
        assert_eq!(loaded[0].name, configs[0].name);
        assert_eq!(loaded[0].host, configs[0].host);
        assert_eq!(loaded[0].password, configs[0].password);
        assert_eq!(loaded[0].passphrase, configs[0].passphrase);

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn import_with_wrong_password_fails() {
        let password = "correct-horse";
        let configs = vec![sample_config()];
        let dir = std::env::temp_dir();
        let path = dir.join(format!("ssh-echo-export-wrong-{}.json", uuid::Uuid::new_v4()));

        connection_export(configs, password.into(), path.to_string_lossy().to_string()).unwrap();

        let result = connection_import("wrong-password".into(), path.to_string_lossy().to_string());
        assert!(result.is_err());

        let _ = std::fs::remove_file(&path);
    }
}
