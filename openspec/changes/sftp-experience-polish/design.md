# SFTP 体验补齐 — Design

## Context

`src/pages/SftpPage.tsx` 已实现基于 `sftpApi` 的目录浏览、上传、下载、删除和 Monaco 远程编辑。`src-tauri/src/sftp/mod.rs` 已暴露 `sftp_list_dir`、`sftp_read_file`、`sftp_write_file`、`sftp_create_dir`、`sftp_remove_file`、`sftp_remove_dir`。

`russh-sftp` 提供 `SftpSession::rename` 与 `SftpSession::set_metadata`（含 `permissions`），后端可直接复用。

## Goals / Non-Goals

**Goals**
- 用户可通过拖放将本地文件上传到当前远程目录。
- 用户可重命名远程文件或目录。
- 用户可修改远程文件或目录的八进制权限。

**Non-Goals**
- 断点续传 / 大文件分片（保留在“待实现”中，后续独立变更）。
- 本地文件系统拖出下载（仍使用现有下载按钮）。
- 批量权限修改（单次仅修改选中项）。

## Decisions

1. **拖放实现**：在文件列表容器监听原生 HTML5 Drag & Drop 事件，避免引入第三方库。`drop` 时读取 `event.dataTransfer.files`，复用现有 `handleUploadFiles` 逻辑。
2. **重命名交互**：使用 `window.prompt` 收集新名称，保持与现有 `mkdir`/`delete` 一致的轻量风格。若新名称为空或与原名称相同则取消。
3. **权限交互**：在右侧详情面板新增可编辑的权限输入框，失去焦点或按回车时提交；仅对选中项生效。
4. **后端命令**：新增两个独立命令 `sftp_rename` 与 `sftp_set_permissions`，便于分别审计和复用。
5. **错误处理**：所有操作失败时通过 `toast.error` 提示，并刷新目录列表以同步状态。

## Risks / Trade-offs

- `SftpSession` 每次操作新建通道，重命名/改权限对远端是两次独立 SFTP 会话，失败时状态可能不一致；但符合现有实现模式。
- 拖放上传对目录无效，仅处理文件；若用户拖入目录，浏览器 `DataTransferItem` 无法直接读取完整目录树，因此直接忽略或提示。
