# SSH ECHO

> Lightweight, native SSH desktop client — **10× smaller than electerm, 5× faster than Tabby**.

[![MIT License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/Echoqili/ssh-echo/actions/workflows/ci.yml/badge.svg)](https://github.com/Echoqili/ssh-echo/actions)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

Built with **Tauri 2** (Rust) + **React 19** + **TypeScript 5**. No Electron, telemetry off by default, no bloat.

## ✨ Features

### Available now

- 🚀 **Native desktop shell** — Tauri + xterm.js, no Electron runtime
- 🔐 **Secure SSH baseline** — password, public key, and SSH agent auth with TOFU host key verification
- 🖥️ **Full PTY shell** — xterm.js with search, web links, and WebGL rendering
- 📁 **SFTP files** — remote browsing, mkdir/delete, upload/download, and remote text editing
- 🗄️ **Database** — MySQL/MariaDB-compatible client with optional SSH tunnel and cancellable SQL execution
- 🐳 **Docker management** — list/start/stop/restart/remove containers and images via SSH
- 🔀 **Port forwarding** — local, remote, and dynamic SOCKS5 forwarding with proper cleanup
- 🔄 **Connection export/import** — encrypted JSON backup/restore with merge or replace modes
- 🔑 **Master password keychain** — system keyring integration with auto-unlock on startup
- 🛡️ **Security hardening** — sensitive field redaction in logs/errors, `SecretString` wrapper, URL password scrubbing
- 🚨 **Global error handling** — backend `ssh://error` event channel + frontend toast for all failures
- 🧾 **Audit & recordings** — structured SSH/SFTP/database activity log plus terminal recording playback, deletion, JSON/asciicast export
- ⌨️ **Power user tools** — `Cmd+K` command palette, SQL bookmarks, CSV/JSON export, fish-style inline history
- 📝 **Local logging** — daily-rotated log files with "View Logs" entry in Settings
- 🌍 **i18n** — Chinese & English
- 📦 **Telemetry off by default** — optional Sentry reporting only runs after opt-in

### In progress

- MCP server integration for AI agents

## 📥 Install

### Pre-built binaries (recommended)

Download the latest release from [GitHub Releases](https://github.com/Echoqili/ssh-echo/releases):
- 🪟 **Windows**: `ssh-echo_x.x.x_x64-setup.exe` / `.msi`
- 🍎 **macOS**: `.dmg` (Universal: Intel + Apple Silicon — experimental)
- 🐧 **Linux**: `.AppImage` / `.deb` (experimental)

### Build from source

**Prerequisites**: Node ≥ 20, pnpm ≥ 9, Rust ≥ 1.75, platform build tools (MSVC / Xcode / gcc)

```bash
git clone https://github.com/Echoqili/ssh-echo.git
cd ssh-echo
pnpm install
pnpm tauri:dev      # Run in dev mode
pnpm tauri:build    # Production build
```

## 🚀 Quick Start

1. Launch SSH ECHO
2. Click **+** on the home page to add a new connection
3. Enter host, port, username, and auth method (password / key / agent)
4. Click **Connect** → you land in a full PTY shell
5. From the home page, click the **Terminal** / **SFTP** / **Database** action buttons on any session card to jump to that function

### Keyboard shortcuts

| Shortcut | Action |
|----------|--------|
| `Cmd/Ctrl + K` | Open command palette |
| `Cmd/Ctrl + Enter` | Run SQL (in database editor) |
| `Cmd/Ctrl + S` | Save current SFTP file |
| `Esc` | Close dialog / palette |

## 🏗 Architecture

```
┌─────────────────────────────────────────────────┐
│  React 19 + TypeScript 5 (Vite)                 │  ← UI layer
│  - Pages, Components, Zustand stores            │
│  - xterm.js, Monaco, Tailwind, i18n             │
└────────────────┬────────────────────────────────┘
                 │  Tauri IPC (typed)
┌────────────────▼────────────────────────────────┐
│  Rust Backend (Tauri 2 + Tokio)                 │  ← Logic layer
│  - russh: SSH client + SFTP subsystem           │
│  - sqlx: MySQL/MariaDB-compatible connection    │
│  - MCP / Docker / monitor modules in progress   │
│  - SQL history and saved-query stores           │
│  - russh::Channel: port forwarding              │
└─────────────────────────────────────────────────┘
```

### Source layout

```
ssh-echo/
├── src/                  # Frontend
│   ├── components/        # Reusable UI
│   ├── pages/             # Route pages (Home/Terminal/SFTP/DB/Docker/Settings)
│   ├── stores/            # Zustand stores
│   ├── lib/               # Tauri bindings + utils + telemetry
│   ├── i18n/              # Translations
│   └── __tests__/         # Unit tests (vitest)
├── src-tauri/src/        # Rust backend
│   ├── ssh/               # SSH client + session + history
│   ├── sftp/              # SFTP commands
│   ├── db/                # Database + tunnel + history
│   ├── docker/            # Docker module (in progress)
│   ├── tunnel/            # Port forwarding
│   ├── mcp/               # MCP module (in progress)
│   ├── monitor/           # Process monitor module
│   └── ...
├── openspec/              # OpenSpec spec-driven development
│   ├── specs/             # Stable capability specs
│   ├── changes/           # In-flight changes
│   └── changes/archive/   # Archived changes
├── .github/workflows/     # CI pipelines
└── docs/                  # Screenshots, design notes
```

## 🛠 Development

```bash
pnpm dev            # Vite dev server (browser preview)
pnpm tauri:dev      # Tauri window with dev tools
pnpm type-check     # tsc --noEmit
pnpm lint           # ESLint
pnpm test:unit      # Vitest unit tests (66 tests, 9 suites)
pnpm test:unit:watch # Vitest in watch mode
pnpm coverage       # Generate coverage report
pnpm size:check     # Verify binary size budget
```

### Adding a feature (OpenSpec workflow)

1. Create `openspec/changes/<name>/`
2. Write `proposal.md` (Why / What)
3. Add spec deltas in `specs/<capability>/spec.md`
4. Write `design.md` (How)
5. Write `tasks.md` (checklist)
6. Implement, marking tasks `[x]` as you go
7. Move to `archive/` when done

See [openspec/README.md](openspec/README.md) for details.

## 🧪 Testing

Project changes, verification scope, and remaining work are tracked in
[项目改动与待办记录](docs/project-status.md).

```bash
# Frontend
pnpm test:unit        # Unit tests — vitest (66 tests)
pnpm test:unit:watch  # Watch mode
pnpm coverage         # Coverage report

# Backend (Rust)
cd src-tauri && cargo test          # Unit + integration tests (41 tests)
cd src-tauri && cargo clippy        # Lint

# E2E
pnpm test:e2e         # Playwright smoke tests

# Integration (requires SSH host)
pnpm test 192.168.58.130 user pass
```

The opt-in Rust live test runs the actual SSH command handlers in a windowless
Tauri app, including PTY output events, concurrent sessions, reconnect and cleanup.
Set `SSH_TEST_HOST`, `SSH_TEST_USER`, and `SSH_TEST_PASSWORD` in your environment
(optionally `SSH_TEST_PORT`), then run
`cargo test --manifest-path src-tauri/Cargo.toml --test ssh_live`.
Without `SSH_TEST_HOST`, this test reports a skip. It uses the application's
existing host-key verification and only executes read-only remote commands.

## 🤝 Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). All contributions welcome — please read the OpenSpec workflow first.

## 📄 License

MIT — see [LICENSE](LICENSE).

## 🌟 Acknowledgments

- [Tauri](https://tauri.app) — Native cross-platform desktop framework
- [russh](https://github.com/warp-tech/russh) — Async SSH client
- [xterm.js](https://xtermjs.org) — Terminal emulator
- [Monaco](https://microsoft.github.io/monaco-editor/) — Code editor
- [OpenSpec](https://github.com/Fission-AI/OpenSpec) — Spec-driven development

---

**Positioning**: vs Xshell (free, open) · vs electerm (smaller, faster) · vs Tabby (no Electron, native)


## Companion Project / 鐢熸€佸崗鍚宍n
- **[ssh-licco](https://github.com/Echoqili/ssh-licco)** 鈥?SSH MCP Server锛氭妸 SSH 杩滅▼鎿嶄綔灏佽鎴愭爣鍑?MCP 宸ュ叿锛屼緵 Claude Code / Cursor / Qoder 绛?AI 瀹㈡埛绔洿鎺ヨ皟鐢ㄣ€傚鏋滀綘鍙渶瑕佽交閲?MCP 鍚庣锛岀敤 `ssh-licco`锛涘鏋滈渶瑕佸甫缁堢銆丼FTP銆佹暟鎹簱鍜?Docker 绠＄悊鐨勬闈㈠鎴风锛岀敤鏈粨搴?`ssh-echo`銆俙n