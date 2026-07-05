//! 全局错误事件发射
//!
//! 后端在异步任务或命令失败时通过 `ssh://error` 事件通知前端，
//! 前端统一以 toast 形式展示，避免静默失败。

use serde::Serialize;
use std::sync::OnceLock;
use tauri::{AppHandle, Emitter};

use crate::security;

static APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();

/// 错误事件载荷
#[derive(Clone, Serialize)]
pub struct ErrorEventPayload {
    pub id: String,
    pub message: String,
    pub details: Option<serde_json::Value>,
    pub timestamp: u64,
}

/// 在应用初始化时注册全局 AppHandle，供后台任务发射事件。
pub fn set_app_handle(handle: AppHandle) {
    let _ = APP_HANDLE.set(handle);
}

fn get_app_handle() -> Option<&'static AppHandle> {
    APP_HANDLE.get()
}

/// 生成简短错误 ID，便于用户反馈时定位。
fn generate_error_id() -> String {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let rand = rand::random::<u16>();
    format!("{:x}-{:04x}", now, rand)
}

/// 发射全局错误事件。
///
/// 如果 details 包含敏感字段，会自动脱敏。
pub fn emit_error(message: impl Into<String>, details: Option<serde_json::Value>) {
    let handle = match get_app_handle() {
        Some(h) => h,
        None => {
            log::warn!("Cannot emit error event: app handle not initialized");
            return;
        }
    };
    emit_error_to_app(handle, message, details);
}

/// 向指定 AppHandle 发射 `ssh://error` 事件。
pub fn emit_error_to_app(
    handle: &AppHandle,
    message: impl Into<String>,
    mut details: Option<serde_json::Value>,
) {
    if let Some(ref mut value) = details {
        security::redact_json(value);
    }

    let payload = ErrorEventPayload {
        id: generate_error_id(),
        message: message.into(),
        details,
        timestamp: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64,
    };

    if let Err(e) = handle.emit("ssh://error", &payload) {
        log::warn!("Failed to emit error event: {}", e);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_generate_error_id_format() {
        let id = generate_error_id();
        assert!(id.contains('-'));
    }

    #[test]
    fn test_redact_details() {
        let mut value = serde_json::json!({
            "user": "admin",
            "password": "secret123",
            "nested": { "token": "abc" }
        });
        security::redact_json(&mut value);
        assert_eq!(value["password"], "[redacted]");
        assert_eq!(value["nested"]["token"], "[redacted]");
        assert_eq!(value["user"], "admin");
    }
}
