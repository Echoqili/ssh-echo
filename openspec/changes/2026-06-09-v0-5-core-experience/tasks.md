# Tasks

## 1. Saved Query Store (P0)
- [x] 1.1 Create `src/stores/savedQueryStore.ts` with `add` / `update` / `remove` / `markUsed` / `byConn` methods
- [x] 1.2 Use `zustand/middleware/persist` for localStorage persistence
- [x] 1.3 Define `SavedQuery` interface (id, name, sql, connId?, tags?, createdAt, lastUsedAt?)

## 2. Database Page Integration (P0)
- [x] 2.1 Add "Save" button to the editor toolbar
- [x] 2.2 Add "Saved" toggle button to the top toolbar
- [x] 2.3 Implement `SavedPanel` component (right-side drawer, conditional)
- [x] 2.4 Wire `addSaved` / `removeSaved` / `markSavedUsed` actions
- [x] 2.5 Filter `visibleSaved` by `connId` priority (current conn first, then global)

## 3. Global Command Palette (P0)
- [x] 3.1 Create `src/components/CommandPalette/GlobalCommandPalette.tsx`
- [x] 3.2 Listen for `Cmd+K` / `Ctrl+K` global shortcut
- [x] 3.3 Source navigation items: Home, Terminal, SFTP, Database, Docker, Settings
- [x] 3.4 Source sessions from `sessionStore` (display name + host)
- [x] 3.5 Source command history from `commandStore` (top 10, most recent first)
- [x] 3.6 Implement fuzzy filter (label + sub)
- [x] 3.7 Implement keyboard nav (↑↓ / Enter / Esc)
- [x] 3.8 Mount the palette in `App.tsx`
- [x] 3.9 Add `Cmd+K` hint chip to `StatusBar`

## 4. Session Card Multi-Action (P0)
- [x] 4.1 Refactor home page card to use a `SessionCard` component
- [x] 4.2 Add 4 action buttons (Terminal / SFTP / Database / Docker)
- [x] 4.3 Show delete button on hover
- [x] 4.4 Handle "delete" with `confirm()`

## 5. Result Export (P0)
- [x] 5.1 Add `Download` import to DatabasePage
- [x] 5.2 Add `save` from `@tauri-apps/plugin-dialog` and `writeTextFile` from `plugin-fs`
- [x] 5.3 Implement `csvEscape` (quotes for `,` / `"` / newline; double `""` for embedded quotes)
- [x] 5.4 Implement `handleExport("csv")` — header + escaped rows
- [x] 5.5 Implement `handleExport("json")` — array of objects keyed by column name
- [x] 5.6 Add CSV / JSON buttons to result toolbar (only when `result.isQuery && rows.length > 0`)

## 6. Connection Loss Resilience (P1)
- [x] 6.1 Add `isConnectionLost(error: unknown): boolean` helper
- [x] 6.2 Add `handleConnectionLost()` that removes the connection from the pool
- [x] 6.3 Wire into `refreshDatabases` / `toggleDb` / `toggleTable` / `handleRun` catch blocks
- [x] 6.4 Show user-friendly toast: "Connection lost. Please reconnect."

## 7. Polish (P2)
- [x] 7.1 Add password show/hide toggle in connection dialog
- [x] 7.2 Auto-fill connection name as `{username}@{host}:{port}` if blank
- [x] 7.3 Replace placeholder SFTP page with real data binding

## 8. Verification (P0)
- [x] 8.1 `pnpm type-check` passes
- [x] 8.2 `pnpm lint` passes
- [x] 8.3 Manual smoke test plan documented in design.md
