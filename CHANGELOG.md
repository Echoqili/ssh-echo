# Changelog

All notable changes to SSH ECHO will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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
