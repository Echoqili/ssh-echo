//! SSH 密钥管理

use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use crate::Result;

pub fn register_commands(_app: &AppHandle) -> Result<()> {
    log::info!("🔑 SSH Keys module commands registered");
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SshKey {
    pub id: String,
    pub name: String,
    pub fingerprint: String,
    pub key_type: String,  // rsa, ed25519, ecdsa
    pub path: String,
    pub public_key: String,
    pub added_at: i64,
}
