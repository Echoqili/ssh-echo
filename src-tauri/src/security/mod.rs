//! 安全工具模块
//!
//! 提供敏感信息脱敏、审计辅助函数，防止密码/密钥/Token 意外进入日志或错误信息。

pub mod secret;

pub use secret::{redact, redact_json, redact_url_password, SecretString};
