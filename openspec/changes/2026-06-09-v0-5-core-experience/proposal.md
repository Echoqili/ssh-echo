# v0.5 Core Experience

## Why

The v0.4 milestone delivered core SSH, SFTP, and database functionality, but the user experience is fragmented:

- **Three entry points scattered**: Terminal, SFTP, Database each require a separate page navigation
- **No global quick-switcher**: Power users must click through menus to find a host or recent page
- **No query book-marking**: Common SQL queries have to be re-typed or remembered
- **No data export**: Query results can only be eyeballed — not shared with teammates
- **Brittle connection loss**: When a database connection drops, the UI is stuck in an error state

These gaps are the #1 reason users bounce from a 1.0 to a 0.1 product. v0.5 is a focused push to close them.

## What Changes

- **A. Session card multi-action**: Each session card on the home page gets four direct entry buttons (Terminal / SFTP / Database / Docker) — one click to any function
- **B. SQL saved queries**: Users can save the current editor content under a name and recall it from a side panel. Queries are scoped per-connection with a "global" fallback
- **C. Global command palette (Cmd+K)**: Search across pages, sessions, and command history from any screen
- **D. SQL result export to CSV/JSON**: One-click export with proper escaping, via the native save dialog
- **E. Connection loss resilience**: When a DB operation fails with a connection error, auto-detect and prompt to reconnect

## Capabilities Affected

- **`ui-product`** — new requirements: Session Card Actions, Global Command Palette, SQL Saved Queries, Result Export
- **`persistence`** — new requirement: saved queries in localStorage with `persist` middleware
- **`database-management`** — new requirement: Connection Loss Resilience

No new capabilities introduced. No breaking changes to existing data formats.

## Impact

- **New files**:
  - `src/stores/savedQueryStore.ts` — Zustand store for saved queries
  - `src/components/CommandPalette/GlobalCommandPalette.tsx` — Cmd+K palette
- **Modified files**:
  - `src/pages/HomePage.tsx` — add `SessionCard` with 4 action buttons + delete
  - `src/pages/DatabasePage.tsx` — add saved queries button, side panel, CSV/JSON export, loss detection
  - `src/components/Layout/StatusBar.tsx` — add `Cmd+K` hint chip
  - `src/App.tsx` — mount `GlobalCommandPalette`
- **Dependencies**: reuses existing `zustand` + `@tauri-apps/plugin-dialog` + `@tauri-apps/plugin-fs` (all already in `package.json`)
- **Migration**: None. Saved-query store starts empty
