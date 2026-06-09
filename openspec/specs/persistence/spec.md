# Persistence Specification

## Purpose

Define what data is persisted, where, and how.

## Requirements

### Requirement: Local Storage Strategy

The system SHALL use `localStorage` (via Zustand `persist`) for non-sensitive UI state.

#### Scenario: What is persisted

- Theme preference
- Language preference
- Command history (≤ 500 entries, deduplicated by text, with frequency)
- Saved SQL queries (name + SQL + optional connId)
- Session metadata (host, port, user, lastActiveAt — NEVER password)
- Window state (size, position via `@tauri-apps/plugin-window-state`)

#### Scenario: What is NOT persisted

- SSH passwords
- Database passwords
- Private key contents
- Active session credentials

### Requirement: Database History (SQLite)

The system SHALL persist SQL execution history to a local SQLite database via Tauri.

#### Scenario: Record execution

- GIVEN a SQL query completes
- WHEN the result returns
- THEN the system SHALL write a row to `sql_history` with `{id, conn_id, sql, summary, execution_time_ms, executed_at, is_query, success, error, row_count}`

#### Scenario: FIFO limit

- GIVEN the `sql_history` table has 50+ rows for a connection
- WHEN a new row is inserted
- THEN the oldest row SHALL be removed (FIFO)

### Requirement: Settings Persistence

The system SHALL persist user preferences to disk in the Tauri app data directory.

#### Scenario: Settings file location

- The system SHALL write to `<app_data_dir>/settings.json`
- Where `<app_data_dir>` is `$XDG_CONFIG_HOME/ssh-echo/` on Linux, `~/Library/Application Support/ssh-echo/` on macOS, `%APPDATA%\ssh-echo\` on Windows

### Requirement: Data Migration

The system SHALL support forward-migration of persisted data when schema changes.

#### Scenario: Versioned settings

- GIVEN a settings file with `version: 1`
- WHEN the app starts with a build expecting `version: 2`
- THEN the system SHALL run the migration from v1 → v2
- AND write the new file with `version: 2`
