# Tasks

## 1. Backend
- [x] 1.1 Set up `sqlx` with MySQL + connection pool
- [x] 1.2 `db_connect` / `db_disconnect`
- [x] 1.3 `db_list_databases` (information_schema.SCHEMATA)
- [x] 1.4 `db_list_tables` / `db_describe_table`
- [x] 1.5 `db_execute_query`
- [x] 1.6 SQLite-backed history (history.rs)
- [x] 1.7 SSH tunnel integration (reuse existing session)

## 2. Frontend
- [x] 2.1 Connection dialog (host/port/user/pass/dbname + tunnel toggle)
- [x] 2.2 Database tree view (db → tables → columns)
- [x] 2.3 Monaco SQL editor
- [x] 2.4 Result table (virtualized)
- [x] 2.5 History panel

## 3. DevOps
- [x] 3.1 `docker-compose.yml` for MySQL
- [x] 3.2 `scripts/db-seed.sh` (LF) / `db-seed.ps1` (CRLF)
- [x] 3.3 `.gitattributes` (text=auto eol=lf for shell, lf for Rust, crlf for ps1)
- [x] 3.4 `scripts/setup-docker-mirrors.sh` for China mirrors
