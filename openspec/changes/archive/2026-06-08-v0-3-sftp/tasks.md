# Tasks

## 1. Backend
- [x] 1.1 `sftp_list_dir` — returns `Vec<SftpFileEntry>`
- [x] 1.2 `sftp_read_file` — returns `Vec<u8>`
- [x] 1.3 `sftp_write_file` — accepts `Vec<u8>` body
- [x] 1.4 `sftp_create_dir` / `sftp_remove_file` / `sftp_remove_dir`

## 2. Frontend
- [x] 2.1 Define `SftpFileEntry` type
- [x] 2.2 Add `sftpApi` wrapper in `tauri.ts`
- [x] 2.3 Rewrite `SftpPage` with real data
- [x] 2.4 Add sort, navigation, details panel
- [x] 2.5 Add connection loss error handling
