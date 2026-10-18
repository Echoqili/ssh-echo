//! SFTP 文件传输模块 - 基于 russh-sftp 2.x

use tauri::{AppHandle, State};
use russh_sftp::client::SftpSession;
use russh_sftp::protocol::OpenFlags;
use serde::{Deserialize, Serialize};
use crate::{Error, Result};
use crate::ssh::{
    audit::{AuditCategory, AuditRecord, AuditStatus},
    record_audit,
    SshState,
};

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
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub size: u64,
    pub is_dir: bool,
    pub modified: i64,
    pub permissions: String,
}

fn permission_attributes(permissions: u32) -> russh_sftp::protocol::FileAttributes {
    // FileAttributes::default() includes size=0 and uid/gid=0.
    // SETSTAT must contain only the attribute the user chose to change.
    russh_sftp::protocol::FileAttributes {
        size: None,
        uid: None,
        user: None,
        gid: None,
        group: None,
        permissions: Some(permissions),
        atime: None,
        mtime: None,
    }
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

const MAX_SFTP_WRITES: usize = 8;

// File::write_all queues writes. On failure, drain their responses and await
// CLOSE before dropping the subsystem, or late replies can kill the SSH stream.
async fn write_and_finish<W: tokio::io::AsyncWrite + Unpin>(file: &mut W, data: &[u8]) -> std::io::Result<()> {
    use tokio::io::AsyncWriteExt;
    let mut outcome = file.write_all(data).await;
    // Each failed flush consumes at least one pending write acknowledgement;
    // the bound matches the explicit session configuration below.
    for _ in 0..=MAX_SFTP_WRITES {
        let flushed = file.flush().await;
        let finished = flushed.is_ok();
        if outcome.is_ok() { outcome = flushed; }
        if finished { break; }
    }
    let closed = file.shutdown().await;
    outcome.and(closed)
}

async fn audit_sftp(
    ssh_state: &SshState,
    session_id: &str,
    action: &str,
    status: AuditStatus,
    summary: impl Into<String>,
    details: serde_json::Value,
) {
    let mut record = AuditRecord::new(AuditCategory::File, action, status, summary)
        .session(session_id.to_string())
        .details(details);

    if let Some(info) = ssh_state.sessions.info(session_id) {
        record = record.host(info.host).username(info.username);
    }

    record_audit(&ssh_state.audit, record).await;
}

/// 创建 SFTP 会话（辅助函数）
async fn create_sftp_session(
    ssh_state: &State<'_, SshState>,
    session_id: &str,
) -> Result<SftpSession> {
    let session = ssh_state.sessions.get(session_id).await
        .ok_or_else(|| Error::SessionNotFound(session_id.to_string()))?;

    let client = session.client();
    let client = client.lock().await;

    // 打开 SFTP 通道
    let channel = client.open_channel().await?;
    drop(client);

    initialize_sftp_channel(channel).await
}

async fn initialize_sftp_channel(channel: russh::Channel<russh::client::Msg>) -> Result<SftpSession> {
    // A session channel must enter the SFTP subsystem before binary SFTP INIT.
    channel.request_subsystem(true, "sftp").await
        .map_err(|e| Error::Ssh(format!("SFTP subsystem request error: {}", e)))?;
    // 将 Channel 转换为 Stream（AsyncRead + AsyncWrite）
    let stream = channel.into_stream();

    // 创建 SFTP 会话
    let sftp = SftpSession::new_with_config(stream, russh_sftp::client::Config {
        max_concurrent_writes: MAX_SFTP_WRITES,
        ..Default::default()
    }).await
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
    let result: Result<Vec<FileEntry>> = async {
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
    .await;

    let (status, details) = match &result {
        Ok(files) => (
            AuditStatus::Success,
            serde_json::json!({ "path": path, "entries": files.len() }),
        ),
        Err(e) => (
            AuditStatus::Failure,
            serde_json::json!({ "path": path, "error": e.to_string() }),
        ),
    };
    audit_sftp(&ssh_state, &session_id, "list_dir", status, format!("List SFTP directory {}", path), details).await;

    result
}

/// 读取文件内容
#[tauri::command]
pub async fn sftp_read_file(
    ssh_state: State<'_, SshState>,
    session_id: String,
    path: String,
) -> Result<Vec<u8>> {
    let result: Result<Vec<u8>> = async {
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
    .await;

    let (status, details) = match &result {
        Ok(contents) => (
            AuditStatus::Success,
            serde_json::json!({ "path": path, "bytes": contents.len() }),
        ),
        Err(e) => (
            AuditStatus::Failure,
            serde_json::json!({ "path": path, "error": e.to_string() }),
        ),
    };
    audit_sftp(&ssh_state, &session_id, "read_file", status, format!("Read SFTP file {}", path), details).await;

    result
}

/// 写入文件内容
#[tauri::command]
pub async fn sftp_write_file(
    ssh_state: State<'_, SshState>,
    session_id: String,
    path: String,
    contents: Vec<u8>,
) -> Result<()> {
    let bytes = contents.len();
    let result: Result<()> = async {
        let sftp = create_sftp_session(&ssh_state, &session_id).await?;

        // 创建文件
        let mut file = sftp.create(&path).await
            .map_err(|e| Error::Ssh(format!("SFTP create error: {}", e)))?;

        // 写入内容
        write_and_finish(&mut file, &contents).await
            .map_err(|e| Error::Ssh(format!("SFTP write error: {}", e)))?;

        Ok(())
    }
    .await;

    let (status, details) = match &result {
        Ok(()) => (
            AuditStatus::Success,
            serde_json::json!({ "path": path, "bytes": bytes }),
        ),
        Err(e) => (
            AuditStatus::Failure,
            serde_json::json!({ "path": path, "bytes": bytes, "error": e.to_string() }),
        ),
    };
    audit_sftp(&ssh_state, &session_id, "write_file", status, format!("Write SFTP file {}", path), details).await;

    result
}

/// 创建目录
#[tauri::command]
pub async fn sftp_create_dir(
    ssh_state: State<'_, SshState>,
    session_id: String,
    path: String,
) -> Result<()> {
    let result: Result<()> = async {
        let sftp = create_sftp_session(&ssh_state, &session_id).await?;

        // 创建目录
        sftp.create_dir(&path).await
            .map_err(|e| Error::Ssh(format!("SFTP create_dir error: {}", e)))?;

        Ok(())
    }
    .await;

    let (status, details) = match &result {
        Ok(()) => (AuditStatus::Success, serde_json::json!({ "path": path })),
        Err(e) => (
            AuditStatus::Failure,
            serde_json::json!({ "path": path, "error": e.to_string() }),
        ),
    };
    audit_sftp(&ssh_state, &session_id, "create_dir", status, format!("Create SFTP directory {}", path), details).await;

    result
}

/// 删除文件
#[tauri::command]
pub async fn sftp_remove_file(
    ssh_state: State<'_, SshState>,
    session_id: String,
    path: String,
) -> Result<()> {
    let result: Result<()> = async {
        let sftp = create_sftp_session(&ssh_state, &session_id).await?;

        // 删除文件
        sftp.remove_file(&path).await
            .map_err(|e| Error::Ssh(format!("SFTP remove_file error: {}", e)))?;

        Ok(())
    }
    .await;

    let (status, details) = match &result {
        Ok(()) => (AuditStatus::Success, serde_json::json!({ "path": path })),
        Err(e) => (
            AuditStatus::Failure,
            serde_json::json!({ "path": path, "error": e.to_string() }),
        ),
    };
    audit_sftp(&ssh_state, &session_id, "remove_file", status, format!("Remove SFTP file {}", path), details).await;

    result
}

/// 删除目录
#[tauri::command]
pub async fn sftp_remove_dir(
    ssh_state: State<'_, SshState>,
    session_id: String,
    path: String,
) -> Result<()> {
    let result: Result<()> = async {
        let sftp = create_sftp_session(&ssh_state, &session_id).await?;

        // 删除目录
        sftp.remove_dir(&path).await
            .map_err(|e| Error::Ssh(format!("SFTP remove_dir error: {}", e)))?;

        Ok(())
    }
    .await;

    let (status, details) = match &result {
        Ok(()) => (AuditStatus::Success, serde_json::json!({ "path": path })),
        Err(e) => (
            AuditStatus::Failure,
            serde_json::json!({ "path": path, "error": e.to_string() }),
        ),
    };
    audit_sftp(&ssh_state, &session_id, "remove_dir", status, format!("Remove SFTP directory {}", path), details).await;

    result
}

/// 重命名文件或目录
#[tauri::command]
pub async fn sftp_rename(
    ssh_state: State<'_, SshState>,
    session_id: String,
    old_path: String,
    new_path: String,
) -> Result<()> {
    let result: Result<()> = async {
        let sftp = create_sftp_session(&ssh_state, &session_id).await?;

        sftp.rename(&old_path, &new_path).await
            .map_err(|e| Error::Ssh(format!("SFTP rename error: {}", e)))?;

        Ok(())
    }
    .await;

    let (status, details) = match &result {
        Ok(()) => (
            AuditStatus::Success,
            serde_json::json!({ "old_path": old_path, "new_path": new_path }),
        ),
        Err(e) => (
            AuditStatus::Failure,
            serde_json::json!({ "old_path": old_path, "new_path": new_path, "error": e.to_string() }),
        ),
    };
    audit_sftp(
        &ssh_state,
        &session_id,
        "rename",
        status,
        format!("Rename SFTP {} -> {}", old_path, new_path),
        details,
    ).await;

    result
}

/// 修改文件或目录权限
#[tauri::command]
pub async fn sftp_set_permissions(
    ssh_state: State<'_, SshState>,
    session_id: String,
    path: String,
    permissions: u32,
) -> Result<()> {
    let result: Result<()> = async {
        let sftp = create_sftp_session(&ssh_state, &session_id).await?;

        let metadata = permission_attributes(permissions);

        sftp.set_metadata(&path, metadata).await
            .map_err(|e| Error::Ssh(format!("SFTP set_permissions error: {}", e)))?;

        Ok(())
    }
    .await;

    let (status, details) = match &result {
        Ok(()) => (
            AuditStatus::Success,
            serde_json::json!({ "path": path, "permissions": permissions }),
        ),
        Err(e) => (
            AuditStatus::Failure,
            serde_json::json!({ "path": path, "permissions": permissions, "error": e.to_string() }),
        ),
    };
    audit_sftp(
        &ssh_state,
        &session_id,
        "set_permissions",
        status,
        format!("Set SFTP permissions {} on {}", permissions, path),
        details,
    ).await;

    result
}

// ============ P2-2：分块上传下载支持 ============

/// 文件元信息（用于断点续传检测已上传/已下载字节数）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileStat {
    pub size: u64,
    pub modified: i64,
    pub is_dir: bool,
    pub permissions: String,
}

/// 查询文件元信息（size/mtime/is_dir）。
/// 对于不存在的文件返回 Ok(None)，用于上传前判断"是否已部分存在"以支持断点续传。
#[tauri::command]
pub async fn sftp_stat(
    ssh_state: State<'_, SshState>,
    session_id: String,
    path: String,
) -> Result<Option<FileStat>> {
    let result: Result<Option<FileStat>> = async {
        let sftp = create_sftp_session(&ssh_state, &session_id).await?;
        match sftp.metadata(&path).await {
            Ok(meta) => Ok(Some(FileStat {
                size: meta.size.unwrap_or(0),
                modified: meta.mtime.unwrap_or(0) as i64,
                is_dir: meta.is_dir(),
                permissions: format!("{:o}", meta.permissions.unwrap_or(0)),
            })),
            Err(e) => {
                let msg = format!("{e}").to_lowercase();
                if msg.contains("no such file") || msg.contains("not found") || msg.contains("nosuchfile") {
                    Ok(None)
                } else {
                    Err(Error::Ssh(format!("SFTP stat error: {}", e)))
                }
            }
        }
    }
    .await;

    if let Ok(Some(stat)) = &result {
        audit_sftp(
            &ssh_state, &session_id, "stat", AuditStatus::Success,
            format!("Stat SFTP file {}", path),
            serde_json::json!({ "path": path, "size": stat.size, "isDir": stat.is_dir }),
        ).await;
    } else if result.is_err() {
        audit_sftp(
            &ssh_state, &session_id, "stat", AuditStatus::Failure,
            format!("Stat SFTP file {}", path),
            serde_json::json!({ "path": path, "error": result.as_ref().err().map(|e| e.to_string()) }),
        ).await;
    }

    result
}

/// 读取文件指定字节范围。
///
/// - 若 offset + length 超过文件大小，返回剩余字节（不报错）。
/// - 调用方可以通过 `sftp_stat` 先拿到 total_size，再分 chunk 循环读取。
#[tauri::command]
pub async fn sftp_read_range(
    ssh_state: State<'_, SshState>,
    session_id: String,
    path: String,
    offset: u64,
    length: u32,
) -> Result<Vec<u8>> {
    let result: Result<Vec<u8>> = async {
        let sftp = create_sftp_session(&ssh_state, &session_id).await?;
        let mut file = sftp.open(&path).await
            .map_err(|e| Error::Ssh(format!("SFTP open error: {}", e)))?;

        // AsyncSeek + AsyncRead 读取范围
        use tokio::io::{AsyncSeekExt, AsyncReadExt};
        file.seek(std::io::SeekFrom::Start(offset)).await
            .map_err(|e| Error::Ssh(format!("SFTP seek error: {}", e)))?;

        let mut buf = vec![0u8; length as usize];
        let mut total_read: usize = 0;
        while total_read < buf.len() {
            let n = file.read(&mut buf[total_read..]).await
                .map_err(|e| Error::Ssh(format!("SFTP read error: {}", e)))?;
            if n == 0 { break; } // EOF
            total_read += n;
        }
        buf.truncate(total_read);

        Ok(buf)
    }
    .await;

    // 只在出错时记录审计；成功避免过多日志（一次下载会调 N 次）
    if result.is_err() {
        audit_sftp(
            &ssh_state, &session_id, "read_range", AuditStatus::Failure,
            format!("Read SFTP range {}@{}", offset, path),
            serde_json::json!({ "path": path, "offset": offset, "length": length, "error": result.as_ref().err().map(|e| e.to_string()) }),
        ).await;
    }

    result
}

/// 在指定 offset 写入字节到远程文件（支持断点续传）。
///
/// mode:
/// - `overwrite`：若 offset == 0，先 truncate 文件后再写入（即普通覆盖）；
///   offset > 0 时行为与 `append` 相同。
/// - `append`：open 文件后 seek 到 offset 再写入，不 truncate。
///
/// 返回值：实际写入的字节数（理论等于 data.len()）。
#[tauri::command]
pub async fn sftp_write_range(
    ssh_state: State<'_, SshState>,
    session_id: String,
    path: String,
    offset: u64,
    mode: String,
    data: Vec<u8>,
) -> Result<u64> {
    let bytes = data.len() as u64;
    let result: Result<u64> = async {
        let sftp = create_sftp_session(&ssh_state, &session_id).await?;

        use tokio::io::AsyncSeekExt;

        let mut file = match (mode.as_str(), offset) {
            ("overwrite", 0) => sftp.create(&path).await
                .map_err(|e| Error::Ssh(format!("SFTP create error: {}", e)))?,
            _ => {
                // 续传/追加：以 WRITE | CREATE 打开（不 TRUNCATE），seek 到 offset 后写入
                sftp.open_with_flags(&path, OpenFlags::WRITE | OpenFlags::CREATE)
                    .await
                    .map_err(|e| Error::Ssh(format!("SFTP open_with_flags error: {}", e)))?
            }
        };

        file.seek(std::io::SeekFrom::Start(offset)).await
            .map_err(|e| Error::Ssh(format!("SFTP seek error: {}", e)))?;
        write_and_finish(&mut file, &data).await
            .map_err(|e| Error::Ssh(format!("SFTP write error: {}", e)))?;

        Ok(bytes)
    }
    .await;

    // 只在出错或首块（offset=0）时记录审计，避免高频调用
    if result.is_err() || offset == 0 {
        audit_sftp(
            &ssh_state, &session_id, "write_range",
            if result.is_ok() { AuditStatus::Success } else { AuditStatus::Failure },
            format!("Write SFTP range {}@{}", offset, path),
            serde_json::json!({
                "path": path, "offset": offset, "bytes": bytes, "mode": mode,
                "error": result.as_ref().err().map(|e| e.to_string())
            }),
        ).await;
    }

    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct PendingWriteFixture {
        write_error: bool,
        pending_errors: usize,
        close_error: bool,
        closed: bool,
    }

    impl tokio::io::AsyncWrite for PendingWriteFixture {
        fn poll_write(self: std::pin::Pin<&mut Self>, _: &mut std::task::Context<'_>, data: &[u8]) -> std::task::Poll<std::io::Result<usize>> {
            std::task::Poll::Ready(if self.write_error { Err(std::io::Error::other("original write failed")) } else { Ok(data.len()) })
        }
        fn poll_flush(mut self: std::pin::Pin<&mut Self>, _: &mut std::task::Context<'_>) -> std::task::Poll<std::io::Result<()>> {
            if self.pending_errors > 0 {
                self.pending_errors -= 1;
                std::task::Poll::Ready(Err(std::io::Error::other("late write failed")))
            } else { std::task::Poll::Ready(Ok(())) }
        }
        fn poll_shutdown(mut self: std::pin::Pin<&mut Self>, _: &mut std::task::Context<'_>) -> std::task::Poll<std::io::Result<()>> {
            assert_eq!(self.pending_errors, 0, "close must wait for pending acknowledgements");
            self.closed = true;
            std::task::Poll::Ready(if self.close_error { Err(std::io::Error::other("close failed")) } else { Ok(()) })
        }
    }

    #[tokio::test]
    async fn failed_upload_drains_all_pending_errors_and_closes_without_masking_cause() {
        let mut file = PendingWriteFixture { write_error: true, pending_errors: MAX_SFTP_WRITES, close_error: true, closed: false };
        let error = write_and_finish(&mut file, b"payload").await.unwrap_err();
        assert_eq!(error.to_string(), "original write failed");
        assert!(file.closed);
    }

    #[tokio::test]
    async fn upload_surfaces_late_acknowledgement_and_close_failures() {
        for (pending_errors, close_error, expected) in [(2, false, "late write failed"), (0, true, "close failed")] {
            let mut file = PendingWriteFixture { write_error: false, pending_errors, close_error, closed: false };
            assert_eq!(write_and_finish(&mut file, b"payload").await.unwrap_err().to_string(), expected);
            assert!(file.closed);
        }
    }

    #[tokio::test]
    async fn empty_upload_still_flushes_and_closes_the_created_file() {
        let mut file = PendingWriteFixture { write_error: false, pending_errors: 0, close_error: false, closed: false };
        write_and_finish(&mut file, b"").await.unwrap();
        assert!(file.closed);
    }

    #[tokio::test]
    async fn sftp_initialization_requests_subsystem_over_real_ssh() {
        use std::sync::Arc;
        use russh::{server, client, Channel, ChannelId, CryptoVec};

        struct Server { requested: bool }
        impl server::Handler for Server {
            type Error = russh::Error;
            async fn auth_none(&mut self, _: &str) -> std::result::Result<server::Auth, Self::Error> {
                Ok(server::Auth::Accept)
            }
            async fn channel_open_session(&mut self, _: Channel<server::Msg>, _: &mut server::Session) -> std::result::Result<bool, Self::Error> {
                Ok(true)
            }
            async fn subsystem_request(&mut self, id: ChannelId, name: &str, session: &mut server::Session) -> std::result::Result<(), Self::Error> {
                self.requested = name == "sftp";
                if self.requested { session.channel_success(id)?; } else { session.channel_failure(id)?; }
                Ok(())
            }
            async fn data(&mut self, id: ChannelId, _: &[u8], session: &mut server::Session) -> std::result::Result<(), Self::Error> {
                if self.requested {
                    // SFTP VERSION response, version 3; only handshake is exercised.
                    session.data(id, CryptoVec::from_slice(&[0, 0, 0, 5, 2, 0, 0, 0, 3]))?;
                }
                Ok(())
            }
        }
        struct Client;
        impl client::Handler for Client {
            type Error = russh::Error;
            async fn check_server_key(&mut self, _: &russh::keys::PublicKey) -> std::result::Result<bool, Self::Error> {
                // This key is generated solely for the isolated loopback server.
                Ok(true)
            }
        }
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let mut config = server::Config::default();
        config.keys.push(russh::keys::PrivateKey::random(&mut rand::rngs::OsRng, russh::keys::Algorithm::Ed25519).unwrap());
        let server_task = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            server::run_stream(Arc::new(config), stream, Server { requested: false }).await.unwrap().await
        });
        let mut handle = client::connect(Arc::new(client::Config::default()), address, Client).await.unwrap();
        assert!(handle.authenticate_none("test").await.unwrap().success());
        let channel = handle.channel_open_session().await.unwrap();
        let result = tokio::time::timeout(std::time::Duration::from_secs(2), initialize_sftp_channel(channel)).await;
        let _ = handle.disconnect(russh::Disconnect::ByApplication, "test complete", "en").await;
        server_task.abort();
        assert!(matches!(result, Ok(Ok(_))), "SFTP handshake must request its subsystem before sending INIT");
    }

    #[test]
    fn file_entry_serializes_for_frontend_camel_case() {
        let entry = FileEntry {
            name: "logs".into(),
            path: "/var/logs".into(),
            size: 0,
            is_dir: true,
            modified: 0,
            permissions: "755".into(),
        };

        assert_eq!(
            serde_json::to_value(entry).unwrap(),
            json!({
                "name": "logs",
                "path": "/var/logs",
                "size": 0,
                "isDir": true,
                "modified": 0,
                "permissions": "755"
            })
        );
    }

    #[test]
    fn chmod_only_updates_permissions() {
        let attributes = permission_attributes(0o600);
        assert_eq!(attributes.permissions, Some(0o600));
        assert_eq!(attributes.size, None, "chmod must not truncate the file");
        assert_eq!(attributes.uid, None, "chmod must not change ownership");
        assert_eq!(attributes.gid, None);
        assert_eq!(attributes.atime, None);
        assert_eq!(attributes.mtime, None);
    }
}
