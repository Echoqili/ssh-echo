# 功能缺口分析 (Gap Analysis)

> 生成时间：2026-07-19
> 方法：源码静态扫描 + Playwright E2E 验证
>
> 本报告记录当前 SSH ECHO 尚未完成或仅部分实现的功能。对应的 Playwright 测试位于
> [e2e/gap-analysis.spec.ts](file:///d:/pyworkplace/ssh-echo/e2e/gap-analysis.spec.ts)。
> 当某项功能补齐后，其对应测试会失败，提醒更新测试与文档。

## 1. 后端模块缺口

### 1.1 数据库模块：仅支持 MySQL

- **问题描述**：`DbConnection` 直接使用 `sqlx::MySqlPool`，`db_connect` / `db_test_connection` 硬编码使用 `MySqlPoolOptions`。前端虽然展示了 PostgreSQL / SQLite / Redis / MongoDB 选项，但均已被禁用。
- **相关文件**：
  - [src-tauri/src/db/mod.rs:91](file:///d:/pyworkplace/ssh-echo/src-tauri/src/db/mod.rs#L91) `pub pool: sqlx::MySqlPool`
  - [src-tauri/src/db/mod.rs:229-234](file:///d:/pyworkplace/ssh-echo/src-tauri/src/db/mod.rs#L229-L234) `sqlx::mysql::MySqlPoolOptions`
- **Playwright 验证**：`数据库连接对话框仅 MySQL 类型可选`

### 1.2 数据库查询取消：仅 MySQL 实现

- **问题描述**：`db_cancel_query` 在 `active.db_type != DbType::MySQL` 时直接返回错误。Cancel registry 虽支持生成 PostgreSQL / MongoDB / Redis 取消命令，但实际执行仍待实现。
- **相关文件**：
  - [src-tauri/src/db/mod.rs:617-622](file:///d:/pyworkplace/ssh-echo/src-tauri/src/db/mod.rs#L617-L622)
  - [src-tauri/src/db/cancel.rs:113-134](file:///d:/pyworkplace/ssh-echo/src-tauri/src/db/cancel.rs#L113-L134) `// TODO: 实际通过 SSH 通道执行`
- **Playwright 验证**：`数据库页取消查询按钮存在但后端仅 MySQL 实现取消`

### 1.3 监控 (Monitor) 模块：仅有数据结构，无命令/UI

- **问题描述**：`monitor` 模块定义了 `SystemMetrics` 和 `RemoteMonitor`，但 `register_commands` 为空，未暴露任何 Tauri 命令，前端也无对应页面。
- **相关文件**：
  - [src-tauri/src/monitor/mod.rs:14-17](file:///d:/pyworkplace/ssh-echo/src-tauri/src/monitor/mod.rs#L14-L17)
- **Playwright 验证**：`Monitor 监控模块无页面入口`、`侧边栏导航没有监控页入口`

### 1.4 MCP 模块：空壳

- **问题描述**：`mcp` 模块仅注册了空命令。`start_mcp_server` 标注为 TODO，未实际启动 stdio server。前端首页仅作为特性介绍出现，无独立功能页。
- **相关文件**：
  - [src-tauri/src/mcp/mod.rs:8-17](file:///d:/pyworkplace/ssh-echo/src-tauri/src/mcp/mod.rs#L8-L17)
  - [src-tauri/src/mcp/mod.rs:15](file:///d:/pyworkplace/ssh-echo/src-tauri/src/mcp/mod.rs#L15) `// TODO: 启动 MCP stdio server`
- **Playwright 验证**：`命令面板不包含监控或 MCP 入口`、`首页展示 MCP 特性介绍但没有独立 MCP 功能页`

### 1.5 SSH 隧道 (Tunnel) 模块：仅有空结构

- **问题描述**：`tunnel/mod.rs` 只定义了 `Tunnel` 结构体，没有实现本地/远程/动态端口转发逻辑。现有的端口转发功能实现在 `ssh/port_forward.rs`，与 `tunnel` 模块未整合。
- **相关文件**：
  - [src-tauri/src/tunnel/mod.rs:1-20](file:///d:/pyworkplace/ssh-echo/src-tauri/src/tunnel/mod.rs#L1-L20)
- **Playwright 验证**：`forward page opens add rule panel`（当前仅能打开面板，创建后无实际隧道）

### 1.6 SSH 密钥管理 (ssh_keys) 模块：仅有数据结构

- **问题描述**：`ssh_keys` 模块只定义了 `SshKey` 结构体，没有 Tauri 命令。前端设置页无 SSH 密钥生成/导入/管理入口。
- **相关文件**：
  - [src-tauri/src/ssh_keys/mod.rs:1-20](file:///d:/pyworkplace/ssh-echo/src-tauri/src/ssh_keys/mod.rs#L1-L20)

### 1.7 SSH 自动补全：远程命令/路径同步未实现

- **问题描述**：`ssh_sync_remote_commands` 为空实现；`autocomplete::suggest_paths` 标注 TODO，未通过 SFTP 获取远程路径。
- **相关文件**：
  - [src-tauri/src/ssh/mod.rs:581](file:///d:/pyworkplace/ssh-echo/src-tauri/src/ssh/mod.rs#L581) `// TODO: 在 session 中执行 compgen -c`
  - [src-tauri/src/ssh/autocomplete.rs:198](file:///d:/pyworkplace/ssh-echo/src-tauri/src/ssh/autocomplete.rs#L198) `// TODO: 通过 SFTP list_dir 获取`

### 1.8 连接导入：MobaXterm / WinSCP 未实现

- **问题描述**：`import.rs` 支持 OpenSSH config、DBeaver JSON、DataGrip XML（轻量级），但 `MobaXterm` 和 `WinScp` 枚举值无对应解析函数。
- **相关文件**：
  - [src-tauri/src/import.rs:29-34](file:///d:/pyworkplace/ssh-echo/src-tauri/src/import.rs#L29-L34)
  - [src-tauri/src/import.rs:37-49](file:///d:/pyworkplace/ssh-echo/src-tauri/src/import.rs#L37-L49)

## 2. 前端页面/交互缺口

### 2.1 SFTP 断点续传

- **问题描述**：SFTP 页面在右侧详情面板明确列出“断点续传”为待实现。当前上传/下载为一次性读写，无 resume 能力。
- **相关文件**：
  - [src/pages/SftpPage.tsx:677-682](file:///d:/pyworkplace/ssh-echo/src/pages/SftpPage.tsx#L677-L682)
- **Playwright 验证**：`SFTP 页面明确标示断点续传为待实现`

### 2.2 Docker / SFTP 无会话空状态

- **问题描述**：Docker 和 SFTP 页面在未选择 SSH 会话时会显示空状态提示，但用户无法从该页面直接发起连接。
- **相关文件**：
  - [src/pages/DockerPage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/DockerPage.tsx)
  - [src/pages/SftpPage.tsx:527-530](file:///d:/pyworkplace/ssh-echo/src/pages/SftpPage.tsx#L527-L530)
- **Playwright 验证**：`Docker 页面在无 SSH 会话时显示空状态`、`sftp page shows empty state without session`

### 2.3 端口转发：创建后状态未与后端隧道生命周期绑定

- **问题描述**：`PortForwardPage` 可打开添加规则面板，但规则创建后主要依赖会话中的命令注册，无实时状态同步UI。
- **相关文件**：
  - [src/pages/PortForwardPage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/PortForwardPage.tsx)

## 3. 已识别但未纳入自动化测试的缺口

| 缺口 | 原因 |
|------|------|
| SSH 远程命令/路径补全未实现 | 属于后台能力，当前无可见 UI 触发点 |
| MobaXterm / WinSCP 导入 | 依赖本地文件，E2E 环境不稳定 |
| SSH 密钥管理入口缺失 | 无前端入口可定位 |
| 端口转发隧道生命周期 | 需要真实 SSH 会话，超出 mock E2E 范围 |

## 4. 验证结果

- Playwright E2E：`36/36 passed`
- Vitest 单元测试：`66/66 passed`
- TypeScript 类型检查：`passed`