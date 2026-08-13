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

    #[error("Other: {0}")]
    Other(String),
}

impl Serialize for Error {
    fn serialize<S>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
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
            Error::Other(m) => ErrorRepr::Other(m),
        };
        repr.serialize(serializer)
    }
}
