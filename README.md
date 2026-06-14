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
- 🧾 **Audit & recordings** — structured SSH/SFTP/database activity log plus terminal recording playback, deletion, JSON/asciicast export
- ⌨️ **Power user tools** — `Cmd+K` command palette, SQL bookmarks, CSV/JSON export
- 🌍 **i18n** — Chinese & English
- 📦 **Telemetry off by default** — optional Sentry reporting only runs after opt-in

### In progress

- Docker management via SSH
- MCP server integration for AI agents

## 📥 Install

### Pre-built binaries (recommended)

Download the latest release for your platform:
- 🪟 **Windows**: `ssh-echo-x.x.x-setup.exe`
- 🍎 **macOS**: `ssh-echo-x.x.x.dmg` (Universal: Intel + Apple Silicon)
- 🐧 **Linux**: `ssh-echo-x.x.x.AppImage` / `.deb` / `.rpm`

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
pnpm test:unit      # Vitest unit tests (29 tests, 0.5s)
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

```bash
pnpm test:unit        # Unit tests (vitest)
pnpm test             # Integration test (requires remote SSH host)
pnpm test:local       # Local integration test
```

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
