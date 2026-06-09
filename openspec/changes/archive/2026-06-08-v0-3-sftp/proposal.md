# v0.3 SFTP

## Why

The SFTP page was a placeholder. The backend `russh-sftp` integration was already in place but the frontend never called it.

## What Changes

- 6 backend commands: `sftp_list_dir` / `sftp_read_file` / `sftp_write_file` / `sftp_create_dir` / `sftp_remove_file` / `sftp_remove_dir`
- Each operation opens a fresh SFTP channel (no long-lived channel management)
- Frontend: replace placeholder `SftpPage` with real data binding
- Directory sorting: directories first, then alphabetical
- Up / breadcrumb navigation
- File details panel: name, type, full path, size, mtime, permissions
- Connection loss detection

## Capabilities Affected

- **`sftp-file-transfer`** — full implementation

## Impact

- Modified: `src-tauri/src/sftp/mod.rs` (new command handlers)
- Modified: `src/pages/SftpPage.tsx` (complete rewrite)
- Modified: `src/lib/tauri.ts` (new `sftpApi` + `SftpFileEntry` type)
