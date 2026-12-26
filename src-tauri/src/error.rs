//! 统一错误处理

use serde::Serialize;

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("SSH error: {0}")]
    Ssh(String),

    #[error("SSH auth failed: {0}")]
    SshAuth(String),

    #[error("Config error: {0}")]
    Config(String),

    #[error("Session not found: {0}")]
    SessionNotFound(String),

    #[error("Crypto error: {0}")]
    Crypto(String),

    #[error("IO error: {0}")]
    Io(#[from] std::io::Error),

    #[error("Tauri error: {0}")]
    Tauri(#[from] tauri::Error),

    #[error("Russh error: {0}")]
    Russh(#[from] russh::Error),

    #[error("Serialization error: {0}")]
    Serde(#[from] serde_json::Error),

    #[error("Database error: {0}")]
    Database(String),

    #[error("Docker error: {0}")]
    Docker(String),

    #[error("Monitor error: {0}")]
    Monitor(String),

    #[error("MCP error: {0}")]
    Mcp(String),

    #[error("MCP policy blocked: {0}")]
    McpPolicy(crate::mcp::policy::PolicyError),

    #[error("Other: {0}")]
    Other(String),
}

impl Serialize for Error {
    fn serialize<S>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        // 结构化策略错误输出扁平对象：兼容现有 extractErrorMessage(err.message)，
        // 同时向前端提供 code / hint / hardBlock。
        if let Error::McpPolicy(p) = self {
            #[derive(Serialize)]
            #[serde(rename_all = "camelCase")]
            struct McpPolicyRepr<'a> {
                #[serde(rename = "type")]
                kind: &'static str,
                code: crate::mcp::policy::McpPolicyErrorCode,
                message: &'a str,
                hint: Option<&'a str>,
                hard_block: bool,
            }
            return McpPolicyRepr {
                kind: "McpPolicy",
                code: p.code,
                message: &p.message,
                hint: p.hint.as_deref(),
                hard_block: p.hard_block,
            }
            .serialize(serializer);
        }

        #[derive(Serialize)]
        #[serde(tag = "type", content = "message")]
        enum ErrorRepr<'a> {
            Ssh(&'a str),
            SshAuth(&'a str),
            Config(&'a str),
            SessionNotFound(&'a str),
            Crypto(&'a str),
            Io(&'a str),
            Tauri(&'a str),
            Russh(String),
            Serde(String),
            Database(&'a str),
            Docker(&'a str),
            Monitor(&'a str),
            Mcp(&'a str),
            Other(&'a str),
        }

        let repr = match self {
            Error::Ssh(m) => ErrorRepr::Ssh(m),
            Error::SshAuth(m) => ErrorRepr::SshAuth(m),
            Error::Config(m) => ErrorRepr::Config(m),
            Error::SessionNotFound(m) => ErrorRepr::SessionNotFound(m),
            Error::Crypto(m) => ErrorRepr::Crypto(m),
            Error::Io(e) => ErrorRepr::Io(&e.to_string()),
            Error::Tauri(e) => ErrorRepr::Tauri(&e.to_string()),
            Error::Russh(e) => ErrorRepr::Russh(e.to_string()),
            Error::Serde(e) => ErrorRepr::Serde(e.to_string()),
            Error::Database(m) => ErrorRepr::Database(m),
            Error::Docker(m) => ErrorRepr::Docker(m),
            Error::Monitor(m) => ErrorRepr::Monitor(m),
            Error::Mcp(m) => ErrorRepr::Mcp(m),
            Error::McpPolicy(_) => unreachable!("McpPolicy is serialized above"),
            Error::Other(m) => ErrorRepr::Other(m),
        };
        repr.serialize(serializer)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp::policy::{McpPolicyErrorCode, PolicyError};

    #[test]
    fn mcp_policy_serializes_flat_and_legacy_errors_unchanged() {
        let err = Error::McpPolicy(PolicyError {
            code: McpPolicyErrorCode::RmForbidden,
            message: "命令包含被禁止的删除操作".into(),
            hint: Some("请改用 SFTP 删除".into()),
            hard_block: true,
        });
        let value = serde_json::to_value(&err).unwrap();
        assert_eq!(value["type"], "McpPolicy");
        assert_eq!(value["code"], "rm_forbidden");
        assert_eq!(value["message"], "命令包含被禁止的删除操作");
        assert_eq!(value["hint"], "请改用 SFTP 删除");
        assert_eq!(value["hardBlock"], true);

        let legacy = serde_json::to_value(Error::Mcp("unknown tool".into())).unwrap();
        assert_eq!(legacy, serde_json::json!({"type": "Mcp", "message": "unknown tool"}));
    }
}
