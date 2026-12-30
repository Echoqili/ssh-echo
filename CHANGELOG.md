# Changelog

All notable changes to SSH ECHO will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.2.1] - Candidate 2026-12-30

### Added
- WebView2 `ProcessFailed` monitoring on Windows: detects Code Integrity Guard (CIG) integrity failures by reason code, `FailureSourceModulePath`, or `STATUS_INVALID_IMAGE_HASH` exit code, and surfaces an actionable notice (native dialog + system notification + persistent in-app banner with the blocked DLL path and `msedgewebview2.exe` exclusion guidance) instead of silently showing a blank window. Covers both English and Chinese.
- Offline investigation report documenting the WebView2 CIG blank-screen root cause and recommended exclusion handling (`docs/webview2-159-blank-screen-investigation.md`).

### Changed
- `scripts/sync_version.py` now also updates the `ssh-echo` package version in `src-tauri/Cargo.lock`, preventing `--locked` build failures after a version bump.

## [1.2.0] - Candidate 2026-12-27

### Added
- Built-in MCP security guardrails: command/path/remote-directory/server-binary policy engine with strict/balanced/relaxed levels, structured `Error::McpPolicy` IPC errors (`type`/`code`/`message`/`hint`/`hardBlock`), security audit logging for policy blocks and MCP tool/server lifecycle, and sanitized child-process environments with a minimal allowlist of inherited variables.
- MCP security settings panel and structured policy-block card in the UI (with confirmation before disabling `forbidRmCommands`), plus `mcp_get_security_config` / `mcp_update_security_config` / `mcp_evaluate_policy` IPC commands and English/Chinese translations.
- `windows_only` input on `ci.yml` and `release.yml` for Windows-only candidate builds while keeping the default three-platform matrix.

### Changed
- `AppConfig` / `McpSecurityConfig` persist atomically via `ConfigState::update`; `config_get` / `config_set` / `config_reset` are now registered and use camelCase with snake_case aliases for backwards compatibility.
- `oracle_integration` test gated behind `db-oracle` feature and built-in test credentials removed from integration tests, `package.json`, and `scripts/test-ssh.mjs`.

### Fixed
- `sqlite_connection_url` recognizes Windows drive-letter absolute paths on all platforms; `ssh_live` manages `ConfigState` directly instead of `Result<ConfigState>`; volume recovery script locates the `ssh_live` binary in both Cargo debug layouts and prints rejection logs on failure.
- Removed fixed Vite HMR port 1421 and aligned Playwright E2E to `127.0.0.1:1420 --strictPort`; scoped command-palette E2E assertion to `role="dialog"`.
- Frontend build runs before Rust native tests in CI so `tauri::generate_context!()` finds `../dist`.

## [1.1.6] - Candidate 2026-12-25

### Added
- Offline Chinese/English user guide in Settings, with expandable chapters (including navigation/command-palette, multi-source import, terminal history/links, file browsing, saved queries/export, tunnel verification, batch rollback, snippets, idle-disconnect recovery, and built-in MCP tool list), cross-chapter search box, keyboard shortcuts, and troubleshooting steps.
- **ER 视图** — 数据库页新增「数据 / ER」分段切换，仅 SQL 库（MySQL/PostgreSQL/Oscar/SQLite/Oracle）可用。后端 `db_get_er_schema` 单命令一次返回整库表结构（列名/类型/主键）与外键关系；前端纯自绘 SVG 画布（节点拖拽、滚轮以光标为锚点缩放、空白平移、FK 贝塞尔连线、适配/重置工具栏），不引入第三方图布局库。Oracle 与 NoSQL（Redis/MongoDB/InfluxDB）返回明确错误（非关系模型）。
- **终端多标签增强** — 标签支持拖拽重排（纯函数 `moveTab` 可单测）；新增键盘快捷键 `Ctrl/Cmd+Tab`（下一标签）、`Ctrl/Cmd+Shift+Tab`（上一标签）、`Ctrl/Cmd+1..9`（跳转第 N 个）、`Ctrl/Cmd+W`（关闭当前）、`Ctrl/Cmd+T`（新建连接），输入框聚焦时自动跳过以免劫持输入；中键点击关闭标签；右键菜单「关闭 / 关闭其他 / 关闭右侧」；关闭**已连接**会话前弹内联确认框，避免误关生产连接。
- Native Windows frontend/IPC SSH tests, remote transfer/authentication/stability checks, and isolated credential tests.
- Real TCP fault isolation, temporary Agent/remote ProxyJump acceptance, and configurable four-session soak with process sampling.
- Manual native three-platform candidate workflows, binary-size gate, checksums and tracked Cargo dependency lock.

