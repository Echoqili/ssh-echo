# Tasks

## 1. Project Init
- [x] 1.1 Run `pnpm create tauri-app` with React + TS template
- [x] 1.2 Configure `package.json` scripts (`dev`, `build`, `tauri:dev`, `tauri:build`)
- [x] 1.3 Configure `tsconfig.json` (strict, ESM, JSX react-jsx)
- [x] 1.4 Configure Vite + PostCSS + Tailwind

## 2. Routing & Layout
- [x] 2.1 Install react-router-dom v7
- [x] 2.2 Define 6 routes (Home, Terminal, SFTP, Database, Docker, Settings)
- [x] 2.3 Create Layout with Sidebar + Header + StatusBar
- [x] 2.4 Add navigation links with active state

## 3. State & i18n
- [x] 3.1 Set up Zustand stores (theme, session, command, i18n)
- [x] 3.2 Configure i18next with zh-CN + en-US bundles
- [x] 3.3 Add language toggle in settings stub

## 4. Initial Tauri Backend
- [x] 4.1 `lib.rs` with `ssh_*` command stubs
- [x] 4.2 `Cargo.toml` with `russh` + `tokio` dependencies
- [x] 4.3 Configure `tauri.conf.json` (window size, identifier, icon)
