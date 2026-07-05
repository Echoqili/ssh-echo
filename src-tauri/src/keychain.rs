//! 系统钥匙串封装
//!
//! 用于安全地存储/读取主密码，支持 Windows Credential Manager、macOS Keychain、Linux Secret Service。
//! 所有操作都带有平台降级：钥匙串不可用时返回错误而不是 panic。

use tauri::AppHandle;
use crate::{Error, Result};

const SERVICE_NAME: &str = "ssh-echo";
const ACCOUNT_NAME: &str = "master-password";

fn entry() -> Result<keyring::Entry> {
    keyring::Entry::new(SERVICE_NAME, ACCOUNT_NAME)
        .map_err(|e| Error::Crypto(format!("Keyring entry: {}", e)))
}

pub fn register_commands(_app: &AppHandle) -> Result<()> {
    log::info!("🔑 Keychain module commands registered");
    Ok(())
}

/// 将主密码保存到系统钥匙串
#[tauri::command]
pub fn keychain_set_master_password(password: String) -> Result<()> {
    entry()?.set_password(&password)
        .map_err(|e| Error::Crypto(format!("Set keychain password: {}", e)))?;
    log::info!("🔐 Master password saved to keychain");
    Ok(())
}

/// 从系统钥匙串读取主密码
#[tauri::command]
pub fn keychain_get_master_password() -> Result<Option<String>> {
    match entry()?.get_password() {
        Ok(password) => Ok(Some(password)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(keyring::Error::Ambiguous(_)) => Ok(None),
        Err(e) => Err(Error::Crypto(format!("Get keychain password: {}", e))),
    }
}

/// 检查系统钥匙串中是否存储了主密码
#[tauri::command]
pub fn keychain_has_master_password() -> Result<bool> {
    match entry()?.get_password() {
        Ok(_) => Ok(true),
        Err(keyring::Error::NoEntry) => Ok(false),
        Err(keyring::Error::Ambiguous(_)) => Ok(false),
        Err(e) => Err(Error::Crypto(format!("Check keychain password: {}", e))),
    }
}

/// 从系统钥匙串删除主密码
#[tauri::command]
pub fn keychain_delete_master_password() -> Result<()> {
    match entry()?.delete_credential() {
        Ok(_) => {
            log::info!("🗑️ Master password removed from keychain");
            Ok(())
        }
        Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(Error::Crypto(format!("Delete keychain password: {}", e))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires system keychain availability"]
    fn keychain_roundtrip() {
        // 注意：此测试依赖当前系统的钥匙串可用性；CI 中可能失败。
        let password = "test-master-password-123";
        keychain_set_master_password(password.into()).ok();
        let got = keychain_get_master_password().ok().flatten();
        assert_eq!(got.as_deref(), Some(password));
        keychain_delete_master_password().ok();
        let has = keychain_has_master_password().unwrap_or(false);
        assert!(!has);
    }
}
