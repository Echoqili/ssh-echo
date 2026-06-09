# Project Context: SSH ECHO

> Fill in this file with project details. It is read by AI assistants to ground their work.

## Tech Stack

- **Frontend**: React 19 + TypeScript 5.6, Vite 5
- **Styling**: Tailwind CSS 3.4, `class-variance-authority`, `clsx`, `tailwind-merge`
- **State**: Zustand 5 (with `persist` middleware for localStorage)
- **Routing**: React Router 7
- **UI**: shadcn/ui-style components, Lucide React icons, Sonner toasts
- **i18n**: i18next + react-i18next (zh-CN, en-US)
- **Terminal**: xterm.js 5.5 + addons (fit, search, web-links, webgl)
- **Editor**: Monaco Editor 0.52
- **Desktop**: Tauri 2.1 (Rust backend, native windowing, plugin system)
- **SSH**: russh (async SSH client for Rust)
- **DB**: sqlx (async MySQL/PostgreSQL) with connection pooling
- **SFTP**: russh-sftp
- **Package manager**: pnpm >= 9
- **Node**: >= 20
- **Lint**: ESLint 9, Prettier 3

## Project Description

**SSH ECHO** is a lightweight, native SSH desktop client built with Tauri + React. Goal: be 10× smaller than electerm, 5× faster than Tabby, MIT-licensed, zero telemetry.

Positioning vs competitors:
- **vs Xshell**: open-source, free, no ads, cross-platform
- **vs electerm**: 10× smaller binary, 5× faster startup
- **vs Tabby**: no Electron, native experience

## Repository

- GitHub: <https://github.com/Echoqili/ssh-echo>
- License: MIT
- Current version: v0.1.0 (scaffold) + v0.4 in progress

## Code Conventions

- **File naming**: kebab-case for files (`saved-query-store.ts`), PascalCase for React components
- **Components**: function components, named exports, props interface inline
- **Stores**: one file per store, `useXxxStore` naming, prefer narrow selectors
- **Tauri commands**: snake_case on Rust side, camelCase in TS invoke
- **Error handling**: `Result<T, E>` in Rust, throw in TS, user-friendly toast
- **Comments**: Chinese allowed (项目主要中文沟通), English for code
- **Commits**: conventional commits (`feat:` / `fix:` / `docs:` / `refactor:` / `chore:`)

## Architecture

```
src/                  # React + TS frontend
  components/         # Reusable UI
  pages/              # Route pages
  stores/             # Zustand stores
  lib/                # Tauri bindings + utils
  i18n/               # Translations

src-tauri/src/        # Rust backend
  ssh/                # SSH client + session + history
  sftp/               # SFTP commands
  db/                 # MySQL/PG + tunnel + history
  docker/             # Docker exec
  tunnel/             # SSH port forwarding
  mcp/                # MCP server
  monitor/            # Process monitoring
  ...
```

## Build & Run

```bash
# Dev (Tauri window)
pnpm tauri:dev

# Type-check only
pnpm type-check

# Lint
pnpm lint

# Test (SSH reachability)
pnpm test 192.168.58.130 licco licco123

# Production build
pnpm tauri:build
```

## Domain Glossary

- **Session** — A persistent SSH connection identified by UUID
- **Shell** — A PTY-backed interactive terminal bound to a session
- **Tunnel** — SSH local/remote port forwarding
- **Snippet** — A reusable command template with `{placeholder}` substitution
- **Saved query** — A SQL query bookmarked by the user

## Security Posture

- Passwords: stored in memory only by default (TODO: keychain)
- Known hosts: TOFU (Trust On First Use) with `known_hosts` file
- Rate limiting: not enforced (MCP server concern, not desktop client)
- Audit log: optional, off by default

## Open Questions / TODO

- See `openspec/changes/` for in-flight work
- See `DEVLOG.md` for progress log
