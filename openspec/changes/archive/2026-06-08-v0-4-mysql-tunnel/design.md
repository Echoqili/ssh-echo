# v0.4 MySQL + SSH Tunnel — Design

## Connection Pool

`sqlx::MySqlPool` with `max_connections = 5`, `min_connections = 0`, `acquire_timeout = 8s`.

Pools keyed by `conn_id` (UUID). Removed from `DashMap` on disconnect.

## SSH Tunnel

Reuse the `russh` session already in the registry. Spawn a local listener on `127.0.0.1:<random_port>` and forward bytes between local socket and remote `host:port` via `russh::Channel`.

## History (SQLite)

Schema:
```sql
CREATE TABLE sql_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conn_id TEXT NOT NULL,
  sql TEXT NOT NULL,
  summary TEXT NOT NULL,
  execution_time_ms INTEGER NOT NULL,
  executed_at INTEGER NOT NULL,
  is_query INTEGER NOT NULL,
  success INTEGER NOT NULL,
  error TEXT,
  row_count INTEGER NOT NULL
);
CREATE INDEX idx_history_conn ON sql_history(conn_id, executed_at DESC);
```

FIFO cap: 50 entries per connection (oldest pruned on insert).

## Frontend Query Editor

- Monaco Editor with `sql` language
- Ctrl+Enter to execute
- Result table: virtualized scroll (windowed rendering for 10k+ rows)
- NULL rendered as italic gray "NULL"
- Errors in red bar above result
