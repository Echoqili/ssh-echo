# v0.4 MySQL + SSH Tunnel

## Why

Beyond basic terminal access, sysadmins need to inspect the databases on the hosts they manage. Most MySQL/PG servers are not directly exposed, requiring an SSH tunnel.

## What Changes

- Backend: sqlx-based DB connection management
  - `db_connect` / `db_disconnect`
  - `db_list_databases` / `db_list_tables` / `db_describe_table`
  - `db_execute_query`
  - `db_history_add` / `db_history_list` / `db_history_clear` (SQLite-backed)
- SSH tunnel support: leverage existing SSH session for port forwarding
- Frontend: `DatabasePage` with connection dialog, tree view, SQL editor (Monaco), result table, history panel
- MySQL CLI scripts (`db-seed.sh` / `db-seed.ps1`) for seeding demo data
- Docker Compose setup for local MySQL

## Capabilities Affected

- **`database-management`** — first implementation
- **`ssh-connection`** — tunnel integration

## Impact

- New: `src-tauri/src/db/` (5 modules)
- New: `src-tauri/src/db/history.rs` (SQLite)
- New: `src/pages/DatabasePage.tsx` (largest page in app)
- New: `docker-compose.yml`, `scripts/db-seed.*`, `scripts/setup-docker-mirrors.sh`
- New: `.gitattributes` for LF/CRLF handling
