# v0.5 Core Experience — Technical Design

## Context

v0.4 already has functional pages, but the user must manually chain clicks to do common tasks. v0.5 is a UX-tightening release with **zero backend changes** — all work is in the React layer.

## Goals

- Reduce average "open host → connect → do common task" clicks from ≥ 6 to ≤ 3
- Make frequently-used SQL reusable
- Make results shareable outside the app
- Make transient network failures recoverable without app restart

## Non-Goals

- Multi-tab terminal (deferred to v0.6)
- Connection profiles (deferred to v0.6)
- Cloud sync (out of scope for v0.5)

## Decisions

### Decision 1: Saved queries in `localStorage`, not SQLite

- **Why**: ≤ 200 queries × 2 KB ≈ 400 KB — well within localStorage quota
- **Trade-off**: Not portable across devices, but acceptable for v0.5
- **Migration path**: Easy to add a sync layer later

### Decision 2: Command palette uses `commandStore` + `sessionStore` for sources

- **Why**: Avoid duplicating state; the palette is a pure projection
- **Pattern**: Composite of three sources — navigation items, sessions, command history — filtered by query

### Decision 3: CSV export in the renderer, not Rust

- **Why**: Small data sizes (typical 100–10k rows), escaping is straightforward
- **Why not Rust**: Adds an `ipc` roundtrip with no perf benefit at this scale
- **Reuse**: Existing `@tauri-apps/plugin-dialog` `save()` for the file picker

### Decision 4: Connection loss detection via string match on error message

- **Why**: sqlx doesn't expose a typed `is_connection_lost()`; we sniff common patterns (`"connection"`, `"broken pipe"`, `"session not found"`)
- **Trade-off**: Imperfect — false positives are possible
- **Mitigation**: Only trigger user-visible action (toast) — never auto-anything destructive

## Component Sketches

```
HomePage
└─ SessionCard (per recent session)
   ├─ Info: name / user@host:port
   └─ Action row: [Terminal] [SFTP] [Database] [Docker]   [🗑 on hover]

DatabasePage
├─ Editor toolbar:  [Save ⭐]  [▶ Run]
├─ Top toolbar:     [Bookmark ▾]  [History ▾]   (both toggles)
├─ SavedPanel (right side, conditional)
│   └─ list of SavedQuery with name / 2-line preview / delete
└─ Result toolbar:  [⬇ CSV]  [⬇ JSON]   (only when result.isQuery)

App
└─ GlobalCommandPalette (mounted once)
   ├─ Source 1: navigation items (Home, Terminal, SFTP, ...)
   ├─ Source 2: sessions (from sessionStore)
   └─ Source 3: command history (from commandStore)
```

## Risks

- **R1**: `z-index` collision between the palette and a `sonner` toast. **Mitigation**: palette uses `z-50`, toasts use `z-40`
- **R2**: `localStorage` quota exceeded by users with massive saved-query lists. **Mitigation**: add a soft cap of 200 entries (drop oldest on insert)
- **R3**: CSV export of NULL values differs from `""` (empty string) — both render as empty cell. **Mitigation**: document in tool tip

## Testing

- Manual: walk through A→E in a single session on a remote VM
- Type-check: `pnpm type-check`
- Lint: `pnpm lint`
- End-to-end: `pnpm tauri:dev`, connect, exercise each path
