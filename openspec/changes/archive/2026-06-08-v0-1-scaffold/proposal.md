# v0.1 Scaffold

## Why

The project needed a working baseline: a Tauri desktop shell with a React frontend, before any feature work.

## What Changes

- Tauri 2.1 project initialized with `pnpm create tauri-app`
- React 19 + TypeScript 5.6 + Vite 5
- Tailwind CSS 3.4 + PostCSS
- ESLint 9 + Prettier 3
- i18n (zh-CN, en-US) via i18next
- React Router 7 with 6 routes
- Layout: sidebar + status bar + header
- Theme toggle (dark/light) via Zustand
- Command palette skeleton (non-functional placeholder)
- HOME page with feature cards
- Empty stubs for: Terminal, SFTP, Database, Docker, Settings

## Capabilities Affected

- **`ui-product`** — initial routing and theme
- **`persistence`** — theme preference in localStorage

## Impact

- New project from `pnpm create tauri-app`
- Initial git commit `20891f2`
- ~30 source files
