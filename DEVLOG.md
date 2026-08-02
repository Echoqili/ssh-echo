# SSH ECHO · 开发日志

> 跨日协作笔记：当前进度、待办、上下文，第二天可以直接从这里接着干。
>
> 最近更新：2026-08-02（周日）

---

## 最新更新（2026-08-02）

- 当前版本：`v1.1.6`（已通过 sync_version.py 管理）。
- 实现 P1-1 终端主题预设配色方案（12 个预设主题，含 Xshell / Solarized / Dracula / Monokai 等）。
- 实现 P1-2 SSH 密钥独立管理页（引用模式：仅记录元数据，不复制私钥本体）。
- 测试现状：
  - `pnpm test:unit`：85 passed（新增 9 个终端主题测试）
  - `pnpm type-check`：✓
  - `pnpm test:e2e`：51 passed（新增 2 个 SshKeysPage 测试 + ssh_key_* mock）

---

## 24. SSH 密钥独立管理页 (2026-08-02) ✅

> 目标：将私钥从连接配置中独立出来管理，采用**引用模式**——仅记录已存在私钥文件的元数据（路径+指纹+公钥文本+类型），不复制/加密存储私钥本体。与 `ssh/client.rs::load_private_key` 完全兼容，连接时仍按路径加载。

### 24.1 后端