### Fixed
- SFTP empty-file creation, committed progress, prefix-validated resume, pause/cancel ownership and stale session preflight.
- Permission changes now send only permission attributes, avoiding unintended truncation or ownership changes.
- Drain pending SFTP write responses and await file close after upload failure, preserving the SSH connection and the original error when the destination fills up.
- Terminal listener ordering, stale callbacks, hidden initial dimensions and normal tab instance preservation.
- Preserve terminal instances across split layouts and divider resizing; clean up drag listeners and document interaction styles on unmount/blur.
- ProxyJump routing/lifetime, strict hop parsing and failed reconnect cleanup/retry state.
- Enable native persistent credential backends and apply explicit host-key policy.
- Ignore local `.dbg/**` scratch directory in ESLint config and remove hardcoded test host credentials from `package.json` and `scripts/test-ssh.mjs`.

Candidate status and outstanding validation: `docs/releases/1.1.6.md`.

## [1.0.0] - 2026-07-04

### Added
- **Connection export/import** — encrypted JSON export/import with merge/replace modes
- **Master password keychain** — system keyring integration (Windows Credential Manager / macOS Keychain / Linux Secret Service) with "remember password" and auto-unlock on startup
- **Global error handling** — `ssh://error` backend event channel + frontend toast; all Tauri command errors surface via Sonner toasts
- **Sensitive data protection** — `security::secret` module with `SecretString`, `redact_json`, URL password redaction; `ConnectionConfig` Debug impl redacts passwords/passphrases
- **Remote forward fix** — replaced `sleep` placeholder with `Notify`-based shutdown; `cancel_tcpip_forward` called on stop; port release verified
- **Local log rotation** — `tauri-plugin-log` with `LogDir` target; "View Logs" button in Settings
- **Rust integration tests** — port forward lifecycle, connection crypto roundtrip, wrong-password import (4 tests)
- **Frontend unit tests** — `commandStore` (8 tests), `connectionStore` (11 tests), Terminal history navigation (8 tests)
- **Playwright E2E extension** — connection form dialog, sidebar navigation, command palette
- **Tauri release CI** — `.github/workflows/release.yml` with Windows (required) + macOS/Linux (continue-on-error) matrix

### Changed
- **PortForwardManager** — fixed use-of-moved-value errors in `start_local`/`start_dynamic` inner spawn tasks
- **error_event.rs** — removed broken `emit_error_from_manager` generic; fixed `timestamp` u128→u64 type mismatch
- **App.tsx** — added `ssh://error` event listener with toast display
- **Settings page** — added "日志" section with "查看日志目录" button

### Fixed
- S0: `emit_error_from_manager` generic constraint caused 10 compilation errors
- S0: `port_forward.rs` `start_local`/`start_dynamic` moved `rule_id`/`sid` into outer spawn then reused in inner spawn
- S0: `error_event.rs` `timestamp` field type mismatch (u128 vs u64)

## [0.6.0] - 2026-06-09

### Added
- **Global command palette** (Cmd/Ctrl+K) — navigate pages, sessions, history
- **SQL saved queries** — bookmark frequently-used queries per connection
- **SQL result export** — CSV (with escaping) and JSON
- **Session card multi-action** — one-click entry to Terminal/SFTP/DB/Docker
- **Connection loss resilience** — auto-detect and prompt reconnect
- **ErrorBoundary** — global render error fallback
- **Skeleton loading states** — animated placeholders during async loads
- **Telemetry interface** — pluggable error reporting (opt-in, zero by default)
- **Accessibility** — aria-labels, focus rings, dialog roles
- **Unit tests** — vitest, 29 tests, 4 suites (utils, stores, telemetry, ErrorBoundary)
- **CI pipeline** — GitHub Actions: type-check → lint → test → build
- **OpenSpec** — spec-driven development workflow (9 capability specs, 1 active change)

### Changed
- **HomePage** — session cards now show 4 action buttons
- **DatabasePage** — added Saved/History panels, export buttons
- **StatusBar** — added Cmd+K hint, aria-label
- **Sidebar** — aria-current for active route, focus rings

## [0.4.0] - 2026-06-08

### Added
- MySQL/MariaDB connection via sqlx with connection pool
- SSH tunnel support (reuse active SSH session for DB traffic)
- SQL history (SQLite-backed, FIFO 50 per connection)
- Database tree view (databases → tables → columns)
- SQL editor with Monaco + syntax highlighting
- Result table with virtualized scroll
- Docker Compose for local MySQL + seed scripts

## [0.3.0] - 2026-06-08

### Added
- SFTP browser with real data binding
- 6 SFTP commands: list/read/write/mkdir/remove
- Directory sorting, breadcrumb, file details panel
- Connection loss detection

## [0.1.0] - 2026-06-08

### Added
- Initial scaffold (Tauri 2 + React 19 + Vite)
- 6 routes (Home, Terminal, SFTP, Database, Docker, Settings)
- Layout (sidebar + status bar + header)
- i18n (zh-CN, en-US)
- Theme toggle (dark/light/auto)
- Command palette skeleton (placeholder)

---

[Unreleased]: https://github.com/Echoqili/ssh-echo/compare/v0.4.0...HEAD
[0.4.0]: https://github.com/Echoqili/ssh-echo/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/Echoqili/ssh-echo/compare/v0.1.0...v0.3.0
[0.1.0]: https://github.com/Echoqili/ssh-echo/releases/tag/v0.1.0
