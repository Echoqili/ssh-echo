# 功能缺口分析 (Gap Analysis) — 当前真实状态

> 重写时间：2026-08-10
> 方法：基于 git 工作区**实际源码**静态扫描（非旧快照）
> 旧版（2026-07-19）已被当前代码证伪，本文档取代之。对应 Playwright 测试见
> [e2e/gap-analysis.spec.ts](file:///d:/pyworkplace/ssh-echo/e2e/gap-analysis.spec.ts)。

---

## 0. 旧版（2026-07-19）已被证伪的结论

| 旧版结论 | 真实状态 | 依据 |
|----------|----------|------|
| 1.1 数据库仅支持 MySQL | **错误**：已支持 MySQL/PostgreSQL/SQLite/Redis/MongoDB/InfluxDB/Oracle/Oscar 共 8 种 | `src-tauri/src/db/mod.rs` `DbPool` 枚举 + `create_pool` 分支 |
| 1.3 Monitor 仅有数据结构 | **错误**：`monitor` 已完整实现并接入命令与 `MonitorPage` | `monitor/mod.rs` + `src/pages/MonitorPage.tsx` |
| 1.4 MCP 为空壳 | **错误**：MCP 模块已实现（工具目录 + 内置工具真实分发 + 外部服务器生命周期） | `src-tauri/src/mcp/mod.rs` + `src/pages/McpPage.tsx` |
| 1.6 ssh_keys 仅有数据结构 | **错误**：密钥管理页与导入器已实现并接线 | `ssh_keys/mod.rs` + `src/pages/SshKeysPage.tsx` |
| 1.7 自动补全未实现 | **错误**：`autocomplete` 引擎 943 行，已通过 `ssh_autocomplete` 命令与前端 API 接线 | `ssh/autocomplete.rs` + `src/lib/tauri.ts` `autocomplete` |
| 2.1 SFTP 断点续传未实现 | **错误**：已支持分块上传/下载与断点续传 | `src/pages/SftpPage.tsx` `resumeUpload` / `readRange` / `writeRange` |

---

## 1. 后端模块现状

### 1.1 数据库：多库 + SQLite ✅ 已完成
- `DbPool` 为枚举，真实支持 **MySQL / PostgreSQL / Oscar / Redis / MongoDB / InfluxDB / Oracle / SQLite**。
- `create_pool` 对各类型有真实分支；`DbType::SQLite` 经 `sqlx::AnyPool` 接入（"`sqlite://` / `:memory:`"），类型映射已修复（`INTEGER→i64`、`REAL→f64`、`BLOB→utf8`）。
- 前端 `DatabasePage` dbType 下拉 8 个选项均可用；SQLite 校验已放宽（仅需 `database` 路径）。
- 相关文件：`src-tauri/src/db/mod.rs`

### 1.2 查询取消：MySQL/PG/Oscar 支持，NoSQL/SQLite 返回明确错误 ⚠️ 有意边界
- `db_cancel_query` 对 MySQL/PostgreSQL/Oscar 生成并执行取消命令；对 Redis/MongoDB/InfluxDB/Oracle/SQLite 返回明确 `Error::Database`（非崩溃）。
- 前端 `DatabasePage` 已对不支持取消的数据库类型（非 mysql/postgresql/oscar）**直接禁用取消按钮并给出 tooltip 提示**（`isCancelSupported`），将"有意边界"在 UI 上显式呈现，避免无效点击。
- 属有意边界，非功能缺陷；如需扩展需为 NoSQL 设计对应取消语义。

### 1.3 Monitor ✅ 已完成
- `monitor_collect_metrics` 等命令已注册，`MonitorPage` 提供指标展示与桌面告警。

### 1.4 MCP ✅ 已完成（已实现并接线）
- `mcp_list_tools` / `mcp_call_tool`（内置工具复用 `ssh_execute` / `sftp_list_dir` / `monitor_collect_metrics`）/ 外部服务器 `start/stop/status`。
- 注意：本轮迭代曾将 MCP 定为优先目标，后用户改向"多数据库"，但 MCP 代码已完整保留且通过全部校验，未删除。

### 1.5 SSH 隧道：`tunnel` 死壳已移除，功能由 `port_forward` 完整提供 ✅
- 旧 `tunnel/mod.rs` 仅为 16 行空壳（`register_commands` 从未被 `lib.rs` 调用），已于 2026-08-10 删除。
- 真实隧道能力由 `ssh/port_forward.rs` 实现：`start_local` / `start_remote` / `start_dynamic` / `stop` / `list`，并有 `RemoteForwardEvent` 状态回传；前端 `PortForwardPage.tsx`（357 行）。
- DB-over-SSH 隧道由 `db/tunnel.rs`（独立的 `db` 子模块）提供，与已删除的顶层 `tunnel` 模块无关。

### 1.6 SSH 密钥管理 ✅ 已完成
- 引用模式（仅记录元数据，不复制私钥本体）：`ssh_key_list` / `import` / `test` / `delete` 已接线，`SshKeysPage` 可用。

### 1.7 SSH 自动补全 ✅ 已完成
- `AutocompleteEngine`（`ssh/autocomplete.rs`，943 行）：历史、远程命令、远程路径补全。
- `ssh_autocomplete` 命令 + 前端 `src/lib/tauri.ts` `autocomplete` API 已接线。
- **远端命令同步补全（2026-08-10 第 30 轮）**：原 `ssh_sync_remote_commands` 仅为 TODO 空壳且未注册到 `generate_handler!`，现已实现——在会话上执行 `bash -c 'compgen -c'`（非 bash shell 自动降级），解析去重限长（≤2000）后写入引擎 `set_remote_commands`；命令已在 `lib.rs` 注册，并在 `HomePage` 两个连接入口 fire-and-forget 调用。新增纯函数 `parse_compgen_output` 及 2 个单测。

### 1.8 连接导入：MobaXterm / WinSCP 解析已实现 ✅（2026-08-10 第 28 轮）
- `import.rs` 已实现 OpenSSH config / DBeaver JSON / DataGrip XML / **MobaXterm INI** / **WinSCP INI** 五套解析器。
- 新增 `parse_mobaxterm_ini` / `try_import_mobaxterm`（扫描 `[MobaSSH]`/`[Bookmarks]`，正则提取 `ssh:`/`scp:`/`ssh(`/`scp(` 形式的 `user@host:port`，自动探测 `~/Documents/MobaXterm/MobaXterm.ini`）与 `parse_winscp_ini` / `try_import_winscp`（扫描 `[Sessions\名称]`，读 `HostName/UserName/PortNumber/FSProtocol`，仅导入 SSH 类，自动探测 `config_dir/WinSCP.ini`）。
- 两枚命令 `ssh_import_mobaxterm` / `ssh_import_winscp` 已注册；前端 `ImportMultiSourceDialog` 新增第 4/5 个扫描源，i18n 补 `importFromMobaxterm/Winscp`。密码一律不解码（留空由用户重输）。
- 相关文件：`src-tauri/src/import.rs`、`src-tauri/src/ssh/mod.rs`、`src/components/Home/ImportMultiSourceDialog.tsx`。

### 1.9 Docker ✅ 已完成
- `docker_list_containers` / `start` / `stop` / `restart` / `remove` / `logs` / `list_images` 等命令已注册，`DockerPage` 可用。

### 1.10 InfluxDB 2.x 元数据支持 ✅（2026-08-10 第 31 轮）
- 此前 `db_list_databases` / `db_list_tables` / `db_describe_table` 的 Influx 分支均走 1.x 的 InfluxQL（`SHOW DATABASES` / `SHOW MEASUREMENTS` / `SHOW FIELD KEYS`），遇到 2.x（配置了 token）会失败。
- 现已按 `InfluxConfig.token` 是否存在自动判定 1.x / 2.x（`InfluxClient::is_v2()`）：
  - **库列表**：2.x 走 `GET /api/v2/buckets`（新增 `list_buckets` + 纯函数 `parse_buckets_response`）。
  - **表（measurement）列表**：2.x 走 `GET /api/v2/measurements?bucket=`（新增 `list_measurements` + 纯函数 `parse_measurements_response`）。
  - **表结构描述**：2.x 走 Flux `schema.fieldKeys` / `schema.tagKeys`（新增 `run_flux_csv` 返回原始 CSV + 纯函数 `parse_schema_keys_csv` 兼容 Flux 注释头包裹），字段/标签映射复用共享辅助 `influx_series_to_columns`。
- 查询路径（`run_flux`）此前已实现，本轮补 `run_flux_csv` 复用。新增 6 个纯函数单测（buckets/measurements/schema-keys 解析）。
- 相关文件：`src-tauri/src/db/influx.rs`、`src-tauri/src/db/mod.rs`。

### 1.11 ER 视图：SQL 库专属自绘 SVG ✅ 已完成（2026-08-10 第 33 轮）
- 后端新增 `db_get_er_schema` 单一命令：一次返回整库 `tables`（含列名/类型/是否主键）与 `foreign_keys`（from/to 表列），避免 N+1 调用。
- 内省分支：MySQL/PostgreSQL/Oscar 走 `information_schema`；SQLite 走 `PRAGMA table_info` / `PRAGMA foreign_key_list`。Oracle 与 NoSQL（Redis/Mongo/Influx）返回明确 `Error::Database`（有意边界——非关系模型无 FK 概念）。
- 命令定义在 `db/er.rs` 子模块，故 `generate_handler!` 需注册为 `db::er::db_get_er_schema`（宏按文本路径派生辅助项）。
- 前端 `DatabasePage` 右侧面板新增「数据 / ER」分段控件：仅对支持类型（mysql/postgresql/oscar/sqlite/oracle）启用 ER 标签，不支持类型禁用并 tooltip `erNotSupportedForType`。
- `ErView` 容器负责四态：`erNoDatabase` → `erLoading` → `erLoadFailed`（catch 显示 error）→ `erEmpty`（无表）→ 成功渲染。
- `ErDiagram` 纯自绘 SVG（不引入 reactflow/d3/cytoscape，规避供应链风险）：网格瀑布流布局 + 节点拖拽 + 滚轮以光标为锚点缩放 + 空白拖拽平移 + FK 三次贝塞尔连线 + 工具栏（放大/缩小/适配/重置）。布局算法抽为纯函数 `computeLayout`（`erLayout.ts`）以满足 react-refresh lint。
- 新增 1 个 Rust 单测（SQLite `:memory:` + `max_connections(1)` 共享池验证表/列/FK 读取）、5 个 Vitest 用例（`computeLayout` 空/列数/对齐/自定义 options）、E2E mock 补 `db_get_er_schema`。
- 相关文件：`src-tauri/src/db/er.rs`、`src-tauri/src/db/mod.rs`、`src-tauri/src/lib.rs`、`src/lib/tauri.ts`、`src/components/Database/ErDiagram.tsx`、`src/components/Database/ErView.tsx`、`src/components/Database/erLayout.ts`、`src/pages/DatabasePage.tsx`、`src/i18n/locales/{zh-CN,en-US}.json`。

---

## 2. 前端页面/交互现状

### 2.1 SFTP 断点续传 ✅ 已完成
- 分块上传/下载 runner + `resumeUpload`，基于 `sftpApi.readRange` / `writeRange` 实现续传。

### 2.2 Docker / SFTP 空状态 ✅ 已处理
- 两页均通过 `sessionStore` 与 `sessionId` 路由参数消费会话；无会话时侧边栏提供连接入口。

### 2.3 端口转发状态同步 ✅ 已完成
- `PortForwardPage` 挂载即 `listPortForwards()`，并以 `setInterval(refresh, 3000)` 每 3 秒轮询 + 手动刷新按钮，状态与后端隧道生命周期实时绑定。

---

## 3. 真实剩余缺口（REMAINING）

| 缺口 | 类型 | 说明 | 优先级 |
|------|------|------|--------|
| R1 | 功能边界（已闭合） | `db_cancel_query` 对 SQLite / Redis / MongoDB / InfluxDB / Oracle 返回明确 `Error::Database`（非崩溃），前端对不支持的类型已禁用取消按钮并提示 | 已闭合（有意边界，查询执行本身正常，UI 已显式呈现） |

> **R2（MobaXterm/WinSCP 导入）已于 2026-08-10 第 28 轮完成**，见 1.8。
> **R3（NoSQL 库/表列表语义）经核查已实现**：默认 feature 启用 `db-redis`/`db-mongodb`/`db-influxdb`，`db_list_databases` / `db_list_tables` / `db_describe_table` 对 Redis/Mongo/Influx 均已有对应分支（InfluxDB 2.x 元数据支持已于 2026-08-10 第 31 轮补齐，见 1.10；仅 Oracle 仍受 `db-oracle` feature 门控，需 Oracle Instant Client 运行时）。故 R3 不再是缺口。

---

## 4. 验证结果（当前）

- `cargo test --lib`：**66 passed**（含新增 6 个 InfluxDB 2.x 解析器单测 + 1 个 er 模块 SQLite FK/列单测），1 ignored（keychain 需系统凭据库）
- `cargo test --lib ssh::autocomplete`：**13 passed**
- `pnpm test:unit`：**98 passed**（含 5 个 erLayout `computeLayout` 单测）
- `pnpm type-check`：✓
- `pnpm lint`：✓ 0 警告（`--max-warnings 0` CI 门禁通过）
- E2E：完整 `pnpm test:e2e` 于 2026-08-12 在普通环境跑通——**57 个用例 57 passed**（初始 3 个失败均为 e2e 用例自身的 Playwright strict-mode 选择器歧义，非应用缺陷，已全部修复，见第 32 轮）；本轮为 ER 视图补 `db_get_er_schema` mock（见 1.11）。
- 注：本沙箱 rustc 在 `--test` 并行编译时偶发 `STATUS_STACK_BUFFER_OVERRUN` 栈溢出崩溃；以 `RUST_MIN_STACK=134217728 cargo test --lib -j 1` 即可稳定通过（非代码错误）。沙箱 Chromium 不干净退出的问题本轮已通过 `timeout` + `tee` 落盘方式绕开，拿到真实测试结果。

---

## 5. 清理记录
- 2026-08-10：删除死壳模块 `src-tauri/src/tunnel/`（功能已被 `ssh/port_forward.rs` + `PortForwardPage` 完整覆盖），`lib.rs` 同步移除 `pub mod tunnel;` 声明；`cargo check --lib` 通过。
- 2026-08-10：重写本文档，纠正旧版 6 处已被代码证伪的结论。
- 2026-08-10：新增 ER 视图功能（见 1.11）——后端 `db_get_er_schema` + 前端自绘 SVG `ErDiagram`/`ErView` + `DatabasePage` 数据/ER 切换 + i18n + 门禁全绿（cargo 66 / vitest 98 / lint 0）。
