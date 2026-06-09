# v0.1 Scaffold — Technical Design

## Technology Choices

- **Tauri 2.x** over Electron: 10× smaller binary, native window chrome
- **React 19** with hooks-only — no class components
- **Vite 5** — fastest dev server, native ESM
- **Zustand 5** for state — simpler than Redux, no provider hell
- **Tailwind 3.4** for styling — utility-first, no naming conventions
- **Lucide React** for icons — tree-shakable, no font loading

## Directory Layout

```
ssh-echo/
├── src/                # Frontend (React + TS)
│   ├── components/
│   │   ├── CommandPalette/
│   │   └── Layout/
│   ├── pages/
│   ├── stores/
│   ├── lib/
│   ├── i18n/
│   └── App.tsx
├── src-tauri/          # Backend (Rust)
│   ├── src/
│   │   ├── lib.rs
│   │   ├── main.rs
│   │   └── ssh/
│   ├── Cargo.toml
│   └── tauri.conf.json
├── package.json
├── tsconfig.json
├── vite.config.ts
└── tailwind.config.js
```

## Build Pipeline

- `pnpm dev` — Vite only (browser preview, no Tauri)
- `pnpm tauri:dev` — Vite + Tauri window
- `pnpm tauri:build` — production bundle
- `pnpm type-check` — tsc --noEmit
- `pnpm lint` — eslint
