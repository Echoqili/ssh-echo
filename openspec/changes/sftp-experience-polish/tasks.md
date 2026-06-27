# Tasks

## 1. Backend Commands
- [x] 1.1 Add `sftp_rename` command in `src-tauri/src/sftp/mod.rs`
- [x] 1.2 Add `sftp_set_permissions` command in `src-tauri/src/sftp/mod.rs`
- [x] 1.3 Register new commands in `src-tauri/src/lib.rs`

## 2. Frontend API
- [x] 2.1 Add `rename` and `setPermissions` methods to `sftpApi` in `src/lib/tauri.ts`
- [x] 2.2 Add/verify TypeScript types

## 3. Drag-and-Drop Upload
- [x] 3.1 Add drag state (`dragOver`) to `SftpPage`
- [x] 3.2 Attach `onDragEnter`/`onDragOver`/`onDragLeave`/`onDrop` to file list area
- [x] 3.3 Show visual overlay when dragging over
- [x] 3.4 Reuse `handleUploadFiles` to upload dropped files

## 4. Rename Action
- [x] 4.1 Add `handleRename` function in `SftpPage`
- [x] 4.2 Add rename button to toolbar
- [x] 4.3 Add rename option to detail panel

## 5. Permission Modification
- [x] 5.1 Add editable permission input in detail panel
- [x] 5.2 Add `handleChmod` function and wire to blur/Enter

## 6. UI Polish & i18n
- [x] 6.1 Add i18n keys for new actions (zh-CN / en-US)
- [x] 6.2 Update detail panel "已实现"/"待实现" lists

## 7. Verification
- [x] 7.1 `pnpm type-check` passes
- [x] 7.2 `pnpm lint` passes
- [x] 7.3 `cd src-tauri && cargo test` passes
- [x] 7.4 `pnpm test:unit` passes
- [x] 7.5 `pnpm test:e2e` passes
