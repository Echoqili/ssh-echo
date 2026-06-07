//! SFTP 文件传输模块 - 基于 russh-sftp 2.x

use std::sync::Arc;
use tokio::sync::{Mutex, RwLock};
use std::collections::HashMap;
use tauri::{AppHandle, Emitter, State};
use russh_sftp::client::SftpSession;
use serde::{Deserialize, Serialize};
use crate::{Error, Result};
use crate::ssh::SshState;

pub fn register_commands(_app: &AppHandle) -> Result<()> {
    log::info!("📁 SFTP module commands registered");
    Ok(())
}

/// SFTP 会话管理
#[derive(Clone, Default)]
pub struct SftpSessionManager {
    // 暂时不存储会话，每次操作都重新创建 SFTP 通道
}

/// 文件条目
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub size: u64,
    pub is_dir: bool,
    pub modified: i64,
    pub permissions: String,
}

/// 传输进度
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransferProgress {
    pub id: String,
    pub total: u64,
    pub transferred: u64,
    pub speed: u64,
    pub status: TransferStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum TransferStatus {
    Pending,
    Running,
    Paused,
    Completed,
    Failed,
    Cancelled,
}

// ============ Helper Functions ============

/// 创建 SFTP 会话（辅助函数）
async fn create_sftp_session(
    ssh_state: &State<'_, SshState>,
    session_id: &str,
) -> Result<SftpSession> {
    let session = ssh_state.sessions.get(session_id).await
        .ok_or_else(|| Error::SessionNotFound(session_id.to_string()))?;

    let client = session.client();
    let mut client = client.lock().await;

    // 打开 SFTP 通道
    let channel = client.open_channel().await?;

    // 将 Channel 转换为 Stream（AsyncRead + AsyncWrite）
    let stream = channel.into_stream();

    // 创建 SFTP 会话
    let sftp = SftpSession::new(stream).await
        .map_err(|e| Error::Ssh(format!("SFTP error: {}", e)))?;

    Ok(sftp)
}

// ============ Tauri Commands ============

/// 列出目录内容
#[tauri::command]
pub async fn sftp_list_dir(
    ssh_state: State<'_, SshState>,
    session_id: String,
    path: String,
) -> Result<Vec<FileEntry>> {
    let sftp = create_sftp_session(&ssh_state, &session_id).await?;

    // 列出目录
    let entries = sftp.read_dir(&path).await
        .map_err(|e| Error::Ssh(format!("SFTP read_dir error: {}", e)))?;

    let files: Vec<FileEntry> = entries
        .into_iter()
        .map(|e| FileEntry {
            name: e.file_name().to_string(),
            path: e.path().to_string(),
            size: e.metadata().size.unwrap_or(0),
            is_dir: e.metadata().is_dir(),
            modified: e.metadata().mtime.unwrap_or(0) as i64,
            permissions: format!("{:o}", e.metadata().permissions.unwrap_or(0)),
        })
        .collect();

    Ok(files)
}

/// 读取文件内容
#[tauri::command]
pub async fn sftp_read_file(
    ssh_state: State<'_, SshState>,
    session_id: String,
    path: String,
) -> Result<Vec<u8>> {
    let sftp = create_sftp_session(&ssh_state, &session_id).await?;

    // 打开文件
    let mut file = sftp.open(&path).await
        .map_err(|e| Error::Ssh(format!("SFTP open error: {}", e)))?;

    // 读取全部内容
    use tokio::io::AsyncReadExt;
    let mut contents = Vec::new();
    file.read_to_end(&mut contents).await
        .map_err(|e| Error::Ssh(format!("SFTP read error: {}", e)))?;

    Ok(contents)
}

/// 写入文件内容
#[tauri::command]
pub async fn sftp_write_file(
    ssh_state: State<'_, SshState>,
    session_id: String,
    path: String,
    contents: Vec<u8>,
) -> Result<()> {
    let sftp = create_sftp_session(&ssh_state, &session_id).await?;

    // 创建文件
    let mut file = sftp.create(&path).await
        .map_err(|e| Error::Ssh(format!("SFTP create error: {}", e)))?;

    // 写入内容
    use tokio::io::AsyncWriteExt;
    file.write_all(&contents).await
        .map_err(|e| Error::Ssh(format!("SFTP write error: {}", e)))?;
    file.flush().await
        .map_err(|e| Error::Ssh(format!("SFTP flush error: {}", e)))?;

    Ok(())
}

/// 创建目录
#[tauri::command]
pub async fn sftp_create_dir(
    ssh_state: State<'_, SshState>,
    session_id: String,
    path: String,
) -> Result<()> {
    let sftp = create_sftp_session(&ssh_state, &session_id).await?;

    // 创建目录
    sftp.create_dir(&path).await
        .map_err(|e| Error::Ssh(format!("SFTP create_dir error: {}", e)))?;

    Ok(())
}

/// 删除文件
#[tauri::command]
pub async fn sftp_remove_file(
    ssh_state: State<'_, SshState>,
    session_id: String,
    path: String,
) -> Result<()> {
    let sftp = create_sftp_session(&ssh_state, &session_id).await?;

    // 删除文件
    sftp.remove_file(&path).await
        .map_err(|e| Error::Ssh(format!("SFTP remove_file error: {}", e)))?;

    Ok(())
}

/// 删除目录
#[tauri::command]
pub async fn sftp_remove_dir(
    ssh_state: State<'_, SshState>,
    session_id: String,
    path: String,
) -> Result<()> {
    let sftp = create_sftp_session(&ssh_state, &session_id).await?;

    // 删除目录
    sftp.remove_dir(&path).await
        .map_err(|e| Error::Ssh(format!("SFTP remove_dir error: {}", e)))?;

    Ok(())
}
