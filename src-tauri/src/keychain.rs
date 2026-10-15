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
    struct IsolatedCredential {
        service: String,
        account: String,
    }
    impl IsolatedCredential {
        fn entry(&self) -> keyring::Entry {
            keyring::Entry::new(&self.service, &self.account).expect("create isolated keychain entry")
        }
    }
    impl Drop for IsolatedCredential {
        fn drop(&mut self) {
            match self.entry().delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => {},
                Err(error) => {
                    if std::thread::panicking() {
                        eprintln!("isolated credential cleanup failed: {error}");
                    } else {
                        panic!("isolated credential cleanup failed: {error}");
                    }
                }
            }
        }
    }
    #[test]
    #[ignore = "requires native system keychain availability; uses an isolated UUID service and account"]
    fn keychain_roundtrip() {
        let id = uuid::Uuid::new_v4();
        let credential = IsolatedCredential {
            service: format!("ssh-echo-test-{id}"),
            account: format!("test-account-{id}"),
        };
        assert!(matches!(credential.entry().get_password(), Err(keyring::Error::NoEntry)));
        let password = format!("test-secret-{id}");
        credential.entry().set_password(&password).expect("write isolated native credential");
        // Reopen the entry to prove native persistence, rather than per-entry mock storage.
        assert_eq!(credential.entry().get_password().expect("read isolated native credential"), password);
        credential.entry().delete_credential().expect("delete isolated native credential");
        assert!(matches!(credential.entry().get_password(), Err(keyring::Error::NoEntry)));
    }
}
