# SFTP 体验补齐

## Why

当前 SFTP 页面已支持浏览、上传、下载、删除和远程文本编辑，但高频日常操作仍有缺口：

- **拖放上传**：用户习惯从文件管理器直接拖拽文件到应用窗口，目前必须通过点击上传按钮选择文件。
- **重命名**：远程文件/目录命名错误时，只能先删除再重新上传/创建。
- **权限修改**：部署脚本或配置文件后，经常需要调整 `chmod`，目前只能在终端里手动执行。

这些功能在 SftpPage 的“待实现”列表中已明确标出，且竞品（electerm、Tabby、WinSCP）均将其作为基础能力。补齐后可显著减少用户在终端与 SFTP 之间的切换。

## What Changes

- **A. 拖放上传**：在文件列表区域监听 `dragenter`/`dragover`/`dragleave`/`drop`，拖拽文件进入时显示视觉反馈，释放后批量上传至当前目录。
- **B. 重命名**：为选中文件/目录增加“重命名”按钮与右键菜单项，弹出输入框确认新名称，调用后端 `sftp_rename`。
- **C. 权限修改（chmod）**：在详情面板或工具栏增加权限输入，允许用户输入八进制值（如 `644`、`755`），调用后端 `sftp_set_permissions`。

## Capabilities Affected

- **`sftp-file-transfer`** — 新增重命名与权限修改需求，扩展文件操作场景。

No new capabilities introduced. No breaking changes to existing data formats.

## Impact

- **Modified files**:
  - `src-tauri/src/sftp/mod.rs` — 新增 `sftp_rename`、`sftp_set_permissions` 命令
  - `src-tauri/src/lib.rs` — 注册新命令
  - `src/lib/tauri.ts` — 新增前端 API 封装与类型
  - `src/pages/SftpPage.tsx` — 拖放上传、重命名 UI、权限修改 UI
  - `src/i18n/locales/zh-CN.json` / `en-US.json` — 新增文案
- **Dependencies**: 无新增依赖，复用现有 `russh-sftp` 与 `@tauri-apps/plugin-dialog`。
- **Migration**: 无。