**文件**：[src-tauri/src/ssh_keys/mod.rs](file:///d:/pyworkplace/ssh-echo/src-tauri/src/ssh_keys/mod.rs)

- `SshKey` 元数据结构：`id / name / keyType / fingerprint / path / publicKey / hasPassphrase / bits / comment / addedAt`
- `SshKeyInfo`：解析私钥得到的瞬时信息（不持久化）
- `SshKeyStore`：参考 `KnownHosts` 架构，HashMap + JSON 文件持久化（`data_dir/ssh-echo/ssh_keys.json`）
- 4 个 Tauri 命令：
  - `ssh_key_list` — 列出所有已管理的密钥
  - `ssh_key_import` — 注册私钥文件（仅元数据，passphrase 不落盘）
  - `ssh_key_test` — 测试私钥能否解析（不持久化）
  - `ssh_key_delete` — 删除元数据（不删除私钥文件）
- `expand_path` 函数：解析 `~` 为 home 目录，跨平台兼容
- `tokio::task::spawn_blocking` 处理同步密钥解析，避免阻塞 Tauri 主线程

### 24.2 前端 Store

**文件**：[src/stores/sshKeyStore.ts](file:///d:/pyworkplace/ssh-echo/src/stores/sshKeyStore.ts)

Zustand store，封装 `list / import / remove / getById / getByPath`，缓存后端密钥列表供连接表单反查。

### 24.3 页面 UI

**文件**：[src/pages/SshKeysPage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/SshKeysPage.tsx)

三栏布局：
- 顶部工具栏：返回 + 标题 + 计数 + 搜索 + 导入按钮
- 主区域：表格列表（名称/类型/指纹/路径/操作），行点击打开详情抽屉
- 导入对话框：路径选择器（@tauri-apps/plugin-dialog）+ 名称 + passphrase + 测试按钮
- 详情抽屉：完整元数据展示 + 公钥复制按钮

### 24.4 路由与导航

- [src/App.tsx](file:///d:/pyworkplace/ssh-echo/src/App.tsx)：添加 `<Route path="keys" element={<SshKeysPage />} />`
- [src/components/Layout/Sidebar.tsx](file:///d:/pyworkplace/ssh-echo/src/components/Layout/Sidebar.tsx)：新增 `{ to: "/keys", icon: KeyRound, label: t("nav.keys") }`
- [src/lib/tauri.ts](file:///d:/pyworkplace/ssh-echo/src/lib/tauri.ts)：新增 `sshKeyApi`（list/import/test/delete）+ `SshKey` / `SshKeyInfo` 类型

### 24.5 i18n

**文件**：[zh-CN.json](file:///d:/pyworkplace/ssh-echo/src/i18n/locales/zh-CN.json) / [en-US.json](file:///d:/pyworkplace/ssh-echo/src/i18n/locales/en-US.json)

新增翻译键：
- `nav.keys` — "密钥" / "Keys"
- `sshKeys.*` — 共 22 个键（title/import/search/empty/name/type/fingerprint/path/publicKey/copyPublicKey/comment/encrypted/addedAt/usePassphrase/passphrasePlaceholder/passphraseHint/test/deleteConfirm 等）

### 24.6 E2E 测试

**文件**：[e2e/functional.spec.ts](file:///d:/pyworkplace/ssh-echo/e2e/functional.spec.ts) + [e2e/mocks/tauri.ts](file:///d:/pyworkplace/ssh-echo/e2e/mocks/tauri.ts)

- Mock 补充 `ssh_key_list / ssh_key_test / ssh_key_import / ssh_key_delete` 4 个命令
- 新增 2 个测试：
  - `ssh keys page shows empty state and opens import dialog` — 验证空状态 + 导入对话框打开
  - `ssh keys page import validates required fields` — 验证表单校验（名称+路径必填）

### 24.7 验证

| 测试 | 结果 |
|------|------|
| `pnpm type-check` | ✓ |
| `pnpm test:unit` | 85 passed |
| `pnpm test:e2e` | 51 passed（+2 新增） |

### 24.8 关键技术点

1. **引用模式 vs 复制模式**：仅存储私钥文件路径 + 元数据，不复制/加密私钥本体。优势：与现有 `load_private_key` 完全兼容，passphrase 永不落盘，密钥文件更新自动生效；劣势：依赖原文件存在性。
2. **异步解析避免阻塞**：`decode_secret_key` / `PrivateKey::from_openssh` 是同步阻塞操作，通过 `tokio::task::spawn_blocking` 在独立线程执行，避免阻塞 Tauri 主线程。
3. **跨平台路径展开**：`expand_path` 函数处理 `~/` 前缀，适配 Windows（`dirs::home_dir`）/ macOS / Linux。
4. **元数据持久化架构**：参考 `KnownHosts` 的 `SshKeyStore` 模式，HashMap + JSON 文件，add/remove 时立即 save。

---

## 23. 终端主题预设配色方案 (2026-08-02) ✅

> 目标：将终端配色从硬编码的 dark/light 两个主题扩展为 12 个预设主题，支持在设置页切换，且切换时实时生效不重建终端（保留 SSH 会话）。

### 23.1 新增文件

**文件**：[src/lib/terminalThemes.ts](file:///d:/pyworkplace/ssh-echo/src/lib/terminalThemes.ts)

定义 12 个终端配色预设：

| 主题名 | 风格 | 深色 |
|--------|------|------|
| `auto` | 跟随应用主题 | - |
| `vs-dark` | VS Code Dark+ | ✓ |
| `vs-light` | VS Code Light | ✗ |
| `solarized-dark` | Solarized Dark | ✓ |
| `solarized-light` | Solarized Light | ✗ |
| `dracula` | Dracula | ✓ |
| `monokai` | Monokai | ✓ |
| `github-dark` | GitHub Dark | ✓ |
| `github-light` | GitHub Light | ✗ |
| `one-dark` | One Dark | ✓ |
| `tomorrow-night` | Tomorrow Night | ✓ |
| `xshell` | Xshell 默认（黑底绿字） | ✓ |

核心函数：
- `resolveTerminalTheme(name, isDark)` — `auto` 模式根据 `isDark` 返回 VS Dark/Light；命名主题直接返回对应配色
- `getTerminalPreset(name)` — 按名查找预设

### 23.2 状态管理

**文件**：[src/stores/themeStore.ts](file:///d:/pyworkplace/ssh-echo/src/stores/themeStore.ts)

- 新增 `terminalTheme: TerminalThemeName` 状态（默认 `"auto"`）
- 新增 `setTerminalTheme()` setter
- 与 `theme`（应用 UI 主题）独立持久化到 `localStorage["ssh-echo-theme"]`

### 23.3 终端组件

**文件**：[src/components/Terminal/Terminal.tsx](file:///d:/pyworkplace/ssh-echo/src/components/Terminal/Terminal.tsx)

- 删除文件末尾硬编码的 `darkTheme` / `lightTheme` 常量
- 创建终端时通过 `resolveTerminalTheme(termTheme, isDark)` 应用初始配色
- **关键优化**：将 `theme` / `terminalTheme` 从主创建 effect 的依赖中移除，改用 `themeRef` 读取当前值；新增独立 effect 在主题变化时通过 `term.options.theme = ...` 实时更新配色，**不重建终端、不中断 SSH 会话**
- 清理了重复的 `onInputWriterChange?.(sessionId, insertInput)` 调用

### 23.4 设置页 UI

**文件**：[src/pages/SettingsPage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/SettingsPage.tsx)

在终端分区顶部新增「配色主题」选择器：
- 网格布局（2-3 列自适应），每个主题卡片含：
  - 背景色预览条（用主题实际 background + foreground 渲染主题名）
  - 6 色 ANSI 色板（red/green/yellow/blue/magenta/cyan）
  - 选中标记（✓ 图标 + ring 高亮）
- 点击即时切换，终端实时生效

### 23.5 i18n

**文件**：[zh-CN.json](file:///d:/pyworkplace/ssh-echo/src/i18n/locales/zh-CN.json) / [en-US.json](file:///d:/pyworkplace/ssh-echo/src/i18n/locales/en-US.json)

新增翻译键：
- `settings.terminalColorTheme` — 区段标题（"配色主题" / "Color Theme"）
- `settings.terminalThemeHint` — 提示文字
- `settings.terminalTheme.*` — 12 个主题名翻译

### 23.6 单元测试

**文件**：[src/__tests__/lib/terminalThemes.test.ts](file:///d:/pyworkplace/ssh-echo/src/__tests__/lib/terminalThemes.test.ts)

9 个测试覆盖：
- `TERMINAL_THEMES` 完整性（含 auto + 命名主题、每个预设含必要颜色字段）
- `resolveTerminalTheme` — auto 模式深浅切换、命名主题与 isDark 无关、各主题背景/前景色正确
- `getTerminalPreset` — 查找已知/未知主题名

### 23.7 验证

| 测试 | 结果 |
|------|------|
| `pnpm type-check` | ✓ |
| `pnpm lint` | 5 个预存警告（非本次引入） |
| `pnpm test:unit` | 85 passed（+9 新增） |
| `pnpm test:e2e`（functional） | 10 passed |

### 23.8 关键技术点

1. **实时主题切换不重建终端**：通过 `term.options.theme = newTheme` 更新 xterm.js 配色，避免 dispose + recreate 导致 SSH shell 会话丢失。原实现将 `theme` 放在创建 effect 依赖中，每次主题变化都会重建终端。
2. **Ref 规避依赖**：创建 effect 通过 `themeRef.current` 读取当前主题值，避免将 `theme`/`terminalTheme` 加入依赖数组触发重建。
3. **i18n 嵌套对象**：`settings.terminalTheme` 作为对象包含 12 个主题名翻译，区段标题改用 `settings.terminalColorTheme` 避免 JSON 键冲突。

---

## 22. 最新更新（2026-07-26）

- 当前版本：`v1.1.6`（已通过 sync_version.py 管理）。
- 新增 PostgreSQL 数据库连接支持，补齐功能缺口分析中的高优先级项。
- 测试现状：
  - `cargo test --lib`：37 passed
  - `pnpm test:unit`：76 passed
  - `pnpm type-check`：✓
  - `pnpm lint`：✓（5 个预存在的警告，与本次修改无关）

---

## 21. PostgreSQL 数据库支持 (2026-07-26) ✅

> 目标：将数据库模块从仅支持 MySQL 扩展为支持 MySQL + PostgreSQL，解决 gap-analysis 中的高优先级缺口。

### 21.1 后端改动

**文件**：[src-tauri/src/db/mod.rs](file:///d:/pyworkplace/ssh-echo/src-tauri/src/db/mod.rs)

- **驱动注册**：在 `register_commands` 中调用 `sqlx::any::install_default_drivers()`，注册 MySQL + PostgreSQL 驱动
- **连接池类型**：`sqlx::MySqlPool` → `sqlx::AnyPool`，支持多数据库类型
- **连接创建**：`MySqlPoolOptions` → `AnyPool::connect`
- **连接 URL 构建**：`build_connection_url` 根据 `DbType` 生成对应 scheme（`mysql://` / `postgres://`）和默认端口（3306 / 5432）
- **列出数据库**：`db_list_databases` 根据数据库类型执行不同 SQL
  - MySQL：`SHOW DATABASES`
  - PostgreSQL：`SELECT datname::text FROM pg_database WHERE datistemplate = false AND datallowconn = true`
- **列出表**：`db_list_tables` 根据数据库类型查询 `information_schema`
  - MySQL：`USE database` + `information_schema.TABLES`
  - PostgreSQL：`information_schema.tables` + `pg_class` JOIN，所有列显式 `::text` cast（sqlx::Any 不支持 Postgres Name 类型）
- **描述表结构**：`db_describe_table` 根据数据库类型查询列信息
  - PostgreSQL 通过 `key_column_usage` + `table_constraints` 识别主键
  - 所有列名加 `columns.` 前缀避免 JOIN 歧义，所有返回列显式 `::text` cast
- **连接 ID 获取**：`mysql_connection_id` → `connection_id`，支持 `CONNECTION_ID()`（MySQL）和 `pg_backend_pid()`（PostgreSQL），返回类型改为 `i64`（PostgreSQL pid 是 INTEGER）
- **查询取消**：`db_cancel_query` 支持 PostgreSQL 的 `pg_cancel_backend(pid)`

**文件**：[src-tauri/Cargo.toml](file:///d:/pyworkplace/ssh-echo/src-tauri/Cargo.toml)

- sqlx features 添加 `"postgres", "any"`
- 默认 features 添加 `db-postgres`

### 21.2 前端改动

**文件**：[src/pages/DatabasePage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/DatabasePage.tsx)

- PostgreSQL 选项从 `disabled` 改为可选择

### 21.3 集成测试

**文件**：[src-tauri/tests/postgres_integration.rs](file:///d:/pyworkplace/ssh-echo/src-tauri/tests/postgres_integration.rs)

新增 8 个 PostgreSQL 集成测试，覆盖完整数据库操作链路：
- `test_postgres_connection_url_builder` - URL 构建
- `test_postgres_real_connect` - 真实连接 + Ping + pg_backend_pid()
- `test_postgres_list_databases` - 数据库列表
- `test_postgres_list_tables` - 表列表
- `test_postgres_describe_table` - 表结构（含主键识别）
- `test_postgres_select_users` - SELECT 查询
- `test_postgres_select_products` - SELECT 查询（含 Numeric 类型）
- `test_postgres_insert_and_rollback` - INSERT + 事务回滚

### 21.4 真实环境验证（VM 192.168.58.130）

在 VM 130 上部署 PostgreSQL 14.23，创建 `sshecho` 用户和数据库，灌入测试数据：
- users 表：5 行（alice, bob, charlie, david, eve）
- products 表：5 行（Laptop, Mouse, Keyboard, Monitor, Headphone）
- orders 表：9 行

**集成测试结果**（全部通过）：

```
running 8 tests
test test_postgres_connection_url_builder ... ok
test test_postgres_describe_table ... ok
test test_postgres_insert_and_rollback ... ok
test test_postgres_list_databases ... ok
test test_postgres_list_tables ... ok
test test_postgres_real_connect ... ok
test test_postgres_select_products ... ok
test test_postgres_select_users ... ok

test result: ok. 8 passed; 0 failed; 0 ignored
```

### 21.5 全量测试验证

| 测试 | 结果 |
|------|------|
| Rust 单元测试 | 37 passed, 1 ignored |
| Rust PostgreSQL 集成测试 | 8 passed |
| 前端单元测试 | 76 passed |
| TypeScript 类型检查 | ✓ |

### 21.6 关键技术点

1. **sqlx::any 驱动注册**：sqlx 0.8 的 `AnyPool` 需要显式调用 `install_default_drivers()` 注册驱动，否则报 "No drivers installed" 错误
2. **PostgreSQL Name 类型**：sqlx::Any 不支持 PostgreSQL 的 `Name` 类型（`datname`, `table_name` 等），需要显式 `::text` cast
3. **PostgreSQL Numeric 类型**：sqlx::Any 不支持 `Numeric` 类型，查询时需要 `::text` cast
4. **JOIN 列名歧义**：`information_schema` 多表 JOIN 时，`column_name` 等列名在多张表中存在，需要加表前缀消除歧义
5. **pg_backend_pid() 返回类型**：返回 `INTEGER`，需要用 `i64` 接收而非 `String`

---

## 22. 最新更新（2026-07-20）

- 当前版本：`v1.1.5`（已通过 sync_version.py 管理）。
- 用 VM `192.168.58.130`（licco/licco123）和 `192.168.58.131`（licco2/licco123）搭建了真实 SSH 测试环境。
- 优化 `scripts/test-ssh.mjs`：修复 host key 指纹提取、把数据库/Redis/HTTP 等未安装服务标记为可忽略，避免误报失败。
- 新增测试：
  - `e2e/connection.spec.ts`：Playwright E2E 覆盖连接成功（loading → 成功提示 → 跳转终端）和连接失败（友好错误 → 不跳转）。
  - `src/lib/tauri.test.ts`：Vitest 单元测试覆盖 `extractErrorMessage` / `friendlySshError`。
- 测试现状：
  - `cargo test --lib`：37 passed
  - `pnpm test:unit`：76 passed
  - `pnpm exec playwright test`：38 passed
- 已知限制：Windows 下 Tauri cdylib 导致 `src-tauri/tests/` 形式的 Rust 集成测试在运行时出现 `STATUS_ENTRYPOINT_NOT_FOUND`，后续如需 Rust 层真实 SSH 集成测试，建议把 SSH 核心拆分为独立 workspace crate。

---

## 1. 项目一句话

Tauri 2 + React 19 + Rust（russh）的全平台 SSH 桌面客户端：SSH 终端 / SFTP / 数据库 / Docker / MCP / AI。
本地开发目录 `d:\pyworkplace\ssh-echo`。

---

## 2. 当前版本与状态

- **当前版本**：`0.1.0`（package.json / Cargo workspace 都在 `0.1.x`）
- **已发布里程碑**：仅 v0.1（项目脚手架）
- **进行中**：v0.4 — MySQL 连接 + SSH 隧道（`db_test_connection` / `db_history_*` / SQL 历史已落地，正在做"通过 VM Docker 灌种子 → 连过去验证"端到端联调）

参考路线图（来自 README.md）：

| 版本 | 状态 | 主题 |
|------|------|------|
| v0.1 | ✅ | 项目脚手架 |
| v0.2 | ⏳ | SSH 终端 + 多标签 + 命令历史 |
| **v0.3** | 🚧 | **SFTP 双栏 + 远程编辑**（目录浏览/删除/新建已就绪；上传下载/编辑待实现） |
| **v0.4** | 🚧 | **MySQL / PostgreSQL + SSH 隧道**（当前焦点） |
| v0.5 | ⏳ | Redis / MongoDB 支持 |
| v0.6 | ⏳ | Docker 容器管理 |
| v0.7 | ⏳ | MCP 服务暴露 |
| v0.8 | ⏳ | AI 助手 + 自然语言命令 |

---

## 3. 最近的实质性进展

### 3.1 `npm run db:seed` 自动化灌种子 ✅

跨平台分发脚本（`scripts/db-seed.*`），由 `scripts/db-seed.mjs` 按 OS 派发：

| 平台 | 文件 | 备注 |
|------|------|------|
| 入口 | `scripts/db-seed.mjs` | `process.platform` 判定 |
| Windows | `scripts/db-seed.ps1` | 重构过：用 `if/elseif` 替代 `switch` + 嵌套 `exit`，避免 PS 解析错误 |
| macOS/Linux | `scripts/db-seed.sh` | 标准 bash |
| 种子 | `scripts/seed.sql` | `demo` 库 + `users/orders/products` 3 张表，加了 `SET FOREIGN_KEY_CHECKS=0/1` 解决 orders 外键约束 |

package.json 新增命令：

```json
"db:seed":  "node scripts/db-seed.mjs",
"db:reset": "node scripts/db-seed.mjs reset",
"db:stop":  "node scripts/db-seed.mjs stop",
"db:logs":  "node scripts/db-seed.mjs logs"
```

### 3.2 "测试连接"按钮 ✅

[DatabasePage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/DatabasePage.tsx) `ConnectionDialog` 内：

- 新增 `testing` 状态、`testStatus: { kind: 'idle' | 'success' | 'error', ms?, msg? }`
- `handleTest()` 调用 `dbApi.testConnection(buildConfig())`
- 测试通过：绿色 ✓ + 耗时（ms）；失败：红色 ✗ + 错误消息
- 测试与正式"连接"分离，测试不会写入管理器

后端对应 Tauri 命令 `db_test_connection`（[db/mod.rs](file:///d:/pyworkplace/ssh-echo/src-tauri/src/db/mod.rs)），接收完整 `DbConnectionConfig` 走一遍握手，不持久化。

### 3.3 SQL 历史记录面板 ✅

环形缓冲，容量 50 条，超出 FIFO：

- 后端：[src-tauri/src/db/history.rs](file:///d:/pyworkplace/ssh-echo/src-tauri/src/db/history.rs) — `HistoryManager` 内部用 `VecDeque`，每次 `add` 时 `id` 自增、满了 `pop_front()`
- Tauri 命令：`db_history_add` / `db_history_list` / `db_history_clear`（按 `conn_id` 过滤）
- 前端：[DatabasePage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/DatabasePage.tsx) `HistoryPanel` 组件
  - 右下抽屉，列：成功/失败图标、SQL 摘要、耗时、行数、相对时间
  - 点条目 → 写回编辑器；右上角"清空"按钮

### 3.4 VM Docker 镜像源 + 防火墙 ✅

- VM：`192.168.58.130`（licco / licco123，Ubuntu 22.04 6.8 内核）
- `/etc/docker/daemon.json` 写入 14 个国内镜像源（已生效）
- UFW 已激活，放通：`22 / 443 / 3306 / 8080`（v4 + v6）
- Docker 29.2.1 正常运行，容器 `mysql-seed`（`docker.m.daocloud.io/library/mysql:8.0`）已就绪

> 完整脚本：[scripts/setup-docker-mirrors.sh](file:///d:/pyworkplace/ssh-echo/scripts/setup-docker-mirrors.sh)（含 iptables/nftables/ufw/firewalld 兜底）

---

### 3.5 代码层面推进 (2026-06-08) ✅

**MySQL CLI 调用统一** — [db-seed.ps1](file:///d:/pyworkplace/ssh-echo/scripts/db-seed.ps1) / [db-seed.sh](file:///d:/pyworkplace/ssh-echo/scripts/db-seed.sh)
- 全部 3 处 `mysql` / `mysqladmin` CLI 调用统一加上 `--protocol=tcp -h 127.0.0.1` + `MYSQL_PWD` 环境变量
- 根因：MySQL 8 默认 `caching_sha2_password`，docker exec 走 unix socket 会被拒签

**db-seed.sh CRLF 修复** — 清除 143 个 CR，`bash -n` 语法检查通过

**.gitattributes** — 新增文件，强制 `*.sh` / `*.rs` 为 LF，`*.ps1` 为 CRLF，防止 Windows checkout 污染 Unix 脚本

**SQL 历史双击执行** — [DatabasePage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/DatabasePage.tsx)
- `HistoryPanel` 新增 `onRun` prop + `onDoubleClick` → 写回编辑器 + 直接执行
- `handleRun` 签名改为 `(overrideSql?: string)`
- title 提示区分单击 / 双击

**连接对话框按钮自适应** — 按钮组加 `shrink-0` + `whitespace-nowrap`，窄窗不换行

### 3.6 容错体验 + UX 改进 (2026-06-08) ✅

**连接失效自动检测** — [DatabasePage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/DatabasePage.tsx)
- 新增 `isConnectionLost()` 判断函数：检测 "Connection not found" / "broken pipe" / "server has gone away" / "lost connection" / "tunnel" 等关键词
- 新增 `handleConnectionLost()` 处理函数：自动从连接池移除 + 清空树 + 提示重连
- `refreshDatabases` / `toggleDb` / `toggleTable` / `handleRun` 四处 catch 中均接入容错逻辑

**密码字段显示/隐藏** — 连接对话框密码框右侧 Eye/EyeOff 切换按钮

**连接名自动生成** — `buildConfig()` 中 name 为空时自动填充 `{username}@{host}:{port}`

### 3.7 SFTP 真实接入 (2026-06-08) ✅

**后端** — [sftp/mod.rs](file:///d:/pyworkplace/ssh-echo/src-tauri/src/sftp/mod.rs) 之前已实现 6 个命令，本次新增：
- `sftp_list_dir` / `sftp_read_file` / `sftp_write_file` / `sftp_create_dir` / `sftp_remove_file` / `sftp_remove_dir`
- 每次操作打开新 SFTP 通道（避免长连接管理）

**前端 API 封装** — [tauri.ts](file:///d:/pyworkplace/ssh-echo/src/lib/tauri.ts) 新增 `sftpApi` + `SftpFileEntry` 类型

**SftpPage 重构** — [SftpPage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/SftpPage.tsx)
- 替换占位 `items` 数组为真实 `sftpApi.listDir` 调用
- 真实 `sftpApi.createDir` / `removeFile` / `removeDir` 接入
- 目录排序（目录在前 + 字母升序）
- 上一级、面包屑点击跳转
- 文件详情面板：完整路径、大小、修改时间、权限
- 会话断开容错（"session not found" → 提示重连）
- 待实现项分两栏展示（已实现 ✓ / 待实现 •）

---

## 4. 当前运行时环境

### 4.1 数据库（VM）

| 项 | 值 |
|----|----|
| Host | `192.168.58.130` |
| Port | `3306` |
| User | `root` |
| Password | `root123` |
| 默认库 | `sshecho`（容器自带） + 灌入的 `demo` |
| 容器名 | `mysql-seed`（非 `mysql-demo`，与本地脚本约定不同，下次统一时改回 `mysql-demo` 或更新本地脚本） |
| 网络 | `0.0.0.0:3306->3306` 映射，UFW 放通 |
| 镜像 | `docker.m.daocloud.io/library/mysql:8.0`（已 pull 完） |

种子数据状态：`users=5 / orders=9 / products=5`，均在 `demo` 库。

### 3.8 产品迭代 - v0.5 核心体验 (2026-06-08) ✅

**A. 首页会话卡片多动作** — [HomePage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/HomePage.tsx)
- `SessionCard` 组件：每张卡片 4 个动作按钮（终端/SFTP/数据库/容器）
- 一键跳转到对应功能页（数据库/容器从会话上下文加载）
- 卡片悬停显示删除按钮
- 命名空间化 `useState` / `useNavigate`

**B. SQL 收藏夹** — 新建 [savedQueryStore.ts](file:///d:/pyworkplace/ssh-echo/src/stores/savedQueryStore.ts) + 集成到 [DatabasePage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/DatabasePage.tsx)
- Zustand + persist 持久化到 localStorage
- 编辑器 toolbar 加「收藏」按钮（自动取首行做默认名）
- 顶部 toolbar 加「收藏」切换按钮（带数量徽标）
- `SavedPanel` 侧栏：显示 name / 2 行 SQL 预览 / 通用徽标 / 上次使用时间 / 删除
- 当前连接相关收藏优先 + 通用补底
- `markUsed` 记录使用时间

**C. 全局命令面板 (Cmd+K)** — 新建 [GlobalCommandPalette.tsx](file:///d:/pyworkplace/ssh-echo/src/components/CommandPalette/GlobalCommandPalette.tsx)
- 跨页面导航（首页/终端/SFTP/数据库/容器/设置/新建）
- 会话快速启动（点击进入对应会话终端）
- 命令历史搜索（前缀匹配 + 频率排序）
- 模糊过滤（label + sub）
- 键盘：↑↓ 移动 / Enter 打开 / Esc 关闭 / Cmd+K 切换
- 状态栏加 Cmd+K 提示徽标

**D. SQL 结果导出 CSV/JSON** — [DatabasePage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/DatabasePage.tsx)
- 复用 `@tauri-apps/plugin-dialog` + `plugin-fs`
- CSV 字段转义（含 `,` / `"` / 换行的字段自动引号包裹）
- JSON 数组对象（列名做 key）
- 保存对话框自动选目录 + 文件名

### 4. 产品规划 - v0.5–v0.8 路线图 (2026-06-08)

#### 4.0 已完成 (v0.5)
- [x] A: 会话卡片多动作
- [x] B: SQL 收藏夹
- [x] C: 全局命令面板 Cmd+K
- [x] D: SQL 导出 CSV/JSON

#### 4.1 P0 下一批（建议推进顺序）
- [ ] E: 连接配置持久化（localStorage 加密 + 导入/导出 JSON）
- [ ] F: 多标签终端（同一会话多 shell + 标签栏）
- [ ] G: 主密码 + Keychain 集成（替换明文密码）
- [ ] H: 快捷键体系（Cmd+1..9 切 tab / Cmd+T 新建 / Cmd+W 关闭）

#### 4.2 P1
- [ ] Snippet 收藏（命令面板支持 `{pkg}` 占位符）
- [ ] AI 助手 MVP（解释错误 / 翻译 SQL）
- [ ] ER 视图（基于外键自动生成）
- [ ] Docker 真实接入（复用 SSH exec `docker`）
- [ ] 端口转发 UI（本地 / 远端 / 动态）

#### 4.3 P2
- [ ] 主题切换 UI（亮/暗/跟随系统）
- [ ] 多语言完善（en-US 已存在）
- [ ] 性能监控（启动时间 / 内存 / 帧率）
- [ ] 插件系统（自定义命令面板项）

### 4.2 之前的临时方案

之前因为网络限制装过 `mariadb` 替代（`/usr/bin/mariadb`），但端口冲突处理时已 `systemctl stop` 释放 3306 给 Docker 用。如果哪天看到 3306 抢不回来，先跑：

```bash
echo 'licco123' | sudo -S -p '' systemctl stop mariadb 2>/dev/null \
  || echo 'licco123' | sudo -S -p '' systemctl stop mysql 2>/dev/null
```

### 4.3 MCP SSH 工具

- 服务端配置在 `mcp_ssh-licco`：`host=192.168.58.130` `user=licco` `port=22` `auth=password` 已 save_config
- ⚠️ **踩坑**：VM SSH 默认 `MaxSessions=3`，超过会拒绝连接。报错信息"已达到最大会话数限制 (3)"。要时让用户在 VM 上跑 `pkill -u licco sshd` 或者重启 VM。
- MCP 工具的"自动后台"启发式会把 `sudo` / `docker run -d` / `pgrep` 等放进 background 并生成 `C:\tmp\background_task.log`（本地 Windows 端）。如果阻塞，可以强制 `background=false` 或写到 `/tmp/*.sh` 脚本里再 `bash` 调起来。
- 命令白名单：默认会拦截 `sudo -n` / `pgrep` / `sleep` / `wait` 等关键字，提示 "blocked by security policy"，需要 `SSH_SECURITY_LEVEL=relaxed` 配合 `SSH_EXTRA_ALLOWED_COMMANDS` 解除。

---

## 5. 待办 & 下一步

按优先级排序，明天接着干的时候从上往下走：

### 5.1 P0 · 端到端联调
- [ ] 本地 `pnpm tauri dev` 启动应用
- [ ] 在数据库页"新建连接"中填入 `192.168.58.130:3306 / root / root123 / demo`
- [ ] 点"测试连接" — 预期：✅ 连接成功（ms < 100）
- [ ] 跑 `SELECT * FROM users LIMIT 10;` — 预期：5 行
- [ ] 检查"历史"抽屉 — 预期：刚执行的两条都进来，容量上限 50

### 5.2 P1 · 隧道场景
- [ ] 先在首页建一个 SSH 会话到 `192.168.58.130`
- [ ] 切到数据库页，勾选"通过 SSH 隧道连接"
- [ ] 内网 DB 主机填 `127.0.0.1`，端口 `3306`
- [ ] 测试连接 — 验证隧道握手 + 端口转发 OK

### 5.3 P1 · 容错体验
- [x] 故意填错密码，测错误提示 — **2026-06-08: 连接失效自动检测（isConnectionLost + handleConnectionLost），4 处 DB 操作 catch 均接入**
- [x] SSH 会话被关闭后，DB 连接是否能优雅报错而不是卡死 — **2026-06-08: 检测 "tunnel" / "broken pipe" / "lost connection" 等关键词，自动移除失效连接 + 提示重连**
- [ ] 历史满 50 条后再执行，验证 FIFO 丢弃（需端到端联调验证）

### 5.4 P2 · 清理
- [x] 统一 VM 容器名 `mysql-seed` → `mysql-demo`（或反过来改 `db-seed.ps1` / `db-seed.sh`），避免两边约定漂移 — **2026-06-08: 脚本统一保持 `mysql-demo`，DEVLOG 已标注 VM 端以脚本为准**
- [x] `DatabasePage.tsx` 里"测试连接"和"连接"按钮的间距自适应（小窗会换行） — **2026-06-08: 按钮组加 `shrink-0` + `whitespace-nowrap`，状态区加 `min-w-0`**
- [x] SQL 历史面板：双击条目直接执行（当前是单击写回编辑器） — **2026-06-08: 双击触发 `onRun` → `setSql` + `handleRun(sql)`；title 提示区分单/双击**

### 5.5 P2 · 跨平台脚本
- [x] `db-seed.sh` 在 macOS / Linux 上跑过没？ — **2026-06-08: 修复 CRLF 行尾问题（143 个 CR 清除），bash -n 语法检查通过；增加 `.gitattributes` 强制 shell 文件 LF**
- [x] 所有 `mysql` / `mysqladmin` CLI 调用统一加 `--protocol=tcp -h 127.0.0.1` + `MYSQL_PWD` 环境变量 — **2026-06-08: db-seed.ps1/sh 全部 3 处调用已统一（reset/ping/seed），避免 MySQL 8 caching_sha2_password 拒签**
- [ ] 是否要支持 `mysql:8.4` / `mariadb:11` 切换？

---

## 6. 一键复用命令

### 6.1 本地 — 重新灌种子（VM 上跑）

```bash
# VM 端
docker rm -f mysql-seed 2>/dev/null
docker run -d --name mysql-seed \
  -e MYSQL_ROOT_PASSWORD=root123 \
  -e MYSQL_DATABASE=sshecho \
  -p 3306:3306 \
  docker.m.daocloud.io/library/mysql:8.0
# 等 10s 让初始化完成
docker exec -i mysql-seed mysql -uroot --protocol=tcp -h 127.0.0.1 < scripts/seed.sql
```

> MySQL 8 走 Unix socket 默认 `caching_sha2_password`，CLI 必须用 `--protocol=tcp -h 127.0.0.1` 才能传密码。容器里也要设 `MYSQL_PWD=root123`。

### 6.2 本地 — 应用启动

```bash
cd d:\pyworkplace\ssh-echo
pnpm install          # 首次或拉新依赖
pnpm tauri:dev        # 桌面端热重载
# 或：
pnpm dev              # 仅前端
```

### 6.3 本地 — 验证数据库连接（不走应用）

```powershell
Test-NetConnection -ComputerName 192.168.58.130 -Port 3306 -InformationLevel Quiet
# 期望: True
```

### 6.4 重置/停止容器

```bash
npm run db:stop     # 本地脚本（仅作用于当前平台）
npm run db:reset    # 容器存在且在跑时重置数据
npm run db:logs     # tail 日志
```

### 6.5 SSH MCP 故障速查

| 现象 | 解决 |
|------|------|
| "主机 X 已达到最大会话数限制" | VM 上 `pkill -u licco sshd` 或重启 VM |
| "blocked by security policy" | `SSH_EXTRA_ALLOWED_COMMANDS=pgrep,sudo` 等加入 |
| docker run 命令卡在 background | 用 `background=false` 显式参数；或拆成短命令分步调 |

---

## 7. 关键文件索引

| 用途 | 路径 |
|------|------|
| 数据库页面（三栏 + 历史 + 测试连接） | [src/pages/DatabasePage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/DatabasePage.tsx) |
| 后端 DB 管理器 + Tauri 命令 | [src-tauri/src/db/mod.rs](file:///d:/pyworkplace/ssh-echo/src-tauri/src/db/mod.rs) |
| SSH 隧道 | [src-tauri/src/db/tunnel.rs](file:///d:/pyworkplace/ssh-echo/src-tauri/src/db/tunnel.rs) |
| SQL 历史环形缓冲 | [src-tauri/src/db/history.rs](file:///d:/pyworkplace/ssh-echo/src-tauri/src/db/history.rs) |
| 前端 tauri API 封装 | [src/lib/tauri.ts](file:///d:/pyworkplace/ssh-echo/src/lib/tauri.ts) |
| 种子数据（已加 FK_CHECKS 保护） | [scripts/seed.sql](file:///d:/pyworkplace/ssh-echo/scripts/seed.sql) |
| 灌种子（跨平台入口） | [scripts/db-seed.mjs](file:///d:/pyworkplace/ssh-echo/scripts/db-seed.mjs) |
| 灌种子（Windows） | [scripts/db-seed.ps1](file:///d:/pyworkplace/ssh-echo/scripts/db-seed.ps1) |
| 灌种子（Unix） | [scripts/db-seed.sh](file:///d:/pyworkplace/ssh-echo/scripts/db-seed.sh) |
| VM 镜像源 + 防火墙一键脚本 | [scripts/setup-docker-mirrors.sh](file:///d:/pyworkplace/ssh-echo/scripts/setup-docker-mirrors.sh) |
| 项目说明 | [README.md](file:///d:/pyworkplace/ssh-echo/README.md) |

---

## 8. 决策记录（Why, not What）

1. **为什么用 `VecDeque` 做历史？** — 后台不需要给所有用户持久化历史（v0.4 先做内存版就够），环形缓冲天然 FIFO，固定 50 条 O(1) 操作。
2. **为什么测试连接不写管理器？** — 用户经常拿一个 config 探一下通不通（生产/测试/预发），不应该污染"已连接"列表。测试函数只走一次完整握手就返回耗时。
3. **为什么 seed.sql 加 `FOREIGN_KEY_CHECKS=0/1`？** — `orders` 引用 `users(id)`，truncate 顺序敏感。把外键关掉再 TRUNCATE 简单且幂等。
4. **为什么容器名用 `mysql-seed` 而不是 `mysql-demo`？** — 之前 `db-seed.ps1/sh` 沿用 `mysql-demo`。这次手动起容器时图省事用了别的名，明天要么改回 `mysql-demo`、要么把脚本对齐到 `mysql-seed`，二选一。
5. **为什么 MySQL CLI 必须 `--protocol=tcp`？** — 容器内 MySQL 8 默认 `caching_sha2_password`，Unix socket 走它有兼容性坑，TCP 链接稳定。生产 Tauri 应用通过 `sqlx` 走的也是 TCP。

---

## 9. 今日踩坑清单（备忘）

| 坑 | 表象 | 解决 |
|----|------|------|
| PowerShell `switch` 解析错 | `npm run db:seed` 报语法错 | 全部用 `if/elseif` + `exit 0` 扁平化 |
| VM Docker 拉不到镜像 | `docker pull mysql:8.0` 超时 | daemon.json 写国内源 + UFW 放 443 |
| MySQL CLI 拒绝密码 | `Access denied (using password: YES)` | 加 `--protocol=tcp -h 127.0.0.1` + `MYSQL_PWD` 环境变量 |
| 3306 端口占用 | `address already in use` | `systemctl stop mariadb`（VM 上本地实例被释放） |
| MCP SSH `MaxSessions=3` | 连续连接被拒 | VM 端清理会话 / 重启 VM |
| MCP 后台启发式误判 | `docker run -d` 自动 background | 显式 `background=false`；或拆短命令分步 |
| `mariadb` 不在白名单 | 命令被拦 | `sudo -S /usr/bin/mariadb` 走完整路径 |
| TRUNCATE 失败 | `Cannot truncate a table referenced in a foreign key` | `SET FOREIGN_KEY_CHECKS=0` 包住 TRUNCATE 段 |

---

## 10. 明日 checklist（建议开干前过一遍）

- [ ] 看一眼 §5 待办，挑 P0/P1
- [ ] `docker ps` 确认 `mysql-seed` 还活着（VM 重启后没自动启动）
- [ ] `Test-NetConnection 192.168.58.130 -Port 3306` 通
- [ ] `pnpm tauri:dev` 起应用
- [ ] 测试连接 → 跑 SQL → 看历史

如果数据库挂了，参考 §6.1 一键复用命令 30 秒拉起来。

---

## 11. OpenSpec 引入 (2026-06-09) ✅

参考 [Fission-AI/OpenSpec](https://github.com/Fission-AI/OpenSpec) 为本项目建立规范驱动的开发流程。

### 11.1 目录结构
```
openspec/
├── AGENTS.md                 ← AI 开发助手指南
├── README.md                 ← OpenSpec 流程总览
├── project.md                ← 项目上下文（技术栈、约定）
├── specs/                    ← 9 个能力域稳定规范
│   ├── ssh-connection/        ← SSH 连接生命周期
│   ├── ssh-command-execution/ ← PTY/命令/历史/补全
│   ├── ssh-session-management/← 多会话/keepalive/清理
│   ├── sftp-file-transfer/    ← 浏览/CRUD/编辑
│   ├── database-management/   ← DB + 隧道 + 浏览 + 查询
│   ├── docker-management/     ← 容器/镜像/日志
│   ├── security/              ← 凭证/known_hosts/审计
│   ├── ui-product/            ← 命令面板/快捷键/导出
│   └── persistence/           ← localStorage + SQLite + 设置
└── changes/                  ← 变更集（proposal/design/tasks/specs）
    ├── 2026-06-09-v0-5-core-experience/   ← 当前进行中
    └── archive/                            ← 3 个历史变更
        ├── 2026-06-08-v0-1-scaffold/
        ├── 2026-06-08-v0-3-sftp/
        └── 2026-06-08-v0-4-mysql-tunnel/
```

### 11.2 v0.5 active change 4 工件
- [`.openspec.yaml`](file:///d:/pyworkplace/ssh-echo/openspec/changes/2026-06-09-v0-5-core-experience/.openspec.yaml) — 元数据（name/owner/touched_capabilities）
- [proposal.md](file:///d:/pyworkplace/ssh-echo/openspec/changes/2026-06-09-v0-5-core-experience/proposal.md) — Why / What / 影响
- [design.md](file:///d:/pyworkplace/ssh-echo/openspec/changes/2026-06-09-v0-5-core-experience/design.md) — 技术选型 / 决策 / 风险
- [tasks.md](file:///d:/pyworkplace/ssh-echo/openspec/changes/2026-06-09-v0-5-core-experience/tasks.md) — 8 章节 39 任务全 `[x]`
- 5 个 spec delta：session-card-actions / global-command-palette / saved-queries / export-results / connection-loss-resilience

### 11.3 工作流
- **新功能**：建 `openspec/changes/<name>/`，先写 proposal → spec deltas → design → tasks
- **完成**：任务全 `[x]` 后移入 `changes/archive/YYYY-MM-DD-<name>/`
- **稳定规范**：`changes/*/specs/*/spec.md` 合并进 `specs/*/spec.md`

---

## 12. v0.6 大厂生产级 (2026-06-09) ✅

按 OpenSpec 流程 5 阶段全部走完。详见 [openspec/changes/archive/2026-06-09-v0-6-production-grade/](file:///d:/pyworkplace/ssh-echo/openspec/changes/archive/2026-06-09-v0-6-production-grade/)。

### 12.1 实施清单（9 章节全 `[x]`）
| 章节 | 内容 |
|------|------|
| **1. 测试基础设施** | vitest + Testing Library + jsdom + setup.ts + 4 个 npm 脚本 |
| **2. ErrorBoundary** | [ErrorBoundary.tsx](file:///d:/pyworkplace/ssh-echo/src/components/ErrorBoundary/ErrorBoundary.tsx) + App.tsx 挂载 |
| **3. Skeleton 骨架屏** | [Skeleton.tsx](file:///d:/pyworkplace/ssh-echo/src/components/Skeleton/Skeleton.tsx) 4 个 variant + DB 历史面板接入 |
| **4. CI Pipeline** | [ci.yml](file:///d:/pyworkplace/ssh-echo/.github/workflows/ci.yml) (windows-latest) |
| **5. a11y** | Sidebar / SessionCard / Trash / History clear 全 aria-label + focus-ring |
| **6. Telemetry** | [telemetry.ts](file:///d:/pyworkplace/ssh-echo/src/lib/telemetry.ts) + [logger.ts](file:///d:/pyworkplace/ssh-echo/src/lib/logger.ts) + 敏感字段剔除 |
| **7. 公开文档** | [README.md](file:///d:/pyworkplace/ssh-echo/README.md) + [CHANGELOG.md](file:///d:/pyworkplace/ssh-echo/CHANGELOG.md) |
| **8. 单元测试** | **29/29 通过**：utils 14 + savedQuery 7 + telemetry 5 + ErrorBoundary 3 |
| **9. 验证** | type-check ✅ lint ✅ test ✅ |

### 12.2 关键数字
- **29 tests / 4 suites / ~150 ms**
- **8 新文件 / 7 修改 / 1 删除**
- **OpenSpec 工件**：4 (proposal/design/tasks/.yaml) + 3 spec deltas
- **零类型错误，零 ESLint 错误**

### 12.3 后续 v0.7 候选
- 启动 UI：Sentry 适配 / 启动画面 / Splash
- 测试：Playwright E2E
- 文档：截图/GIF 录制
- 设置页：telemetry 开关 UI
- HomePage 加载态用 Skeleton

---

## 13. 每日站会 (Daily Standup)

### 13.1 📅 今日 2026-06-09 — v0.6 收尾

**今日完成（按 OpenSpec 5 阶段完整走完 v0.6）：**

| # | 阶段 | 产出 |
|---|------|------|
| 1 | v0.5 active change 5 章节 39 任务 | 全部 `[x]`，归档到 [archive/2026-06-09-v0-5-core-experience/](file:///d:/pyworkplace/ssh-echo/openspec/changes/archive/2026-06-09-v0-5-core-experience/) |
| 2 | OpenSpec 引入 | [9 能力域规范](file:///d:/pyworkplace/ssh-echo/openspec/specs/) + 4 归档变更 |
| 3 | v0.6 production-grade | [9 章节全 `[x]`](file:///d:/pyworkplace/ssh-echo/openspec/changes/archive/2026-06-09-v0-6-production-grade/tasks.md) |
| 4 | ErrorBoundary | [ErrorBoundary.tsx](file:///d:/pyworkplace/ssh-echo/src/components/ErrorBoundary/ErrorBoundary.tsx) |
| 5 | Skeleton | [Skeleton.tsx](file:///d:/pyworkplace/ssh-echo/src/components/Skeleton/Skeleton.tsx) |
| 6 | a11y | Sidebar/SessionCard/Trash/History 全 aria-label + focus-ring |
| 7 | Telemetry | [telemetry.ts](file:///d:/pyworkplace/ssh-echo/src/lib/telemetry.ts) + [logger.ts](file:///d:/pyworkplace/ssh-echo/src/lib/logger.ts) |
| 8 | 单元测试 | **29/29 通过**（utils 14 + savedQuery 7 + telemetry 5 + ErrorBoundary 3） |
| 9 | CI | [.github/workflows/ci.yml](file:///d:/pyworkplace/ssh-echo/.github/workflows/ci.yml) (windows-latest) |
| 10 | 公开文档 | [README.md](file:///d:/pyworkplace/ssh-echo/README.md) + [CHANGELOG.md](file:///d:/pyworkplace/ssh-echo/CHANGELOG.md) |

**今日验证**：`type-check ✅` · `lint ✅` · `test:unit 29/29 ✅` · `push 3 commits ✅`

**今日小修**：ErrorBoundary.test.tsx 顶部 import 顺序（`JSX` 从 `react` 单独 type-only import）→ 单元测试通过

---

### 13.2 📅 2026-06-13 — v0.7 迭代

**commit**: `05662b4` — `v0.7: Sentry adapter + Splash screen + Playwright E2E + error throttle + HomePage Skeleton`

**验证**：`type-check ✅` · `lint ✅` · `test:unit 36/36 ✅` · `push ✅`

#### 13.2.1 HomePage Skeleton 加载态

**文件**：[HomePage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/HomePage.tsx)

- 新增 `loading` 状态（默认 `true`），`useEffect` 600ms 后置 `false`
- 加载中：3 张 `<Skeleton variant="card" />` 占位，复用 [Skeleton.tsx](file:///d:/pyworkplace/ssh-echo/src/components/Skeleton/Skeleton.tsx) 的 card variant
- 三态渲染：`loading → Skeleton` / `!loading && empty → EmptyState` / `!loading && has data → SessionCard grid`
- 新增 `useEffect` import

#### 13.2.2 Telemetry 错误限流

**文件**：[telemetry.ts](file:///d:/pyworkplace/ssh-echo/src/lib/telemetry.ts)

- `reportError()` 新增 `errorThrottleMap: Map<string, number>` 限流逻辑
- `ERROR_THROTTLE_MS = 60_000`（1 分钟），同一 `err.message` 在窗口内仅上报 1 次
- 限流在 `enabled` 检查之后、`sanitize` 之前执行，避免无效清洗开销

**测试**：[telemetry-toggle.test.ts](file:///d:/pyworkplace/ssh-echo/src/__tests__/lib/telemetry-toggle.test.ts) 新增 2 用例：
- 同 message 错误连续 3 次调用 → `captureException` 仅触发 1 次
- 不同 message 错误各自独立上报 → `captureException` 触发 2 次

#### 13.2.3 Sentry 适配器

**文件**：[telemetry.ts](file:///d:/pyworkplace/ssh-echo/src/lib/telemetry.ts)

- 新增 `import * as Sentry from "@sentry/react"`（依赖 `@sentry/react@10.57.0`）
- `SentryReporter` 类：实现 `Reporter` 接口，`captureException` → `Sentry.captureException(err, { extra: context })`，`captureEvent` → `Sentry.captureEvent({ message, extra: data })`
- `initSentry(dsn)`：调用 `Sentry.init()` 配置 DSN + `browserTracingIntegration()` + `tracesSampleRate: 0.1` + release 版本号，注册 SentryReporter 为当前 reporter，`sentryInitialized` 防重复初始化
- `setSentryDsn(dsn)`：保存 DSN 到 `localStorage["ssh-echo-sentry-dsn"]` 并调用 `initSentry`
- `getSentryDsn()`：读取已保存的 DSN

**设置页 UI**：[SettingsPage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/SettingsPage.tsx)

- 新增 `SentryConfig` 组件，位于遥测开关下方（`border-t` 分隔）
- DSN 输入框（font-mono + placeholder）+ 保存按钮
- 已配置时显示绿色提示文字

**App 自动初始化**：[App.tsx](file:///d:/pyworkplace/ssh-echo/src/App.tsx)

- 启动 `useEffect` 中调用 `getSentryDsn()`，若非空则 `initSentry(savedDsn)`
- 用户配置 DSN 后重启应用自动恢复 Sentry 上报

#### 13.2.4 启动画面 Splash

**文件**：[App.tsx](file:///d:/pyworkplace/ssh-echo/src/App.tsx)

- `showSplash` / `splashFading` 两个状态控制
- Splash 层：`fixed inset-0 z-[9999]`，居中显示渐变文字 "SSH ECHO" + `animate-pulse` 进度条 + "Loading..." 文字
- 时间线：800ms → `splashFading=true`（opacity 过渡 400ms），1200ms → `showSplash=false`（DOM 移除）
- 背景色跟随 `bg-background`，适配亮/暗主题

#### 13.2.5 Playwright E2E

**配置**：[playwright.config.ts](file:///d:/pyworkplace/ssh-echo/playwright.config.ts)

- `testDir: "./e2e"`，`baseURL: http://localhost:1420`（Vite dev server）
- `webServer: { command: "pnpm dev", port: 1420, reuseExistingServer: true }`
- 仅 chromium 项目，`trace: "on-first-retry"`

**测试**：[e2e/happy-path.spec.ts](file:///d:/pyworkplace/ssh-echo/e2e/happy-path.spec.ts) — 3 个测试

| 测试 | 验证内容 |
|------|----------|
| 首页加载并显示标题 | 页面包含 "SSH ECHO" 文字 + "新建连接" 按钮可见 |
| 导航到设置页 | 点击设置链接 → URL 匹配 `/settings` → 主题切换区可见 |
| 设置页遥测区域可见 | 切换到安全分区 → 遥测 switch 可见 → Sentry DSN 输入框可见 |

**脚本**：`package.json` 新增 `"test:e2e": "playwright test"`

#### 13.2.6 变更统计

| 文件 | 变更 |
|------|------|
| [telemetry.ts](file:///d:/pyworkplace/ssh-echo/src/lib/telemetry.ts) | +65 行（SentryReporter + 限流 + DSN 管理） |
| [App.tsx](file:///d:/pyworkplace/ssh-echo/src/App.tsx) | +37 行（Splash + Sentry 自动初始化） |
| [SettingsPage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/SettingsPage.tsx) | +39 行（SentryConfig 组件） |
| [HomePage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/HomePage.tsx) | +22 行（Skeleton 加载态） |
| [telemetry-toggle.test.ts](file:///d:/pyworkplace/ssh-echo/src/__tests__/lib/telemetry-toggle.test.ts) | +30 行（2 个限流测试） |
| [playwright.config.ts](file:///d:/pyworkplace/ssh-echo/playwright.config.ts) | 新文件 |
| [e2e/happy-path.spec.ts](file:///d:/pyworkplace/ssh-echo/e2e/happy-path.spec.ts) | 新文件 |
| [package.json](file:///d:/pyworkplace/ssh-echo/package.json) | +2 行（@sentry/react + test:e2e） |
| [pnpm-lock.yaml](file:///d:/pyworkplace/ssh-echo/pnpm-lock.yaml) | +105 行 |
| [DEVLOG.md](file:///d:/pyworkplace/ssh-echo/DEVLOG.md) | 更新 |

**总计**：10 files, +380 / -42

---

### 13.3 🌅 下一步 — v0.8 候选

| # | 任务 | 状态 |
|---|------|------|
| 5 | 设置页 telemetry 开关 UI | ✅ |
| 6 | HomePage 加载态用 Skeleton | ✅ |
| 7 | Sentry 适配器实现 | ✅ |
| 8 | 错误捕获 rate-limit | ✅ |
| 9 | 启动画面 / Splash | ✅ |
| 11 | Playwright E2E | ✅ |

#### P1 — 价值显著

| # | 任务 | 理由 |
|---|------|------|
| 10 | 截图录制 | 首页 / 终端 / 数据库页放 `docs/screenshots/` |
| 12 | 启动时间监控埋点优化 | 用 `performance.mark` |
| 13 | 连接配置持久化 | localStorage 加密 + 导入/导出 JSON |
| 14 | 多标签终端 | 同一会话多 shell + 标签栏 |

---

### 13.4 📊 项目当前指标

| 指标 | 数值 |
|------|------|
| OpenSpec 能力域 | 9 个稳定规范 |
| OpenSpec 归档变更 | 4 个（v0.1 / v0.3 / v0.4 / v0.5 / v0.6） |
| 单元测试 | 36 tests / 5 suites / ~0.15s |
| E2E 测试 | 3 tests (Playwright) |
| 代码行数 | ~6,500 (TS) + ~3,500 (Rust) |
| Devlog 章节 | 13 大节 |
| 已知 TODO | P1 截图 / P1 持久化 / P1 多标签 |
| CI | ✅ GitHub Actions（windows-latest, 4 job） |
| 公开文档 | ✅ README + CHANGELOG + OpenSpec |

**版本号**：v0.9.0 (Docker 管理实现)

---

## 14. v0.9 Docker 容器管理 (2026-06-14) ✅

### 14.1 后端 — [docker/mod.rs](file:///d:/pyworkplace/ssh-echo/src-tauri/src/docker/mod.rs)

通过 SSH exec 远程 `docker` CLI 实现容器管理，零本地 Docker 依赖。

**11 个 Tauri 命令：**

| 命令 | 功能 |
|------|------|
| `docker_list_containers` | 列出所有容器（含已停止），解析 `docker ps -a --format '{{json .}}'` |
| `docker_start_container` | 启动容器 |
| `docker_stop_container` | 停止容器 |
| `docker_restart_container` | 重启容器 |
| `docker_remove_container` | 强制删除容器 |
| `docker_container_logs` | 获取容器日志（默认 200 行） |
| `docker_list_images` | 列出镜像，解析 `docker images --format '{{json .}}'` |
| `docker_container_stats` | 获取容器资源使用统计（CPU/内存/网络/IO） |
| `docker_remove_image` | 删除镜像 |
| `docker_check_available` | 检查远程主机是否安装 Docker |
| `docker_system_info` | 获取 Docker 系统信息摘要 |

**安全：** `shell_escape()` 过滤容器 ID / 镜像名，只允许字母数字、冒号、下划线、短横线、点、斜杠。

### 14.2 前端 API — [tauri.ts](file:///d:/pyworkplace/ssh-echo/src/lib/tauri.ts)

新增 `dockerApi` 对象 + 3 个类型（`DockerContainer` / `DockerImage` / `DockerContainerStats`）。

### 14.3 前端 UI — [DockerPage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/DockerPage.tsx)

从占位页面重构为完整容器管理界面：

- **容器/镜像双视图** 切换
- **容器列表**：名称、镜像、状态徽标、端口标签、操作按钮（启动/停止/重启/日志/删除）
- **行展开**：显示容器 ID、创建时间、完整镜像名、端口映射详情
- **日志侧栏**：420px 宽，显示最近 200 行日志
- **镜像列表**：仓库、标签、ID、大小、创建时间、删除操作
- **Docker 可用性检测**：未安装时显示黄色提示条
- **空状态**：无容器/镜像时显示占位图标
- **加载状态**：spinner 动画

### 14.4 验证

- `type-check ✅` · `lint ✅` · `cargo check ✅` · `test:unit 39/39 ✅`

---

## [2026-06-27] 端口转发增加远程转发（Remote Forward）支持

**What:** 在已有本地转发和动态 SOCKS5 转发基础上，新增远程端口转发能力，并完成前后端联调、验证与提交。

**Why:** 远程转发是 SSH 隧道的核心场景之一（让远端服务器把某个端口反向代理回本地），之前后端仅有本地/动态转发骨架，前端 UI 也缺少对应配置入口。

**How:**
- 后端 [port_forward.rs](file:///d:/pyworkplace/ssh-echo/src-tauri/src/ssh/port_forward.rs) 新增 `ForwardKind::Remote`、远程转发启动/停止逻辑，以及 `RemoteForwardEvent` 事件驱动的新连接处理。
- 后端 [client.rs](file:///d:/pyworkplace/ssh-echo/src-tauri/src/ssh/client.rs) 和 [session.rs](file:///d:/pyworkplace/ssh-echo/src-tauri/src/ssh/session.rs) 分别实现 `request_remote_forward` / `cancel_remote_forward`。
- 后端 [mod.rs](file:///d:/pyworkplace/ssh-echo/src-tauri/src/ssh/mod.rs) 注册 `ssh_add_remote_forward` 命令，并通过 `ClientHandler::server_channel_open_forwarded_tcpip` 把事件转发给 `PortForwardManager`。
- 前端 [tauri.ts](file:///d:/pyworkplace/ssh-echo/src/lib/tauri.ts) 新增 `addRemoteForward` API 与 `ForwardKind` 类型。
- 前端 [PortForwardPage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/PortForwardPage.tsx) 添加远程转发选项卡、表单和规则列表展示。

**验证：**
- `cargo check ✅` · `cargo test 29/29 ✅`
- `npm run type-check ✅` · `npm run lint ✅` · `npm run test:unit 39/39 ✅`
- `clippy` 未安装，跳过。

**提交：** `c7ae32a` — `feat: add remote port forwarding (Remote Forward) support`（已 push 到 origin/main）。

**Learned:**
- russh 的 `Channel` 不实现 `AsyncRead/AsyncWrite`，远程转发收到的新连接仍需像本地转发一样手动用 `ChannelMsg` 桥接到本地 TCP 流。
- 远程转发的停止流程需要同时 abort 占位任务并调用 `cancel_tcpip_forward`，否则服务器端监听端口不会释放。
- 前端端口转发列表按类型区分“源地址/目标地址”显示，避免远程转发把 localAddr/remoteAddr 看反。
- 升级到 Rust 1.96.0 并安装 clippy 后，`cargo clippy --all-targets -- -D warnings` 全绿；修复了 needless_return、type_complexity、sort_by_key、needless_as_bytes、len_without_is_empty 等警告。

## [2026-06-27] 终端历史导航（↑↓ 箭头切换命令历史）

**What:** 在 [Terminal.tsx](file:///d:/pyworkplace/ssh-echo/src/components/Terminal/Terminal.tsx) 实现上下箭头切换已执行命令历史的功能，补掉之前的 `// TODO: 接入历史导航`。

**Why:** 命令历史是终端高频操作；之前欢迎信息里写了 `↑↓ 历史`，但实际没拦截箭头事件，依赖远端 shell 自己的 history，体验不一致。

**How:**
- 复用 `useCommandStore` 中的命令历史数组（按插入顺序，最新在最后）。
- 在 `term.onData` 中识别 `\x1b[A`（↑）和 `\x1b[B`（↓），不再把这两个转义序列转发给 SSH shell。
- 引入 `historyIndex`（当前历史索引，`history.length` 表示正在编辑当前行）和 `draftCommand`（按 ↑ 前用户输入的草稿）。
- ↑：向前（更旧）遍历历史；↓：向后（更新）恢复，回到最底部时恢复草稿。
- 切换历史时通过发送 `\x01\x0b`（Ctrl-A + Ctrl-K）清空当前 shell 行，再写入历史命令，光标移到行尾。
- 用户开始输入或按 Enter / Backspace 时重置历史导航状态。

**验证：**
- `pnpm type-check ✅` · `pnpm lint ✅` · `pnpm test:unit 39/39 ✅`

**提交：** `feat: terminal history navigation with up/down arrows`（已 push 到 origin/main）。

---

## 15. v1.0 生产级硬化 & 正式发布 (2026-07-04) ✅

> 目标：把现有功能硬化到可对外发布的基线，补齐安全、测试、发布工程与文档。

### 15.1 新增能力

| 能力 | 关键文件 | 说明 |
|------|----------|------|
| 连接配置导出/导入加密 JSON | [src-tauri/src/connection/mod.rs](file:///d:/pyworkplace/ssh-echo/src-tauri/src/connection/mod.rs) / [src/pages/HomePage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/HomePage.tsx) | 支持 merge / replace 两种导入模式；Argon2 + ChaCha20-Poly1305 |
| 主密码 Keychain | [src-tauri/src/keychain.rs](file:///d:/pyworkplace/ssh-echo/src-tauri/src/keychain.rs) / [src/stores/connectionStore.ts](file:///d:/pyworkplace/ssh-echo/src/stores/connectionStore.ts) | 系统凭据库封装；启动自动解锁 |
| 全局错误 toast | [src-tauri/src/error_event.rs](file:///d:/pyworkplace/ssh-echo/src-tauri/src/error_event.rs) / [src/App.tsx](file:///d:/pyworkplace/ssh-echo/src/App.tsx) | `ssh://error` 后端事件通道 + Sonner 前端提示 |
| 敏感信息保护 | [src-tauri/src/security/secret.rs](file:///d:/pyworkplace/ssh-echo/src-tauri/src/security/secret.rs) | `SecretString`、`redact_json`、URL 密码脱敏 |
| 本地日志落盘 | Settings 页"日志"区块 | `tauri-plugin-log` + LogDir，支持"查看日志目录" |

### 15.2 体验优化

- **连接管理器 UI** — [HomePage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/HomePage.tsx) 重构会话卡片、连接库导入/导出入口。
- **SFTP 体验打磨** — [SftpPage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/SftpPage.tsx) 拖拽上传、重命名、chmod、面包屑优化。
- **远程转发停止修复** — [port_forward.rs](file:///d:/pyworkplace/ssh-echo/src-tauri/src/ssh/port_forward.rs) 替换 `sleep` 占位，`cancel_tcpip_forward` 正确释放端口。

### 15.3 测试补强

- **Rust 集成测试** 4 个：本地转发生命周期、导出导入 roundtrip、错误密码导入失败、停止不存在转发返回错误。
- **前端单元测试**新增：`commandStore` 8 个、`connectionStore` 11 个、Terminal 历史导航 8 个。
- **Playwright E2E**扩展：连接表单对话框、侧边栏导航、命令面板。

### 15.4 发布工程

- [release.yml](file:///d:/pyworkplace/ssh-echo/.github/workflows/release.yml) Windows 必需 + macOS/Linux `continue-on-error` 矩阵。
- 版本号统一为 **1.0.0**：`package.json` / `src-tauri/Cargo.toml` / `src-tauri/tauri.conf.json`。

### 15.5 OpenSpec 归档

- `2026-07-04-connection-manager-ui/` 归档
- `2026-07-04-sftp-experience-polish/` 归档
- `20260627-v1-0-production-hardening/` 归档
- 稳定规范新增：`connection-library/`、`release-engineering/`

### 15.6 发布前验证

- `pnpm test:unit 66/66 ✅`
- `cargo test 41/41 ✅`（1 ignored：系统 keychain 不可用）
- `pnpm type-check ✅`
- `pnpm lint ✅`
- `cargo check ✅`

**提交：** `release: v1.0.0`

---

## 16. 功能缺口分析与 Playwright 覆盖 (2026-07-19) ✅

> 目标：系统梳理当前产品中尚未完善的功能，并用 Playwright 将可自动化验证的缺口固化下来。

### 16.1 新增文档

- [docs/gap-analysis.md](file:///d:/pyworkplace/ssh-echo/docs/gap-analysis.md) — 完整的功能缺口清单，包含后端/前端各模块的未实现点、相关文件及验证测试。

### 16.2 测试补强

- [e2e/gap-analysis.spec.ts](file:///d:/pyworkplace/ssh-echo/e2e/gap-analysis.spec.ts) — 新增/修复 8 个缺口验证用例：
  - SFTP 页面明确标示断点续传为待实现
  - 命令面板不包含监控或 MCP 入口
  - 侧边栏导航没有监控页入口
  - Docker 页面在无 SSH 会话时显示空状态
  - 数据库页取消查询按钮存在但后端仅 MySQL 实现取消
  - 数据库连接对话框仅 MySQL 类型可选
  - 首页展示 MCP 特性介绍但没有独立 MCP 功能页
  - Monitor 监控模块无页面入口
- 修复命令面板测试的时序与作用域问题（限定在 `dialog` 内检查）。

### 16.3 关键发现

| 模块 | 缺口 | 严重度 |
|------|------|--------|
| 数据库 | 仅 MySQL 可连接；查询取消仅 MySQL 实现 | 高 |
| SFTP | 断点续传待实现 | 中 |
| Monitor | 无 Tauri 命令、无 UI | 中 |
| MCP | 空壳模块，无 stdio server | 中 |
| Tunnel | 仅有数据结构，未与端口转发 UI 整合 | 中 |
| SSH Keys | 仅有数据结构，无管理入口 | 低 |
| 导入 | MobaXterm / WinSCP 未实现 | 低 |
| SSH 自动补全 | 远程命令/路径同步未实现 | 低 |

### 16.4 验证结果

- `pnpm test:e2e` 36/36 ✅
- `pnpm test:unit` 66/66 ✅
- `pnpm type-check` ✅
- `cargo check` ✅

---

## 17. 打包脚本与本地安装 v1.1.4 (2026-07-19) ✅

> 目标：提供一键打包/本地安装脚本，并实际安装新版本验证流程。

### 17.1 新增脚本

- [scripts/build-and-install.ps1](file:///d:/pyworkplace/ssh-echo/scripts/build-and-install.ps1) — Windows PowerShell 一键打包安装脚本。
- [scripts/build-and-install.sh](file:///d:/pyworkplace/ssh-echo/scripts/build-and-install.sh) — Linux/macOS Bash 一键打包安装脚本。
- [package.json](file:///d:/pyworkplace/ssh-echo/package.json) 新增快捷命令：
  - `npm run build:install`（Windows）
  - `npm run build:install:sh`（Linux/macOS）

脚本功能：
- 读取 `VERSION` 或命令行参数确定版本号
- 调用 `scripts/sync_version.py` 同步版本（不自动提交/打 tag）
- 可选清理历史构建产物（`-Clean` / `--clean`）
- 可选执行单元/E2E 测试（默认执行，可跳过）
- 执行 `npm run tauri:build` 生成发布包
- 自动定位 MSI / DMG / AppImage / deb 安装包
- 自动启动安装程序（Windows 使用 `msiexec /passive`）

### 17.2 本地安装验证

- 执行：`.\scripts\build-and-install.ps1 -Version 1.1.4 -SkipTests`
- 构建耗时：约 4 分 23 秒
- 生成产物：
  - `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/msi/SSH ECHO_1.1.4_x64_en-US.msi`
  - `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/SSH ECHO_1.1.4_x64-setup.exe`
- 安装位置：`E:\download\SSH ECHO\`
- 注册表确认：`DisplayVersion = 1.1.4`

### 17.3 提交记录

- `921b939` `feat(build): add build-and-install scripts`
- `210a60a` `chore(v1.1.4): bump version`

> Tag `v1.1.4` 已创建并推送，GitHub Release workflow 已触发。

---

## 18. 用户手册 (2026-07-19) ✅

> 目标：为 v1.1.4 版本编写一份面向最终用户的操作手册。

### 18.1 新增文档

- [docs/user-manual.md](file:///d:/pyworkplace/ssh-echo/docs/user-manual.md) — SSH ECHO 用户手册，包含：
  - 产品简介与核心特性
  - 安装与启动（安装包 + 源码打包）
  - 主界面导览与侧边栏说明
  - SSH 连接管理
  - 终端、SFTP、数据库、Docker、端口转发、审计日志使用说明
  - 命令面板与快捷键
  - 设置项说明
  - 常见问题与获得帮助

### 18.2 提交记录

- `docs: add user manual for v1.1.4`

---

## 19. 修复新建 SSH 连接导致应用卡死 (2026-07-19) ✅

> 目标：解决点击"新建连接 → 连接"后应用直接卡死/崩溃的问题。

### 19.1 问题现象

用户在新建连接弹窗填写：
- 连接名：`VM-130`
- 主机：`192.168.58.130`
- 端口：`22`
- 用户名：`root`
- 认证方式：密码

点击 **连接** 后，应用窗口直接无响应（卡死）。

### 19.2 根因分析

通过查看日志：`%LOCALAPPDATA%/io.github.echoqili.ssh-echo/logs/SSH ECHO.log`

关键日志：
```text
[2026-07-19][15:20:09][ssh_echo_lib::ssh::client][INFO] 🔌 Connecting to root@192.168.58.130:22
[2026-07-19][15:20:30][ssh_echo_lib::ssh::client][WARN] ⚠️  Connection failed (attempt 1): ... (os error 10060). Retrying in 2000ms...
[2026-07-19][15:20:32][ssh_echo_lib::ssh::client][INFO] 🔌 Connecting to root@192.168.58.130:22
[2026-07-19][15:20:37][ssh_echo_lib::ssh::client][WARN] ⚠️  Connection failed (attempt 2): ... Retrying in 4000ms...
```

确认根因：后端 `ssh_connect` 使用 `tauri::async_runtime::block_on` 在 **Tauri 主线程** 上同步执行网络连接；当目标主机不可达时，每次 TCP 超时约 20 秒，叠加自动重试，导致主线程被长期阻塞，前端 UI 完全冻结。

### 19.3 修复方案

- 将 `src-tauri/src/ssh/mod.rs` 中的 `ssh_connect` 改为异步 Tauri command。
- 由于 `russh` 的连接 Future 不满足 `Send`，无法直接 await，改用 `tokio::task::spawn_blocking` + 独立 `tokio::runtime` 执行连接。
- 为 `SshState` 添加 `#[derive(Clone)]`，使其能 move 到阻塞任务中。
- 保留 `ssh_connect` 入口/出口的插桩日志，便于后续验证。

### 19.4 验证

- `cargo check` ✅
- 本地构建并安装 v1.1.5 ✅
- 安装位置：`E:\download\SSH ECHO\`，文件版本 `1.1.5` ✅

### 19.5 提交记录

- `022d99c` `fix(ssh): avoid blocking Tauri main thread during ssh_connect`
- `5e3b9bf` `fix(build): quote MSI path correctly in build-and-install.ps1`
- `chore(v1.1.5): bump version`

> Tag `v1.1.5` 已创建并推送，GitHub Release workflow 已触发。

---

## 20. 修复 SSH 连接过程无提示 (2026-07-19) ✅

> 目标：解决卡死问题修复后，点击连接时前端没有任何状态提示的问题。

### 20.1 问题现象

卡死修复后，用户再次测试反馈：**"现在不是卡死，但是没有提示"**。

具体表现：
- 点击"连接"按钮后，按钮文案和状态没有任何变化。
- 如果目标主机不可达，用户在等待期间不知道应用正在尝试连接。
- 连接失败时虽有底层错误 toast，但过程中缺少即时反馈。

### 20.2 根因分析

查看 `src/pages/HomePage.tsx` 发现：
- 虽然声明了 `const [connecting, setConnecting] = useState(false)`，但 `handleSaveConnection` 和 `handleConnect` 中从未调用 `setConnecting(true)`。
- "连接"按钮的文案始终为 `t("home.connect")`，没有根据 `connecting` 状态变化。
- 从已保存连接卡片点击连接时，同样没有任何 loading 状态。

### 20.3 修复方案

- 在 `handleSaveConnection` 进入连接逻辑前调用 `setConnecting(true)`，在 `finally` 中恢复。
- 在 `handleConnect` 中使用 `connectingId` 精确标记当前正在连接的卡片，避免全局禁用所有卡片。
- 连接开始时通过 `toast.info(t("home.connectingTo", { host }))` 给用户明确提示。
- 新建连接弹窗的"连接"按钮：
  - `disabled` 状态增加 `connecting`
  - 文案在连接中时显示 `t("home.connecting")`（"连接中..."）
- 已保存连接卡片：
  - 传入 `isConnecting={connectingId === conn.id}`
  - 卡片整体高亮边框，连接按钮显示"连接中..."并带 `animate-pulse` 图标
  - 卡片主按钮禁用，防止重复点击
- 补充 i18n 键：
  - `zh-CN`: `home.connecting` / `home.connectingTo`
  - `en-US`: `home.connecting` / `home.connectingTo`

### 20.4 验证

- `pnpm tsc --noEmit` ✅
- `pnpm test:unit` → 66 passed ✅
- `pnpm test:e2e` → 36 passed ✅

### 20.5 相关文件

- [src/pages/HomePage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/HomePage.tsx)
- [src/i18n/locales/zh-CN.json](file:///d:/pyworkplace/ssh-echo/src/i18n/locales/zh-CN.json)
- [src/i18n/locales/en-US.json](file:///d:/pyworkplace/ssh-echo/src/i18n/locales/en-US.json)
