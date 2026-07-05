//! 敏感信息处理工具
//!
//! 提供统一的脱敏标记与 JSON 递归脱敏，减少日志/调试信息泄露风险。

use serde_json::Value;
use std::fmt;

/// 敏感字段名集合（大小写不敏感）
const SENSITIVE_KEYS: &[&str] = &[
    "password",
    "passphrase",
    "secret",
    "token",
    "api_key",
    "apikey",
    "private_key",
    "privatekey",
    "identity_file",
    "identity_passphrase",
    "master_password",
    "masterpassword",
];

/// 包装字符串，在 Debug 时显示 `[redacted]`
#[derive(Clone, PartialEq, Eq, Default)]
pub struct SecretString(pub String);

impl fmt::Debug for SecretString {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[redacted]")
    }
}

impl fmt::Display for SecretString {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[redacted]")
    }
}

impl From<String> for SecretString {
    fn from(s: String) -> Self {
        Self(s)
    }
}

impl From<&str> for SecretString {
    fn from(s: &str) -> Self {
        Self(s.to_string())
    }
}

/// 将任意字符串替换为统一脱敏标记
pub fn redact(_: &str) -> &'static str {
    "[redacted]"
}

/// 递归脱敏 JSON 对象中的敏感字段
pub fn redact_json(value: &mut Value) {
    match value {
        Value::Object(map) => {
            for (key, val) in map.iter_mut() {
                if is_sensitive_key(key) {
                    *val = Value::String("[redacted]".to_string());
                } else {
                    redact_json(val);
                }
            }
        }
        Value::Array(arr) => {
            for item in arr.iter_mut() {
                redact_json(item);
            }
        }
        Value::String(s) => {
            // 如果字符串值看起来像包含密码的 URL，也进行脱敏
            *s = redact_url_password(s);
        }
        _ => {}
    }
}

/// 从 URL 中移除密码片段，防止连接错误信息泄露凭据。
///
/// 支持常见格式：
/// - `mysql://user:password@host:port/db`
/// - `postgres://user:password@host:port/db`
/// - `mongodb://user:password@host:port/db`
/// - `redis://:password@host:port`
pub fn redact_url_password(url: &str) -> String {
    // 找到 "//" 之后、"@" 之前的 ":"，将其后的密码替换为 [redacted]
    if let Some(scheme_end) = url.find("://") {
        let prefix = &url[..scheme_end + 3];
        let rest = &url[scheme_end + 3..];
        if let Some(at_pos) = rest.find('@') {
            let credentials = &rest[..at_pos];
            let host_part = &rest[at_pos..];
            if let Some(colon_pos) = credentials.find(':') {
                let user = &credentials[..colon_pos];
                return format!("{}{}:[redacted]{}", prefix, user, host_part);
            }
        }
    }
    url.to_string()
}

fn is_sensitive_key(key: &str) -> bool {
    let lower = key.to_lowercase();
    SENSITIVE_KEYS.iter().any(|k| lower.contains(k))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn test_redact_json_password() {
        let mut value = json!({
            "host": "example.com",
            "password": "supersecret",
            "nested": { "apiKey": "abc123" }
        });
        redact_json(&mut value);
        assert_eq!(value["password"], "[redacted]");
        assert_eq!(value["nested"]["apiKey"], "[redacted]");
        assert_eq!(value["host"], "example.com");
    }

    #[test]
    fn test_secret_string_debug() {
        let s = SecretString::from("secret");
        assert_eq!(format!("{:?}", s), "[redacted]");
    }

    #[test]
    fn test_redact_url_password() {
        assert_eq!(
            redact_url_password("mysql://root:secret@127.0.0.1:3306/app"),
            "mysql://root:[redacted]@127.0.0.1:3306/app"
        );
        assert_eq!(
            redact_url_password("redis://:secret@127.0.0.1:6379"),
            "redis://:[redacted]@127.0.0.1:6379"
        );
        assert_eq!(
            redact_url_password("postgres://user@localhost/db"),
            "postgres://user@localhost/db"
        );
    }

    #[test]
    fn test_redact_json_url_in_error() {
        let mut value = json!({
            "error": "mysql://root:secret@127.0.0.1:3306/app connect failed"
        });
        redact_json(&mut value);
        assert_eq!(
            value["error"],
            "mysql://root:[redacted]@127.0.0.1:3306/app connect failed"
        );
    }
}
