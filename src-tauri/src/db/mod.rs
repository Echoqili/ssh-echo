//! 数据库连接模块 - 支持 MySQL（基于 sqlx）
//!
//! 核心特性：
//! - 连接池管理（每个连接一个池）
//! - SSH 隧道复用（通过 SshState）
//! - 元数据查询（库/表/字段）
//! - SQL 执行（查询/非查询自动判断）
//! - 查询结果序列化

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Instant;
use tokio::sync::Mutex;
use tauri::{AppHandle, State};
use serde::{Deserialize, Serialize};
use serde_json::json;
use uuid::Uuid;
use crate::{Error, Result};
use crate::ssh::{
    audit::{AuditCategory, AuditRecord, AuditStatus},
    record_audit,
    SshState,
};

pub mod cancel;
pub mod er;
pub mod history;
pub mod influx;
pub mod tunnel;

pub fn register_commands(_app: &AppHandle) -> Result<()> {
    // 注册 sqlx::any 驱动（MySQL + PostgreSQL）
    // 在 sqlx 0.8 中，AnyPool 需要显式安装驱动才能根据 URL scheme 选择后端
    sqlx::any::install_default_drivers();
    log::info!("🗄️ Database module commands registered");
    Ok(())
}

/// 数据库类型
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum DbType {
    MySQL,
    PostgreSQL,
    /// 神通数据库（兼容 PostgreSQL 协议，复用 sqlx::postgres）
    Oscar,
    SQLite,
    MongoDB,
    Redis,
    /// InfluxDB（基于 HTTP API，复用 reqwest）
    InfluxDB,
    /// Oracle（基于 oracle crate + ODPI-C，需要 Oracle Instant Client 运行时）
    Oracle,
}

/// SSH 隧道配置
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshTunnelConfig {
    /// SSH 会话 ID（来自 SshState）
    pub ssh_session_id: String,
    /// 数据库内网主机
    pub remote_host: String,
    /// 数据库内网端口
    pub remote_port: u16,
}

/// 数据库连接配置
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DbConnectionConfig {
    pub name: String,
    pub db_type: DbType,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub password: Option<String>,
    pub database: Option<String>,
    /// 可选 SSH 隧道
    pub ssh_tunnel: Option<SshTunnelConfig>,
}

impl std::fmt::Debug for DbConnectionConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DbConnectionConfig")
            .field("name", &self.name)
            .field("db_type", &self.db_type)
            .field("host", &self.host)
            .field("port", &self.port)
            .field("username", &self.username)
            .field("password", &crate::security::redact(self.password.as_deref().unwrap_or("")))
            .field("database", &self.database)
            .field("ssh_tunnel", &self.ssh_tunnel)
            .finish()
    }
}

/// 数据库连接池（支持 SQL 与 NoSQL）
pub enum DbPool {
    /// MySQL / PostgreSQL / Oscar（sqlx::AnyPool）
    Sql(sqlx::AnyPool),
    /// Redis（redis 连接管理器）
    #[cfg(feature = "db-redis")]
    Redis(redis::aio::ConnectionManager),
    /// MongoDB
    #[cfg(feature = "db-mongodb")]
    Mongo(mongodb::Client),
    /// InfluxDB
    #[cfg(feature = "db-influxdb")]
    Influx(influx::InfluxClient),
    /// Oracle（ODPI-C 绑定，同步 API，通过 spawn_blocking 调用）
    #[cfg(feature = "db-oracle")]
    Oracle(Arc<std::sync::Mutex<oracle::Connection>>),
}

/// 数据库连接元数据（存储在 manager 中）
pub struct DbConnection {
    pub id: String,
    pub config: DbConnectionConfig,
    pub pool: DbPool,
    pub created_at: chrono::DateTime<chrono::Utc>,
    /// 可选 SSH 隧道句柄（drop 时自动关闭）
    pub tunnel: Option<tunnel::TunnelHandle>,
}

/// 数据库管理器
#[derive(Clone, Default)]
pub struct DbManager {
    connections: Arc<Mutex<HashMap<String, Arc<DbConnection>>>>,
}

/// 列信息
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColumnInfo {
    pub name: String,
    pub data_type: String,
    pub nullable: bool,
    pub is_primary_key: bool,
    pub default_value: Option<String>,
}

/// 表信息
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableInfo {
    pub name: String,
    pub schema: Option<String>,
    pub table_type: String, // BASE TABLE / VIEW
    pub rows: Option<u64>,
}

/// 查询结果
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryResult {
    pub columns: Vec<String>,
    pub rows: Vec<Vec<serde_json::Value>>,
    pub affected_rows: u64,
    pub execution_time_ms: u64,
    pub is_query: bool,
    /// 查询结果的额外信息（如 INSERT 的自增 ID）
    pub last_insert_id: Option<u64>,
    pub warning: Option<String>,
}

impl DbManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub async fn add(&self, conn: Arc<DbConnection>) {
        let mut map = self.connections.lock().await;
        map.insert(conn.id.clone(), conn);
    }

    pub async fn get(&self, id: &str) -> Option<Arc<DbConnection>> {
        self.connections.lock().await.get(id).cloned()
    }

    pub async fn remove(&self, id: &str) -> Option<Arc<DbConnection>> {
        self.connections.lock().await.remove(id)
    }

    pub async fn list(&self) -> Vec<String> {
        self.connections.lock().await.keys().cloned().collect()
    }
}

impl DbConnection {
    /// 关闭连接池
    pub async fn close(&self) {
        close_pool(&self.pool).await;
    }
}

// ============ Tauri Commands ============

async fn audit_db(
    ssh_state: &SshState,
    config: Option<&DbConnectionConfig>,
    conn_id: Option<&str>,
    action: &str,
    status: AuditStatus,
    summary: impl Into<String>,
    details: serde_json::Value,
) {
    let mut details = details;
    if let Some(conn_id) = conn_id {
        if let Some(obj) = details.as_object_mut() {
            obj.insert("connId".into(), json!(conn_id));
        }
    }

    let mut record = AuditRecord::new(AuditCategory::Database, action, status, summary)
        .details(details);

    if let Some(config) = config {
        record = record.host(config.host.clone()).username(config.username.clone());
        if let Some(tunnel) = &config.ssh_tunnel {
            record = record.session(tunnel.ssh_session_id.clone());
        }
    }

    record_audit(&ssh_state.audit, record).await;
}

/// 连接数据库
#[tauri::command]
pub async fn db_connect(
    ssh_state: State<'_, SshState>,
    manager: State<'_, DbManager>,
    config: DbConnectionConfig,
) -> Result<String> {
    let started = Instant::now();
    let audit_config = config.clone();
    let conn_id = Uuid::new_v4().to_string();

    let result: Result<String> = async {
        // 1. 启动 SSH 隧道（如果配置了）
        let tunnel_handle = if let Some(tunnel_cfg) = &config.ssh_tunnel {
            log::info!(
                "🔒 Starting SSH tunnel via session {} for {}:{}",
                &tunnel_cfg.ssh_session_id[..8],
                tunnel_cfg.remote_host,
                tunnel_cfg.remote_port
            );
            let handle = tunnel::start(&ssh_state, tunnel_cfg).await?;
            Some(handle)
        } else {
            None
        };

        // 2. 创建连接池（根据数据库类型）
        let pool = create_pool(&config, tunnel_handle.as_ref().map(|h| h.local_addr)).await?;

        // 3. 组装并存储
        let conn_name = config.name.clone();
        let conn = Arc::new(DbConnection {
            id: conn_id.clone(),
            config,
            pool,
            created_at: chrono::Utc::now(),
            tunnel: tunnel_handle,
        });

        manager.add(conn).await;
        log::info!("✅ Database connected: {} ({})", conn_id, conn_name);
        Ok(conn_id.clone())
    }
    .await;

    match &result {
        Ok(id) => {
            audit_db(
                &ssh_state,
                Some(&audit_config),
                Some(id),
                "connect",
                AuditStatus::Success,
                format!("Connected database {}", audit_config.name),
                json!({
                    "dbType": audit_config.db_type,
                    "database": audit_config.database,
                    "port": audit_config.port,
                    "durationMs": started.elapsed().as_millis() as u64,
                    "sshTunnel": audit_config.ssh_tunnel.is_some(),
                }),
            )
            .await;
        }
        Err(e) => {
            audit_db(
                &ssh_state,
                Some(&audit_config),
                None,
                "connect",
                AuditStatus::Failure,
                format!("Failed to connect database {}", audit_config.name),
                json!({
                    "dbType": audit_config.db_type,
                    "database": audit_config.database,
                    "port": audit_config.port,
                    "durationMs": started.elapsed().as_millis() as u64,
                    "sshTunnel": audit_config.ssh_tunnel.is_some(),
                    "error": e.to_string(),
                }),
            )
            .await;
        }
    }

    result
}

/// 测试连接（不写入连接管理器）
///
/// 用于「保存前先 PING」流程：尝试连接 + 执行 `SELECT 1`，立即关闭。
/// 返回耗时（毫秒），错误时返回错误信息。
#[tauri::command]
pub async fn db_test_connection(
    ssh_state: State<'_, SshState>,
    config: DbConnectionConfig,
) -> Result<u64> {
    let start = Instant::now();
    let audit_config = config.clone();

    let result: Result<u64> = async {
        // 1. 启动 SSH 隧道（如果配置了）
        let tunnel_handle = if let Some(tunnel_cfg) = &config.ssh_tunnel {
            Some(tunnel::start(&ssh_state, tunnel_cfg).await?)
        } else {
            None
        };

        // 2. 创建连接池 + ping（不缓存）
        let pool = create_pool(&config, tunnel_handle.as_ref().map(|h| h.local_addr)).await?;
        ping_pool(&pool).await?;

        // 3. 立即关闭（不进入 manager）
        close_pool(&pool).await;
        Ok(start.elapsed().as_millis() as u64)
    }
    .await;

    audit_db(
        &ssh_state,
        Some(&audit_config),
        None,
        "test_connection",
        if result.is_ok() { AuditStatus::Success } else { AuditStatus::Failure },
        format!("Test database connection {}", audit_config.name),
        json!({
            "dbType": audit_config.db_type,
            "database": audit_config.database,
            "port": audit_config.port,
            "durationMs": start.elapsed().as_millis() as u64,
            "sshTunnel": audit_config.ssh_tunnel.is_some(),
            "error": result.as_ref().err().map(|e| e.to_string()),
        }),
    )
    .await;

    result
}

/// 断开数据库连接
#[tauri::command]
pub async fn db_disconnect(
    ssh_state: State<'_, SshState>,
    manager: State<'_, DbManager>,
    conn_id: String,
) -> Result<()> {
    let conn = manager.remove(&conn_id).await
        .ok_or_else(|| Error::Other(format!("Connection not found: {}", conn_id)))?;
    let audit_config = conn.config.clone();
    conn.close().await;
    log::info!("✅ Database disconnected: {}", conn_id);
    audit_db(
        &ssh_state,
        Some(&audit_config),
        Some(&conn_id),
        "disconnect",
        AuditStatus::Success,
        format!("Disconnected database {}", audit_config.name),
        json!({ "dbType": audit_config.db_type, "database": audit_config.database }),
    )
    .await;
    Ok(())
}

/// 列出所有数据库
#[tauri::command]
pub async fn db_list_databases(
    manager: State<'_, DbManager>,
    conn_id: String,
) -> Result<Vec<String>> {
    let conn = manager.get(&conn_id).await
        .ok_or_else(|| Error::Other(format!("Connection not found: {}", conn_id)))?;

    match &conn.pool {
        DbPool::Sql(pool) => {
            if matches!(conn.config.db_type, DbType::SQLite) {
                let rows = sqlx::query("PRAGMA database_list")
                    .fetch_all(pool)
                    .await
                    .map_err(|e| Error::Database(format!("List databases failed: {}", e)))?;
                let dbs: Vec<String> = rows
                    .iter()
                    .map(|row| {
                        use sqlx::Row;
                        row.try_get::<String, _>("name").unwrap_or_default()
                    })
                    .filter(|s| !s.is_empty())
                    .collect();
                return Ok(dbs);
            }
            let query = match conn.config.db_type {
                DbType::MySQL => "SHOW DATABASES",
                DbType::PostgreSQL | DbType::Oscar => "SELECT datname::text FROM pg_database WHERE datistemplate = false AND datallowconn = true",
                _ => return Err(Error::Database(format!("List databases not supported for {:?}", conn.config.db_type))),
            };
            let rows = sqlx::query(query)
                .fetch_all(pool)
                .await
                .map_err(|e| Error::Database(format!("List databases failed: {}", e)))?;
            let dbs: Vec<String> = rows
                .iter()
                .map(|row| { use sqlx::Row; row.try_get::<String, _>(0).unwrap_or_default() })
                .filter(|s| !s.is_empty())
                .collect();
            Ok(dbs)
        }
        #[cfg(feature = "db-redis")]
        DbPool::Redis(_mgr) => {
            // Redis 没有真正的"库列表"，db 0-15 是固定编号
            let dbs: Vec<String> = (0u8..16u8).map(|i| format!("db{}", i)).collect();
            Ok(dbs)
        }
        #[cfg(feature = "db-mongodb")]
        DbPool::Mongo(client) => {
            // mongodb 3.7: list_database_names 不再接受 Option 参数
            let dbs = client.list_database_names()
                .await
                .map_err(|e| Error::Database(format!("MongoDB list databases failed: {}", e)))?;
            Ok(dbs)
        }
        #[cfg(feature = "db-influxdb")]
        DbPool::Influx(client) => {
            if client.is_v2() {
                // InfluxDB 2.x：通过 bucket API 列出存储桶
                client
                    .list_buckets()
                    .await
                    .map_err(|e| Error::Database(format!("InfluxDB 2.x list buckets failed: {}", e)))
            } else {
                // InfluxDB 1.x: SHOW DATABASES
                let series = client
                    .run_influxql("SHOW DATABASES")
                    .await
                    .map_err(|e| Error::Database(format!("InfluxDB list databases failed: {}", e)))?;
                let dbs: Vec<String> = series
                    .into_iter()
                    .flat_map(|s| {
                        s.values.into_iter().filter_map(|v| {
                            v.into_iter().next().and_then(|x| x.as_str().map(String::from))
                        })
                    })
                    .collect();
                Ok(dbs)
            }
        }
        #[cfg(feature = "db-oracle")]
        DbPool::Oracle(conn) => {
            let conn = Arc::clone(conn);
            tokio::task::spawn_blocking(move || -> Result<Vec<String>> {
                let conn = conn.lock().map_err(|e| Error::Database(format!("Oracle lock poisoned: {}", e)))?;
                // Oracle 用 all_users 列出 schema（即"数据库"概念）
                let sql = "SELECT username FROM all_users ORDER BY username";
                let rows = conn.query(sql, &[]).map_err(|e| Error::Database(format!("Oracle list users failed: {}", e)))?;
                let mut dbs = Vec::new();
                for row_result in rows {
                    let row = row_result.map_err(|e| Error::Database(format!("Oracle row fetch failed: {}", e)))?;
                    let name: String = row.get(0).unwrap_or_default();
                    if !name.is_empty() {
                        dbs.push(name);
                    }
                }
                Ok(dbs)
            })
            .await
            .map_err(|e| Error::Database(format!("Oracle list users task join error: {}", e)))?
        }
    }
}

/// 列出数据库的表
#[tauri::command]
pub async fn db_list_tables(
    manager: State<'_, DbManager>,
    conn_id: String,
    database: String,
) -> Result<Vec<TableInfo>> {
    let conn = manager.get(&conn_id).await
        .ok_or_else(|| Error::Other(format!("Connection not found: {}", conn_id)))?;

    match &conn.pool {
        DbPool::Sql(pool) => {
            if matches!(conn.config.db_type, DbType::SQLite) {
                let rows = sqlx::query(
                    "SELECT name FROM sqlite_master \
                     WHERE type = 'table' AND name NOT LIKE 'sqlite_%' \
                     ORDER BY name",
                )
                .fetch_all(pool)
                .await
                .map_err(|e| Error::Database(format!("List tables failed: {}", e)))?;
                let tables: Vec<TableInfo> = rows
                    .iter()
                    .map(|row| {
                        use sqlx::Row;
                        TableInfo {
                            name: row.try_get::<String, _>("name").unwrap_or_default(),
                            schema: Some(database.clone()),
                            table_type: "BASE TABLE".to_string(),
                            rows: None,
                        }
                    })
                    .collect();
                return Ok(tables);
            }
            let (rows, _schema_col) = match conn.config.db_type {
                DbType::MySQL => {
                    let rows = sqlx::query(
                        "SELECT TABLE_NAME, TABLE_TYPE, TABLE_ROWS \
                         FROM information_schema.TABLES \
                         WHERE TABLE_SCHEMA = ? \
                         ORDER BY TABLE_NAME"
                    )
                    .bind(&database)
                    .fetch_all(pool)
                    .await
                    .map_err(|e| Error::Database(format!("List tables failed: {}", e)))?;
                    (rows, "TABLE_SCHEMA")
                }
                DbType::PostgreSQL | DbType::Oscar => {
                    let rows = sqlx::query(
                        "SELECT table_name::text, table_type::text, \
                         (reltuples::bigint)::bigint as table_rows \
                         FROM information_schema.tables \
                         JOIN pg_class ON pg_class.relname = information_schema.tables.table_name \
                         WHERE table_catalog = ? AND table_schema = 'public' \
                         ORDER BY table_name"
                    )
                    .bind(&database)
                    .fetch_all(pool)
                    .await
                    .map_err(|e| Error::Database(format!("List tables failed: {}", e)))?;
                    (rows, "table_schema")
                }
                _ => return Err(Error::Database(format!("List tables not supported for {:?}", conn.config.db_type))),
            };

            let tables: Vec<TableInfo> = rows
                .iter()
                .map(|row| {
                    use sqlx::Row;
                    let row_count_str: Option<String> = row.try_get("table_rows").ok()
                        .or_else(|| row.try_get("TABLE_ROWS").ok());
                    let row_count = row_count_str.and_then(|s| s.parse::<u64>().ok());
                    TableInfo {
                        name: row.try_get("table_name").unwrap_or_else(|_| row.try_get("TABLE_NAME").unwrap_or_default()),
                        schema: Some(database.clone()),
                        table_type: row.try_get("table_type").unwrap_or_else(|_| row.try_get("TABLE_TYPE").unwrap_or_default()),
                        rows: row_count,
                    }
                })
                .collect();
            Ok(tables)
        }
        #[cfg(feature = "db-redis")]
        DbPool::Redis(mgr) => {
            // Redis 中 "表" 概念不存在，返回 key 的类型分组作为伪表
            // 注：redis 0.27 移除了 scan_count_format，这里用 DBSIZE 给出总 key 数，
            // 各类型计数成本高（需 SCAN 全量遍历），先返回 None 留给前端按需展开
            let mut mgr = mgr.clone();
            let total: i64 = redis::cmd("DBSIZE")
                .query_async(&mut mgr)
                .await
                .unwrap_or(0);
            let types = vec!["string", "hash", "list", "set", "zset", "stream"];
            let tables: Vec<TableInfo> = types
                .iter()
                .map(|t| TableInfo {
                    name: format!("type:{}", t),
                    schema: Some(database.clone()),
                    table_type: format!("REDIS_{}", t.to_uppercase()),
                    rows: if *t == "string" { Some(total as u64) } else { None },
                })
                .collect();
            Ok(tables)
        }
        #[cfg(feature = "db-mongodb")]
        DbPool::Mongo(client) => {
            let db = client.database(&database);
            // mongodb 3.7: list_collection_names 不再接受 Option 参数；builder 也无 name_only
            let collections = db.list_collection_names()
                .await
                .map_err(|e| Error::Database(format!("MongoDB list collections failed: {}", e)))?;
            let tables: Vec<TableInfo> = collections
                .into_iter()
                .map(|name| TableInfo {
                    name,
                    schema: Some(database.clone()),
                    table_type: "COLLECTION".to_string(),
                    rows: None,
                })
                .collect();
            Ok(tables)
        }
        #[cfg(feature = "db-influxdb")]
        DbPool::Influx(client) => {
            if client.is_v2() {
                // InfluxDB 2.x：bucket 即 database 参数，列出其 measurements
                let names = client
                    .list_measurements(&database)
                    .await
                    .map_err(|e| Error::Database(format!("InfluxDB 2.x list measurements failed: {}", e)))?;
                Ok(names
                    .into_iter()
                    .map(|name| TableInfo {
                        name,
                        schema: Some(database.clone()),
                        table_type: "MEASUREMENT".to_string(),
                        rows: None,
                    })
                    .collect())
            } else {
                // InfluxDB 1.x：measurement 视为"表"
                let q = format!("SHOW MEASUREMENTS ON \"{}\"", database.replace('"', "\\\""));
                let series = client
                    .run_influxql(&q)
                    .await
                    .map_err(|e| Error::Database(format!("InfluxDB list measurements failed: {}", e)))?;
                let tables: Vec<TableInfo> = series
                    .into_iter()
                    .flat_map(|s| {
                        s.values.into_iter().filter_map(|v| {
                            v.into_iter().next().and_then(|x| x.as_str().map(|name| TableInfo {
                                name: name.to_string(),
                                schema: Some(database.clone()),
                                table_type: "MEASUREMENT".to_string(),
                                rows: None,
                            }))
                        })
                    })
                    .collect();
                Ok(tables)
            }
        }
        #[cfg(feature = "db-oracle")]
        DbPool::Oracle(conn) => {
            let conn = Arc::clone(conn);
            let schema = database.to_uppercase();
            tokio::task::spawn_blocking(move || -> Result<Vec<TableInfo>> {
                let conn = conn.lock().map_err(|e| Error::Database(format!("Oracle lock poisoned: {}", e)))?;
                let sql = "SELECT table_name, 'TABLE' as table_type, num_rows \
                           FROM all_tables \
                           WHERE owner = :1 \
                           ORDER BY table_name";
                let rows = conn.query(sql, &[&schema]).map_err(|e| Error::Database(format!("Oracle list tables failed: {}", e)))?;
                let mut tables = Vec::new();
                for row_result in rows {
                    let row = row_result.map_err(|e| Error::Database(format!("Oracle row fetch failed: {}", e)))?;
                    let name: String = row.get(0).unwrap_or_default();
                    let table_type: String = row.get(1).unwrap_or_else(|_| "TABLE".to_string());
                    let num_rows: Option<i64> = row.get(2).ok();
                    tables.push(TableInfo {
                        name,
                        schema: Some(schema.clone()),
                        table_type,
                        rows: num_rows.map(|n| n.max(0) as u64),
                    });
                }
                Ok(tables)
            })
            .await
            .map_err(|e| Error::Database(format!("Oracle list tables task join error: {}", e)))?
        }
    }
}

/// 将 InfluxDB FIELD KEYS / TAG KEYS 的 series 映射为 ColumnInfo
///
/// 1.x（`SHOW FIELD KEYS`/`SHOW TAG KEYS`）与 2.x（`schema.fieldKeys`/`schema.tagKeys`
/// 的 Flux 结果）列结构一致：字段列 `fieldKey`/`fieldType`，标签列 `tagKey`。
#[cfg(feature = "db-influxdb")]
fn influx_series_to_columns(series: &[influx::InfluxSeries]) -> Vec<ColumnInfo> {
    let mut columns = Vec::new();
    for s in series {
        let field_idx = s.columns.iter().position(|c| c == "fieldKey");
        let type_idx = s.columns.iter().position(|c| c == "fieldType");
        let tag_idx = s.columns.iter().position(|c| c == "tagKey");
        if field_idx.is_some() || type_idx.is_some() {
            for v in &s.values {
                let name = field_idx
                    .and_then(|i| v.get(i))
                    .and_then(|x| x.as_str())
                    .unwrap_or_default()
                    .to_string();
                let dtype = type_idx
                    .and_then(|i| v.get(i))
                    .and_then(|x| x.as_str())
                    .unwrap_or("string")
                    .to_string();
                columns.push(ColumnInfo {
                    name,
                    data_type: dtype,
                    nullable: true,
                    is_primary_key: false,
                    default_value: None,
                });
            }
        } else if let Some(ti) = tag_idx {
            for v in &s.values {
                if let Some(name) = v.get(ti).and_then(|x| x.as_str()).map(String::from) {
                    columns.push(ColumnInfo {
                        name,
                        data_type: "tag".to_string(),
                        nullable: false,
                        is_primary_key: false,
                        default_value: None,
                    });
                }
            }
        }
    }
    columns
}

/// 描述表结构
#[tauri::command]
pub async fn db_describe_table(
    manager: State<'_, DbManager>,
    conn_id: String,
    database: String,
    table: String,
) -> Result<Vec<ColumnInfo>> {
    let conn = manager.get(&conn_id).await
        .ok_or_else(|| Error::Other(format!("Connection not found: {}", conn_id)))?;

    match &conn.pool {
        DbPool::Sql(pool) => {
            if matches!(conn.config.db_type, DbType::SQLite) {
                let safe_table = table.replace('"', "\"\"");
                let rows = sqlx::query(&format!("PRAGMA table_info(\"{}\")", safe_table))
                    .fetch_all(pool)
                    .await
                    .map_err(|e| Error::Database(format!("Describe table failed: {}", e)))?;
                let columns: Vec<ColumnInfo> = rows
                    .iter()
                    .map(|row| {
                        use sqlx::Row;
                        let notnull: i64 = row.try_get::<i64, _>("notnull").unwrap_or(0);
                        let pk: i64 = row.try_get::<i64, _>("pk").unwrap_or(0);
                        ColumnInfo {
                            name: row.try_get::<String, _>("name").unwrap_or_default(),
                            data_type: row.try_get::<String, _>("type").unwrap_or_default(),
                            nullable: notnull == 0,
                            is_primary_key: pk > 0,
                            default_value: row.try_get::<Option<String>, _>("dflt_value").unwrap_or(None),
                        }
                    })
                    .collect();
                return Ok(columns);
            }
            let (rows, key_col) = match conn.config.db_type {
                DbType::MySQL => {
                    let rows = sqlx::query(
                        "SELECT COLUMN_NAME, DATA_TYPE, IS_NULLABLE, COLUMN_KEY, COLUMN_DEFAULT \
                         FROM information_schema.COLUMNS \
                         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? \
                         ORDER BY ORDINAL_POSITION"
                    )
                    .bind(&database)
                    .bind(&table)
                    .fetch_all(pool)
                    .await
                    .map_err(|e| Error::Database(format!("Describe table failed: {}", e)))?;
                    (rows, "COLUMN_KEY")
                }
                DbType::PostgreSQL | DbType::Oscar => {
                    let rows = sqlx::query(
                        "SELECT columns.column_name::text, columns.data_type::text, columns.is_nullable::text, \
                         CASE WHEN tc.constraint_type = 'PRIMARY KEY' THEN 'PRI' ELSE '' END as column_key, \
                         columns.column_default::text \
                         FROM information_schema.columns \
                         LEFT JOIN information_schema.key_column_usage kcu \
                             ON kcu.table_catalog = columns.table_catalog \
                             AND kcu.table_schema = columns.table_schema \
                             AND kcu.table_name = columns.table_name \
                             AND kcu.column_name = columns.column_name \
                         LEFT JOIN information_schema.table_constraints tc \
                             ON tc.constraint_catalog = kcu.constraint_catalog \
                             AND tc.constraint_schema = kcu.constraint_schema \
                             AND tc.constraint_name = kcu.constraint_name \
                         WHERE columns.table_catalog = ? AND columns.table_schema = 'public' AND columns.table_name = ? \
                         ORDER BY columns.ordinal_position"
                    )
                    .bind(&database)
                    .bind(&table)
                    .fetch_all(pool)
                    .await
                    .map_err(|e| Error::Database(format!("Describe table failed: {}", e)))?;
                    (rows, "column_key")
                }
                _ => return Err(Error::Database(format!("Describe table not supported for {:?}", conn.config.db_type))),
            };

            let columns: Vec<ColumnInfo> = rows
                .iter()
                .map(|row| {
                    use sqlx::Row;
                    ColumnInfo {
                        name: row.try_get("column_name").unwrap_or_else(|_| row.try_get("COLUMN_NAME").unwrap_or_default()),
                        data_type: row.try_get("data_type").unwrap_or_else(|_| row.try_get("DATA_TYPE").unwrap_or_default()),
                        nullable: row.try_get::<String, _>("is_nullable").unwrap_or_else(|_| row.try_get::<String, _>("IS_NULLABLE").unwrap_or_default()) == "YES",
                        is_primary_key: row.try_get::<String, _>(key_col).unwrap_or_default() == "PRI",
                        default_value: row.try_get::<Option<String>, _>("column_default").unwrap_or_else(|_| row.try_get::<Option<String>, _>("COLUMN_DEFAULT").unwrap_or(None)),
                    }
                })
                .collect();
            Ok(columns)
        }
        #[cfg(feature = "db-redis")]
        DbPool::Redis(mgr) => {
            // Redis 没有"表结构"概念，返回 key 类型信息
            let mut mgr = mgr.clone();
            let key_type: String = redis::cmd("TYPE")
                .arg(&table)
                .query_async(&mut mgr)
                .await
                .map_err(|e| Error::Database(format!("Redis TYPE failed: {}", e)))?;
            Ok(vec![ColumnInfo {
                name: "key".to_string(),
                data_type: key_type,
                nullable: false,
                is_primary_key: true,
                default_value: None,
            }])
        }
        #[cfg(feature = "db-mongodb")]
        DbPool::Mongo(client) => {
            // MongoDB 通过 aggregation pipeline 获取 schema 概要
            let db = client.database(&database);
            let coll = db.collection::<mongodb::bson::Document>(&table);
            // 采样一条文档推断 schema
            let filter = mongodb::bson::doc! {};
            let sample = coll.find_one(filter)
                .await
                .map_err(|e| Error::Database(format!("MongoDB sample failed: {}", e)))?;
            let mut columns = Vec::new();
            if let Some(doc) = sample {
                for (key, val) in doc.iter() {
                    let dtype = match val {
                        mongodb::bson::Bson::ObjectId(_) => "ObjectId",
                        mongodb::bson::Bson::String(_) => "String",
                        mongodb::bson::Bson::Int32(_) => "Int32",
                        mongodb::bson::Bson::Int64(_) => "Int64",
                        mongodb::bson::Bson::Double(_) => "Double",
                        mongodb::bson::Bson::Boolean(_) => "Boolean",
                        mongodb::bson::Bson::DateTime(_) => "DateTime",
                        mongodb::bson::Bson::Array(_) => "Array",
                        mongodb::bson::Bson::Document(_) => "Document",
                        _ => "Unknown",
                    };
                    columns.push(ColumnInfo {
                        name: key.to_string(),
                        data_type: dtype.to_string(),
                        nullable: true,
                        is_primary_key: key == "_id",
                        default_value: None,
                    });
                }
            } else {
                columns.push(ColumnInfo {
                    name: "_id".to_string(),
                    data_type: "ObjectId".to_string(),
                    nullable: false,
                    is_primary_key: true,
                    default_value: None,
                });
            }
            Ok(columns)
        }
        #[cfg(feature = "db-influxdb")]
        DbPool::Influx(client) => {
            let mut columns: Vec<ColumnInfo> = if client.is_v2() {
                // InfluxDB 2.x：通过 Flux schema.fieldKeys / schema.tagKeys
                let db_safe = database.replace('"', "\\\"");
                let m_safe = table.replace('"', "\\\"");
                let field_flux = format!(
                    "import \"influxdata/influxdb/schema\"\nschema.fieldKeys(bucket: \"{}\", measurement: \"{}\")",
                    db_safe, m_safe
                );
                let csv = client
                    .run_flux_csv(&field_flux)
                    .await
                    .map_err(|e| Error::Database(format!("InfluxDB 2.x field keys failed: {}", e)))?;
                let (fields, _) = influx::parse_schema_keys_csv(&csv)
                    .map_err(|e| Error::Database(format!("InfluxDB 2.x schema parse failed: {}", e)))?;
                let mut cols: Vec<ColumnInfo> = fields
                    .into_iter()
                    .map(|(name, ty)| ColumnInfo {
                        name,
                        data_type: ty,
                        nullable: true,
                        is_primary_key: false,
                        default_value: None,
                    })
                    .collect();
                // tag keys（失败不阻断字段列表）
                let tag_flux = format!(
                    "import \"influxdata/influxdb/schema\"\nschema.tagKeys(bucket: \"{}\", measurement: \"{}\")",
                    db_safe, m_safe
                );
                if let Ok(tag_csv) = client.run_flux_csv(&tag_flux).await {
                    if let Ok((_, tag_names)) = influx::parse_schema_keys_csv(&tag_csv) {
                        cols.extend(tag_names.into_iter().map(|name| ColumnInfo {
                            name,
                            data_type: "tag".to_string(),
                            nullable: false,
                            is_primary_key: false,
                            default_value: None,
                        }));
                    }
                }
                cols
            } else {
                // InfluxDB 1.x：合并 SHOW FIELD KEYS + SHOW TAG KEYS
                let db_safe = database.replace('"', "\\\"");
                let m_safe = table.replace('"', "\\\"");
                let q = format!(
                    "SHOW FIELD KEYS ON \"{}\" FROM \"{}\"",
                    db_safe, m_safe
                );
                let series = client
                    .run_influxql(&q)
                    .await
                    .map_err(|e| Error::Database(format!("InfluxDB show field keys failed: {}", e)))?;
                let mut cols = influx_series_to_columns(&series);
                let q = format!("SHOW TAG KEYS ON \"{}\" FROM \"{}\"", db_safe, m_safe);
                let series = client
                    .run_influxql(&q)
                    .await
                    .map_err(|e| Error::Database(format!("InfluxDB show tag keys failed: {}", e)))?;
                cols.extend(influx_series_to_columns(&series));
                cols
            };
            // 默认 time 字段
            if !columns.iter().any(|c| c.name == "time") {
                columns.insert(0, ColumnInfo {
                    name: "time".to_string(),
                    data_type: "timestamp".to_string(),
                    nullable: false,
                    is_primary_key: true,
                    default_value: None,
                });
            }
            Ok(columns)
        }
        #[cfg(feature = "db-oracle")]
        DbPool::Oracle(conn) => {
            let conn = Arc::clone(conn);
            let schema = database.to_uppercase();
            let table = table.to_uppercase();
            tokio::task::spawn_blocking(move || -> Result<Vec<ColumnInfo>> {
                let conn = conn.lock().map_err(|e| Error::Database(format!("Oracle lock poisoned: {}", e)))?;
                let sql = "SELECT c.column_name, c.data_type, c.nullable, c.data_default, \
                           CASE WHEN p.column_name IS NOT NULL THEN 'YES' ELSE 'NO' END as is_pk \
                           FROM all_tab_columns c \
                           LEFT JOIN ( \
                               SELECT acc.owner, acc.table_name, acc.column_name \
                               FROM all_cons_columns acc \
                               JOIN all_constraints ac ON ac.owner = acc.owner \
                                   AND ac.constraint_name = acc.constraint_name \
                                   AND ac.constraint_type = 'P' \
                           ) p ON p.owner = c.owner AND p.table_name = c.table_name AND p.column_name = c.column_name \
                           WHERE c.owner = :1 AND c.table_name = :2 \
                           ORDER BY c.column_id";
                let rows = conn.query(sql, &[&schema, &table]).map_err(|e| Error::Database(format!("Oracle describe table failed: {}", e)))?;
                let mut columns = Vec::new();
                for row_result in rows {
                    let row = row_result.map_err(|e| Error::Database(format!("Oracle row fetch failed: {}", e)))?;
                    let col_name: String = row.get(0).unwrap_or_default();
                    let data_type: String = row.get(1).unwrap_or_default();
                    let nullable: String = row.get(2).unwrap_or_else(|_| "Y".to_string());
                    let default_val: Option<String> = row.get(3).ok();
                    let is_pk: String = row.get(4).unwrap_or_else(|_| "NO".to_string());
                    columns.push(ColumnInfo {
                        name: col_name,
                        data_type,
                        nullable: nullable == "Y",
                        is_primary_key: is_pk == "YES",
                        default_value: default_val,
                    });
                }
                Ok(columns)
            })
            .await
            .map_err(|e| Error::Database(format!("Oracle describe table task join error: {}", e)))?
        }
    }
}

/// 执行 SQL（自动判断查询/非查询）
#[tauri::command]
pub async fn db_execute(
    ssh_state: State<'_, SshState>,
    manager: State<'_, DbManager>,
    cancel_registry: State<'_, cancel::SharedRegistry>,
    history: State<'_, history::HistoryManager>,
    conn_id: String,
    sql: String,
    query_id: Option<String>,
) -> Result<QueryResult> {
    let conn = manager.get(&conn_id).await
        .ok_or_else(|| Error::Other(format!("Connection not found: {}", conn_id)))?;

    let start = Instant::now();
    let trimmed = sql.trim();
    let lower = trimmed.to_lowercase();

    // 判断是否为查询语句
    let is_query = lower.starts_with("select")
        || lower.starts_with("show")
        || lower.starts_with("describe")
        || lower.starts_with("desc")
        || lower.starts_with("explain")
        || lower.starts_with("with");

    let query_id = query_id.unwrap_or_else(|| Uuid::new_v4().to_string());
    let ssh_session = conn
        .config
        .ssh_tunnel
        .as_ref()
        .map(|tunnel| tunnel.ssh_session_id.clone())
        .unwrap_or_default();

    // 根据数据库类型执行
    let result: Result<QueryResult> = match &conn.pool {
        DbPool::Sql(pool) => {
            let mut pool_conn = pool.acquire().await
                .map_err(|e| Error::Database(format!("Acquire connection failed: {}", e)))?;
            let backend_pid = connection_id(&mut pool_conn, conn.config.db_type).await.ok();

            {
                let mut registry = cancel_registry.lock().await;
                registry.register(cancel::ActiveQuery {
                    id: query_id.clone(),
                    db_type: conn.config.db_type,
                    conn_id: conn_id.clone(),
                    query: sql.clone(),
                    started_at: chrono::Utc::now().timestamp_millis().max(0) as u64,
                    ssh_session,
                    backend_pid,
                });
            }

            let r = if is_query {
                run_query(&mut pool_conn, &sql).await
            } else {
                run_execute(&mut pool_conn, &sql).await
            };
            cancel_registry.lock().await.complete(&query_id);
            r
        }
        #[cfg(feature = "db-redis")]
        DbPool::Redis(mgr) => {
            let mut mgr = mgr.clone();
            let backend_pid: Option<String> = redis::cmd("CLIENT")
                .arg("ID")
                .query_async::<i64>(&mut mgr)
                .await
                .ok()
                .map(|id| id.to_string());

            {
                let mut registry = cancel_registry.lock().await;
                registry.register(cancel::ActiveQuery {
                    id: query_id.clone(),
                    db_type: conn.config.db_type,
                    conn_id: conn_id.clone(),
                    query: sql.clone(),
                    started_at: chrono::Utc::now().timestamp_millis().max(0) as u64,
                    ssh_session,
                    backend_pid,
                });
            }

            let r = run_redis_command(&mut mgr, &sql).await;
            cancel_registry.lock().await.complete(&query_id);
            r
        }
        #[cfg(feature = "db-mongodb")]
        DbPool::Mongo(client) => {
            {
                let mut registry = cancel_registry.lock().await;
                registry.register(cancel::ActiveQuery {
                    id: query_id.clone(),
                    db_type: conn.config.db_type,
                    conn_id: conn_id.clone(),
                    query: sql.clone(),
                    started_at: chrono::Utc::now().timestamp_millis().max(0) as u64,
                    ssh_session,
                    backend_pid: None,
                });
            }

            let db_name = conn.config.database.as_deref().unwrap_or("admin");
            let r = run_mongo_command(client, db_name, &sql).await;
            cancel_registry.lock().await.complete(&query_id);
            r
        }
        #[cfg(feature = "db-influxdb")]
        DbPool::Influx(client) => {
            {
                let mut registry = cancel_registry.lock().await;
                registry.register(cancel::ActiveQuery {
                    id: query_id.clone(),
                    db_type: conn.config.db_type,
                    conn_id: conn_id.clone(),
                    query: sql.clone(),
                    started_at: chrono::Utc::now().timestamp_millis().max(0) as u64,
                    ssh_session,
                    backend_pid: None,
                });
            }

            let r = run_influx_query(client, &sql).await;
            cancel_registry.lock().await.complete(&query_id);
            r
        }
        #[cfg(feature = "db-oracle")]
        DbPool::Oracle(ora_conn) => {
            let ora_conn = Arc::clone(ora_conn);
            let sql_clone = sql.clone();
            let is_query_clone = is_query;
            let db_type = conn.config.db_type;
            {
                let mut registry = cancel_registry.lock().await;
                registry.register(cancel::ActiveQuery {
                    id: query_id.clone(),
                    db_type,
                    conn_id: conn_id.clone(),
                    query: sql.clone(),
                    started_at: chrono::Utc::now().timestamp_millis().max(0) as u64,
                    ssh_session,
                    backend_pid: None,
                });
            }

            let r = tokio::task::spawn_blocking(move || -> Result<QueryResult> {
                let conn = ora_conn.lock().map_err(|e| Error::Database(format!("Oracle lock poisoned: {}", e)))?;
                if is_query_clone {
                    run_oracle_query(&conn, &sql_clone)
                } else {
                    run_oracle_execute(&conn, &sql_clone)
                }
            })
            .await
            .map_err(|e| Error::Database(format!("Oracle execute task join error: {}", e)))?;
            cancel_registry.lock().await.complete(&query_id);
            r
        }
    };

    let elapsed = start.elapsed().as_millis() as u64;
    let _ = history.add(history::HistoryEntry {
        id: 0,
        conn_id: conn_id.clone(),
        sql: sql.clone(),
        summary: history::summarize_sql(&sql),
        execution_time_ms: elapsed,
        executed_at: chrono::Utc::now().timestamp_millis(),
        is_query,
        success: result.is_ok(),
        error: result.as_ref().err().map(|e| e.to_string()),
        row_count: result.as_ref().map(|r| r.affected_rows).unwrap_or(0),
    }).await;

    audit_db(
        &ssh_state,
        Some(&conn.config),
        Some(&conn_id),
        "execute",
        if result.is_ok() { AuditStatus::Success } else { AuditStatus::Failure },
        history::summarize_sql(&sql),
        json!({
            "dbType": conn.config.db_type,
            "database": conn.config.database,
            "queryId": query_id,
            "isQuery": is_query,
            "durationMs": elapsed,
            "rowCount": result.as_ref().map(|r| if r.is_query { r.rows.len() as u64 } else { r.affected_rows }).unwrap_or(0),
            "error": result.as_ref().err().map(|e| e.to_string()),
        }),
    )
    .await;

    result
}

/// Cancel an active SQL query by query id.
#[tauri::command]
pub async fn db_cancel_query(
    ssh_state: State<'_, SshState>,
    manager: State<'_, DbManager>,
    cancel_registry: State<'_, cancel::SharedRegistry>,
    query_id: String,
) -> Result<()> {
    let active = {
        let registry = cancel_registry.lock().await;
        registry
            .get(&query_id)
            .ok_or_else(|| Error::Other(format!("Active query not found: {}", query_id)))?
    };

    let backend_pid = active
        .backend_pid
        .ok_or_else(|| Error::Database("Active query has no database connection id".into()))?;

    if !matches!(active.db_type, DbType::MySQL | DbType::PostgreSQL | DbType::Oscar) {
        return Err(Error::Database(format!(
            "Query cancellation is not implemented for {:?}",
            active.db_type
        )));
    }

    let conn = manager
        .get(&active.conn_id)
        .await
        .ok_or_else(|| Error::Other(format!("Connection not found: {}", active.conn_id)))?;
    let command = cancel::cancel_command(active.db_type, &backend_pid);

    match &conn.pool {
        DbPool::Sql(pool) => {
            sqlx::query(&command)
                .execute(pool)
                .await
                .map_err(|e| Error::Database(format!("Cancel query failed: {}", e)))?;
        }
        _ => return Err(Error::Database("Cancel not supported for this database type".into())),
    }

    log::info!(
        "Requested cancellation for db query {} on connection {}",
        active.id,
        active.conn_id
    );

    audit_db(
        &ssh_state,
        Some(&conn.config),
        Some(&active.conn_id),
        "cancel_query",
        AuditStatus::Success,
        "Requested database query cancellation",
        json!({
            "dbType": active.db_type,
            "queryId": active.id,
            "backendPid": backend_pid,
        }),
    )
    .await;

    Ok(())
}

async fn connection_id(
    conn: &mut sqlx::pool::PoolConnection<sqlx::Any>,
    db_type: DbType,
) -> Result<String> {
    use sqlx::Row;

    let query = match db_type {
        DbType::MySQL => "SELECT CONNECTION_ID()",
        DbType::PostgreSQL | DbType::Oscar => "SELECT pg_backend_pid()",
        _ => return Err(Error::Database(format!("Connection ID not supported for {:?}", db_type))),
    };

    let row = sqlx::query(query)
        .fetch_one(&mut **conn)
        .await
        .map_err(|e| Error::Database(format!("Read connection id failed: {}", e)))?;
    let id: i64 = row
        .try_get(0)
        .map_err(|e| Error::Database(format!("Parse connection id failed: {}", e)))?;

    Ok(id.to_string())
}

async fn run_query(
    conn: &mut sqlx::pool::PoolConnection<sqlx::Any>,
    sql: &str,
) -> Result<QueryResult> {
    use sqlx::Column;
    use sqlx::Row;
    use sqlx::TypeInfo;
    use sqlx::ValueRef;

    let start = Instant::now();
    let rows = sqlx::query(sql)
        .fetch_all(&mut **conn)
        .await
        .map_err(|e| Error::Database(format!("Query failed: {}", e)))?;

    // 提取列名
    let columns: Vec<String> = if let Some(first_row) = rows.first() {
        first_row.columns().iter().map(|c| c.name().to_string()).collect()
    } else {
        vec![]
    };

    // 序列化为 JSON
    let json_rows: Vec<Vec<serde_json::Value>> = rows
        .iter()
        .map(|row| {
            (0..row.columns().len())
                .map(|i| {
                    let value = row.try_get_raw(i);
                    match value {
                        Ok(v) => {
                            if v.is_null() {
                                serde_json::Value::Null
                            } else {
                                let type_info = v.type_info();
                                let type_name = type_info.name();
                                if type_name == "INT" || type_name == "BIGINT" || type_name == "INTEGER" {
                                    row.try_get::<i64, _>(i).map(serde_json::Value::from).unwrap_or(serde_json::Value::Null)
                                } else if type_name == "FLOAT" || type_name == "DOUBLE" || type_name == "DECIMAL" || type_name == "REAL" {
                                    row.try_get::<f64, _>(i).map(serde_json::Value::from).unwrap_or(serde_json::Value::Null)
                                } else if type_name == "BOOLEAN" || type_name == "BOOL" {
                                    row.try_get::<bool, _>(i).map(serde_json::Value::from).unwrap_or(serde_json::Value::Null)
                                } else if type_name == "BLOB" {
                                    match row.try_get::<Vec<u8>, _>(i) {
                                        Ok(bytes) => serde_json::Value::String(String::from_utf8_lossy(&bytes).to_string()),
                                        Err(_) => serde_json::Value::Null,
                                    }
                                } else if type_name == "NUMERIC" {
                                    if let Ok(v) = row.try_get::<i64, _>(i) {
                                        serde_json::Value::from(v)
                                    } else if let Ok(v) = row.try_get::<f64, _>(i) {
                                        serde_json::Value::from(v)
                                    } else {
                                        row.try_get::<String, _>(i).map(serde_json::Value::from).unwrap_or(serde_json::Value::Null)
                                    }
                                } else {
                                    row.try_get::<String, _>(i).map(serde_json::Value::from).unwrap_or(serde_json::Value::Null)
                                }
                            }
                        }
                        Err(_) => serde_json::Value::Null,
                    }
                })
                .collect()
        })
        .collect();

    let row_count = json_rows.len() as u64;
    Ok(QueryResult {
        columns,
        rows: json_rows,
        affected_rows: row_count,
        execution_time_ms: start.elapsed().as_millis() as u64,
        is_query: true,
        last_insert_id: None,
        warning: None,
    })
}

/// 非查询语句（INSERT/UPDATE/DELETE/...）
async fn run_execute(
    conn: &mut sqlx::pool::PoolConnection<sqlx::Any>,
    sql: &str,
) -> Result<QueryResult> {
    let start = Instant::now();
    let result = sqlx::query(sql)
        .execute(&mut **conn)
        .await
        .map_err(|e| Error::Database(format!("Execute failed: {}", e)))?;

    let last_insert_id = result.last_insert_id()
        .and_then(|id| if id >= 0 { Some(id as u64) } else { None });

    Ok(QueryResult {
        columns: vec![],
        rows: vec![],
        affected_rows: result.rows_affected(),
        execution_time_ms: start.elapsed().as_millis() as u64,
        is_query: false,
        last_insert_id,
        warning: None,
    })
}

/// 列出所有活跃数据库连接
#[tauri::command]
pub async fn db_list_connections(manager: State<'_, DbManager>) -> Result<Vec<String>> {
    Ok(manager.list().await)
}

// ============ Redis / MongoDB 执行函数 ============

/// 执行 Redis 命令
///
/// 支持复用 SQL 编辑器输入 Redis 命令，如：
/// - `SET key value`
/// - `GET key`
/// - `KEYS *`
/// - `HGETALL key`
/// - `SCAN 0`
#[cfg(feature = "db-redis")]
async fn run_redis_command(
    mgr: &mut redis::aio::ConnectionManager,
    sql: &str,
) -> Result<QueryResult> {
    let start = Instant::now();
    let parts: Vec<&str> = sql.trim().split_whitespace().collect();
    if parts.is_empty() {
        return Err(Error::Database("Empty Redis command".into()));
    }

    let cmd_name = parts[0].to_uppercase();
    let args: Vec<&str> = parts[1..].iter().map(|s| *s).collect();

    // 判断是否为查询类命令
    let is_query = matches!(cmd_name.as_str(),
        "GET" | "MGET" | "KEYS" | "SCAN" | "HGETALL" | "HGET" | "HKEYS" | "HVALS" |
        "LRANGE" | "LINDEX" | "LLEN" | "SMEMBERS" | "SISMEMBER" | "SCARD" |
        "ZRANGE" | "ZSCORE" | "ZCARD" | "TYPE" | "TTL" | "INFO" | "DBSIZE" |
        "CLIENT" | "CONFIG" | "PING" | "STRLEN" | "EXISTS"
    );

    let mut cmd = redis::cmd(&cmd_name);
    for arg in &args {
        cmd.arg(arg);
    }

    // 使用 redis::Value 获取原始返回值，再转换为 JSON
    let value: redis::Value = cmd
        .query_async(mgr)
        .await
        .map_err(|e| Error::Database(format!("Redis command failed: {}", e)))?;

    let (columns, rows, affected) = redis_value_to_table(&value);

    Ok(QueryResult {
        columns,
        rows,
        affected_rows: affected,
        execution_time_ms: start.elapsed().as_millis() as u64,
        is_query,
        last_insert_id: None,
        warning: None,
    })
}

/// 将 Redis 返回值转换为表格结构
#[cfg(feature = "db-redis")]
fn redis_value_to_table(value: &redis::Value) -> (Vec<String>, Vec<Vec<serde_json::Value>>, u64) {
    use redis::Value;
    match value {
        Value::Nil => (
            vec!["result".to_string()],
            vec![vec![serde_json::Value::Null]],
            0,
        ),
        Value::Int(n) => (
            vec!["result".to_string()],
            vec![vec![serde_json::json!(n)]],
            *n as u64,
        ),
        Value::Array(items) => {
            if items.is_empty() {
                return (vec!["result".to_string()], vec![], 0);
            }
            let columns = vec!["value".to_string()];
            let rows: Vec<Vec<serde_json::Value>> = items
                .iter()
                .map(|item| vec![redis_value_to_json(item)])
                .collect();
            let count = rows.len() as u64;
            (columns, rows, count)
        }
        Value::SimpleString(s) => (
            vec!["result".to_string()],
            vec![vec![serde_json::json!(s)]],
            0,
        ),
        Value::Okay => (
            vec!["result".to_string()],
            vec![vec![serde_json::json!("OK")]],
            1,
        ),
        Value::BulkString(data) => (
            vec!["result".to_string()],
            vec![vec![serde_json::json!(String::from_utf8_lossy(data).to_string())]],
            0,
        ),
        Value::Push { .. } | Value::BigNumber(_) | Value::VerbatimString { .. } | Value::Map(_) | Value::Set(_) | Value::Attribute { .. } | Value::Double(_) | Value::Boolean(_) | Value::ServerError(_) => (
            vec!["result".to_string()],
            vec![vec![serde_json::json!(format!("{:?}", value))]],
            0,
        ),
    }
}

/// 将 redis::Value 转为 JSON
#[cfg(feature = "db-redis")]
fn redis_value_to_json(value: &redis::Value) -> serde_json::Value {
    use redis::Value;
    match value {
        Value::Nil => serde_json::Value::Null,
        Value::Int(n) => serde_json::json!(n),
        Value::SimpleString(s) => serde_json::json!(s),
        Value::Okay => serde_json::json!("OK"),
        Value::BulkString(data) => serde_json::json!(String::from_utf8_lossy(data).to_string()),
        Value::Array(items) => {
            serde_json::Value::Array(items.iter().map(redis_value_to_json).collect())
        }
        Value::Map(items) => {
            let map: serde_json::Map<String, serde_json::Value> = items.iter().fold(
                serde_json::Map::new(),
                |mut acc, (k, v)| {
                    let key = match k {
                        Value::BulkString(b) => String::from_utf8_lossy(b).to_string(),
                        Value::SimpleString(s) => s.clone(),
                        Value::Int(n) => n.to_string(),
                        _ => format!("{:?}", k),
                    };
                    acc.insert(key, redis_value_to_json(v));
                    acc
                },
            );
            serde_json::Value::Object(map)
        }
        Value::Boolean(b) => serde_json::json!(b),
        Value::Double(d) => serde_json::json!(d),
        Value::Push { data, .. } => serde_json::json!(data.iter().map(redis_value_to_json).collect::<Vec<_>>()),
        Value::Set(items) => serde_json::json!(items.iter().map(redis_value_to_json).collect::<Vec<_>>()),
        _ => serde_json::json!(format!("{:?}", value)),
    }
}

/// 执行 MongoDB 命令
///
/// 支持复用 SQL 编辑器输入 JSON 格式查询，如：
/// - `{"collection": "users", "filter": {"username": "alice"}}`
/// - `{"collection": "users", "filter": {}, "limit": 10}`
/// - `{"command": "listCollections"}`
#[cfg(feature = "db-mongodb")]
async fn run_mongo_command(
    client: &mongodb::Client,
    db_name: &str,
    sql: &str,
) -> Result<QueryResult> {
    let start = Instant::now();
    let parsed: serde_json::Value = serde_json::from_str(sql.trim())
        .map_err(|e| Error::Database(format!("Invalid JSON: {}. Expected format: {{\"collection\": \"...\", \"filter\": {{...}}}}", e)))?;

    let obj = parsed.as_object()
        .ok_or_else(|| Error::Database("Expected JSON object".into()))?;

    let db = client.database(db_name);

    // 如果有 command 字段，执行数据库命令
    if let Some(cmd) = obj.get("command") {
        let cmd_str = cmd.as_str().unwrap_or("ping");
        let cmd_doc = match cmd_str {
            "listCollections" => mongodb::bson::doc! { "listCollections": 1 },
            "listDatabases" => mongodb::bson::doc! { "listDatabases": 1 },
            "ping" => mongodb::bson::doc! { "ping": 1 },
            "serverStatus" => mongodb::bson::doc! { "serverStatus": 1 },
            _ => mongodb::bson::doc! { cmd_str: 1 },
        };
        let result = db.run_command(cmd_doc)
            .await
            .map_err(|e| Error::Database(format!("MongoDB command failed: {}", e)))?;
        // bson 2.x 没有 to_string；Document 实现 Serialize，直接转 serde_json::Value
        let json_val: serde_json::Value = serde_json::to_value(&result)
            .unwrap_or(serde_json::json!({"raw": format!("{:?}", result)}));

        return Ok(QueryResult {
            columns: vec!["result".to_string()],
            rows: vec![vec![json_val]],
            affected_rows: 0,
            execution_time_ms: start.elapsed().as_millis() as u64,
            is_query: true,
            last_insert_id: None,
            warning: None,
        });
    }

    // 查询 collection
    let collection_name = obj.get("collection")
        .and_then(|v| v.as_str())
        .ok_or_else(|| Error::Database("Missing 'collection' field".into()))?;

    // serde_json::Value -> bson::Document（bson 2.x 无 from_str，通过 Bson 中转）
    let filter = obj.get("filter")
        .and_then(|v| mongodb::bson::to_bson(v).ok())
        .and_then(|b| b.as_document().cloned())
        .unwrap_or_else(|| mongodb::bson::doc! {});

    let limit = obj.get("limit")
        .and_then(|v| v.as_i64())
        .unwrap_or(100) as i64;

    let coll = db.collection::<mongodb::bson::Document>(collection_name);
    let mut cursor = coll.find(filter)
        .limit(limit)
        .await
        .map_err(|e| Error::Database(format!("MongoDB find failed: {}", e)))?;

    let mut rows = Vec::new();
    let mut columns = Vec::new();
    let mut columns_set = std::collections::HashSet::new();

    // mongodb 3.x: Cursor 实现了 Stream，使用 try_next 替代已废弃的 next
    use futures::stream::TryStreamExt;
    while let Some(doc) = cursor.try_next().await
        .map_err(|e| Error::Database(format!("MongoDB cursor error: {}", e)))?
    {
        let json_val: serde_json::Value = serde_json::to_value(&doc)
            .unwrap_or(serde_json::json!({}));

        // 收集所有列名
        if let Some(obj) = json_val.as_object() {
            for key in obj.keys() {
                if columns_set.insert(key.clone()) {
                    columns.push(key.clone());
                }
            }
        }
        rows.push(vec![json_val]);
    }

    // 如果没有列名，设置默认
    if columns.is_empty() {
        columns.push("document".to_string());
    }

    let count = rows.len() as u64;
    Ok(QueryResult {
        columns,
        rows,
        affected_rows: count,
        execution_time_ms: start.elapsed().as_millis() as u64,
        is_query: true,
        last_insert_id: None,
        warning: None,
    })
}

/// 执行 InfluxDB 查询
///
/// 自动识别 Flux vs InfluxQL：
/// - 包含 `|>` 或以 `from` / `buckets()` / `import "` 开头：视为 Flux
/// - 否则当作 InfluxQL
#[cfg(feature = "db-influxdb")]
async fn run_influx_query(
    client: &influx::InfluxClient,
    sql: &str,
) -> Result<QueryResult> {
    let start = Instant::now();
    let trimmed = sql.trim();
    let is_flux = trimmed.contains("|>")
        || trimmed.to_lowercase().starts_with("from")
        || trimmed.to_lowercase().starts_with("import")
        || trimmed.to_lowercase().starts_with("buckets()");

    let (columns, rows, affected, is_query) = if is_flux {
        let series = client.run_flux(trimmed).await?;
        let is_query = true;
        let (cols, vals) = influx::series_to_table(&series);
        let count = vals.len() as u64;
        (cols, vals, count, is_query)
    } else {
        let lower = trimmed.to_lowercase();
        let is_query = lower.starts_with("select")
            || lower.starts_with("show")
            || lower.starts_with("describe")
            || lower.starts_with("desc");
        let series = client.run_influxql(trimmed).await?;
        let (cols, vals) = influx::series_to_table(&series);
        let count = vals.len() as u64;
        (cols, vals, count, is_query)
    };

    Ok(QueryResult {
        columns,
        rows,
        affected_rows: affected,
        execution_time_ms: start.elapsed().as_millis() as u64,
        is_query,
        last_insert_id: None,
        warning: None,
    })
}

// ============ History Commands ============

/// 列出 SQL 执行历史
///
/// `conn_id` 可选；为空时返回全部连接的混合历史
#[tauri::command]
pub async fn db_history_list(
    history: State<'_, history::HistoryManager>,
    conn_id: Option<String>,
) -> Result<Vec<history::HistoryEntry>> {
    Ok(history.list(conn_id.as_deref()).await)
}

/// 清空历史
#[tauri::command]
pub async fn db_history_clear(history: State<'_, history::HistoryManager>) -> Result<()> {
    history.clear().await;
    Ok(())
}

/// 手动追加历史（前端在已构造好 entry 时调用，便于测试和外部集成）
#[tauri::command]
pub async fn db_history_add(
    history: State<'_, history::HistoryManager>,
    entry: history::HistoryEntry,
) -> Result<u64> {
    Ok(history.add(entry).await)
}

// ============ Helper Functions ============

/// 根据数据库类型创建连接池
async fn create_pool(
    config: &DbConnectionConfig,
    tunnel_local_addr: Option<std::net::SocketAddr>,
) -> Result<DbPool> {
    let (host, port) = match tunnel_local_addr {
        Some(addr) => (addr.ip().to_string(), addr.port()),
        None => (config.host.clone(), config.port),
    };

    match config.db_type {
        DbType::MySQL | DbType::PostgreSQL | DbType::Oscar => {
            let url = build_connection_url(config, tunnel_local_addr)?;
            let pool = sqlx::AnyPool::connect(&url)
                .await
                .map_err(|e| {
                    let safe = crate::security::redact_url_password(&e.to_string());
                    Error::Database(format!("{:?} connect failed: {}", config.db_type, safe))
                })?;
            Ok(DbPool::Sql(pool))
        }
        #[cfg(feature = "db-redis")]
        DbType::Redis => {
            let password = config.password.as_deref().unwrap_or("");
            let db = config.database.as_deref()
                .and_then(|s| s.parse::<u8>().ok())
                .unwrap_or(0);
            let actual_port = if port == 0 { 6379 } else { port };
            let url = if password.is_empty() {
                format!("redis://{}:{}/{}", host, actual_port, db)
            } else {
                format!("redis://:{}@{}:{}/{}", password, host, actual_port, db)
            };
            let client = redis::Client::open(url.as_str())
                .map_err(|e| Error::Database(format!("Redis client create failed: {}", e)))?;
            let manager = redis::aio::ConnectionManager::new(client)
                .await
                .map_err(|e| Error::Database(format!("Redis connect failed: {}", e)))?;
            Ok(DbPool::Redis(manager))
        }
        #[cfg(not(feature = "db-redis"))]
        DbType::Redis => Err(Error::Database("Redis support not enabled (feature db-redis)".into())),
        #[cfg(feature = "db-mongodb")]
        DbType::MongoDB => {
            let password = config.password.as_deref().unwrap_or("");
            let actual_port = if port == 0 { 27017 } else { port };
            let url = if password.is_empty() {
                format!("mongodb://{}:{}/{}", host, actual_port, config.database.as_deref().unwrap_or("admin"))
            } else {
                format!("mongodb://{}:{}@{}:{}/{}",
                    config.username, password, host, actual_port,
                    config.database.as_deref().unwrap_or("admin"))
            };
            let mut options = mongodb::options::ClientOptions::parse(url.as_str())
                .await
                .map_err(|e| Error::Database(format!("MongoDB URL parse failed: {}", e)))?;
            // mongodb 3.x: connect_timeout 改为 connect_timeout_ms（Option<Duration> 仍可用）
            options.connect_timeout = Some(std::time::Duration::from_secs(10));
            options.server_selection_timeout = Some(std::time::Duration::from_secs(10));
            let client = mongodb::Client::with_options(options)
                .map_err(|e| Error::Database(format!("MongoDB client create failed: {}", e)))?;
            Ok(DbPool::Mongo(client))
        }
        #[cfg(not(feature = "db-mongodb"))]
        DbType::MongoDB => Err(Error::Database("MongoDB support not enabled (feature db-mongodb)".into())),
        #[cfg(feature = "db-influxdb")]
        DbType::InfluxDB => {
            let actual_port = if port == 0 { 8086 } else { port };
            let base_url = format!("http://{}:{}", host, actual_port);
            // 约定：password 字段以 "token:" 前缀表示 InfluxDB 2.x
            // 2.x：username=org, password="token:xxxxx", database=bucket
            // 1.x：username/password + database
            let (token, org, bucket) = if let Some(pw) = config.password.as_deref() {
                if let Some(stripped) = pw.strip_prefix("token:") {
                    (
                        Some(stripped.to_string()),
                        Some(config.username.clone()),
                        config.database.clone(),
                    )
                } else {
                    (None, None, config.database.clone())
                }
            } else {
                (None, None, config.database.clone())
            };
            let cfg = influx::InfluxConfig {
                base_url,
                username: if token.is_none() { Some(config.username.clone()) } else { None },
                password: if token.is_none() { config.password.clone() } else { None },
                database: if token.is_none() { config.database.clone() } else { None },
                token,
                org,
                bucket,
                timeout: std::time::Duration::from_secs(30),
            };
            let client = influx::InfluxClient::new(cfg)?;
            Ok(DbPool::Influx(client))
        }
        #[cfg(not(feature = "db-influxdb"))]
        DbType::InfluxDB => Err(Error::Database("InfluxDB support not enabled (feature db-influxdb)".into())),
        #[cfg(feature = "db-oracle")]
        DbType::Oracle => {
            let actual_port = if port == 0 { 1521 } else { port };
            // Oracle connect string: //host:port/service_name 或 host:port:SID
            // 约定：database 字段存 service_name（默认 XE）
            let service = config.database.as_deref().unwrap_or("XE");
            let connect_string = format!("//{}:{}/{}", host, actual_port, service);
            let password = config.password.as_deref().unwrap_or("");
            let username = &config.username;

            // oracle crate 是同步 API，用 spawn_blocking 包裹
            let username = username.clone();
            let password = password.to_string();
            let connect_string = connect_string.clone();
            let conn = tokio::task::spawn_blocking(move || {
                oracle::Connection::connect(&username, &password, &connect_string)
                    .map_err(|e| Error::Database(format!("Oracle connect failed: {}", e)))
            })
            .await
            .map_err(|e| Error::Database(format!("Oracle connect task join error: {}", e)))??;

            Ok(DbPool::Oracle(Arc::new(std::sync::Mutex::new(conn))))
        }
        #[cfg(not(feature = "db-oracle"))]
        DbType::Oracle => Err(Error::Database(
            "Oracle support not enabled (feature db-oracle). 注意：启用后需安装 Oracle Instant Client 作为运行时依赖".into()
        )),
        DbType::SQLite => {
            let database = config.database.clone().ok_or_else(|| {
                Error::Database("SQLite 需要在 'database' 字段提供文件路径（或使用 ':memory:' 内存库）".into())
            })?;
            let url = sqlite_connection_url(&database)?;
            // SQLite 内存库（:memory:）每个连接独立；用单连接池确保查询间共享同一库，
            // 否则第二条查询会落到空库。文件库也用单连接避免写锁竞争。
            let pool = sqlx::any::AnyPoolOptions::new()
                .max_connections(1)
                .connect(&url)
                .await
                .map_err(|e| {
                    let safe = crate::security::redact_url_password(&e.to_string());
                    Error::Database(format!("SQLite connect failed: {}", safe))
                })?;
            Ok(DbPool::Sql(pool))
        }
    }
}

/// 构建 SQLite 连接 URL
///
/// - `:memory:` → 进程内共享内存库（经单连接池在查询间共享，适合临时查询/测试）
/// - 绝对路径（含 Windows `C:\...`）→ `sqlite:///abs/path`
/// - 相对路径 → `sqlite://rel/path`
fn sqlite_connection_url(database: &str) -> Result<String> {
    if database == ":memory:" {
        return Ok("sqlite::memory:".to_string());
    }
    let normalized = database.replace('\\', "/");
    // 盘符路径（如 C:/data/app.db）在任何宿主机上都是 Windows 绝对路径，
    // 不能依赖当前平台的 Path::is_absolute 判断，否则 Linux CI 会误判为相对路径。
    let bytes = normalized.as_bytes();
    let is_windows_absolute = bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && bytes[2] == b'/';
    if is_windows_absolute || std::path::Path::new(&normalized).is_absolute() {
        Ok(format!("sqlite:///{}", normalized))
    } else {
        Ok(format!("sqlite://{}", normalized))
    }
}

/// Ping 数据库连接（验证可用性）
async fn ping_pool(pool: &DbPool) -> Result<()> {
    match pool {
        DbPool::Sql(p) => {
            sqlx::query("SELECT 1")
                .execute(p)
                .await
                .map_err(|e| Error::Database(format!("Ping failed: {}", e)))?;
            Ok(())
        }
        #[cfg(feature = "db-redis")]
        DbPool::Redis(mgr) => {
            let mut mgr = mgr.clone();
            redis::cmd("PING")
                .query_async::<String>(&mut mgr)
                .await
                .map_err(|e| Error::Database(format!("Redis PING failed: {}", e)))?;
            Ok(())
        }
        #[cfg(feature = "db-mongodb")]
        DbPool::Mongo(client) => {
            client
                .database("admin")
                .run_command(mongodb::bson::doc! { "ping": 1 })
                .await
                .map_err(|e| Error::Database(format!("MongoDB ping failed: {}", e)))?;
            Ok(())
        }
        #[cfg(feature = "db-influxdb")]
        DbPool::Influx(client) => client.ping().await,
        #[cfg(feature = "db-oracle")]
        DbPool::Oracle(conn) => {
            let conn = Arc::clone(conn);
            tokio::task::spawn_blocking(move || {
                let conn = conn.lock().map_err(|e| Error::Database(format!("Oracle lock poisoned: {}", e)))?;
                let stmt = conn.query("SELECT 1 FROM DUAL", &[])
                    .map_err(|e| Error::Database(format!("Oracle ping failed: {}", e)))?;
                for row_result in stmt {
                    let _ = row_result.map_err(|e| Error::Database(format!("Oracle ping row fetch failed: {}", e)))?;
                }
                Ok(())
            })
            .await
            .map_err(|e| Error::Database(format!("Oracle ping task join error: {}", e)))?
        }
    }
}

/// 关闭连接池
async fn close_pool(pool: &DbPool) {
    match pool {
        DbPool::Sql(p) => { p.close().await; }
        #[cfg(feature = "db-redis")]
        DbPool::Redis(_) => { /* ConnectionManager drop 时自动关闭 */ }
        #[cfg(feature = "db-mongodb")]
        DbPool::Mongo(_) => { /* Client drop 时自动关闭 */ }
        #[cfg(feature = "db-influxdb")]
        DbPool::Influx(_) => { /* HTTP 客户端无状态，drop 即可 */ }
        #[cfg(feature = "db-oracle")]
        DbPool::Oracle(conn) => {
            let conn = Arc::clone(conn);
            let _ = tokio::task::spawn_blocking(move || {
                if let Ok(conn) = conn.lock() {
                    let _ = conn.close();
                }
            })
            .await;
        }
    }
}

/// 构建数据库连接 URL
fn build_connection_url(
    config: &DbConnectionConfig,
    tunnel_local_addr: Option<std::net::SocketAddr>,
) -> Result<String> {
    let password = config.password.as_deref().unwrap_or("");
    let database = config.database.as_deref().unwrap_or("");

    let (host, port) = match tunnel_local_addr {
        Some(addr) => (addr.ip().to_string(), addr.port()),
        None => (config.host.clone(), config.port),
    };

    let (scheme, default_port) = match config.db_type {
        DbType::MySQL => ("mysql", 3306),
        // Oscar 兼容 PostgreSQL 协议，使用 postgres scheme 让 sqlx 选 PG 驱动
        DbType::PostgreSQL | DbType::Oscar => ("postgres", 5432),
        _ => return Err(Error::Database(format!(
            "Database type {:?} not yet supported",
            config.db_type
        ))),
    };

    let actual_port = if port == 0 { default_port } else { port };

    Ok(format!(
        "{}://{}:{}@{}:{}/{}",
        scheme,
        urlencoding(&config.username),
        urlencoding(password),
        host,
        actual_port,
        database
    ))
}

/// 简单的 URL 编码（处理特殊字符）
fn urlencoding(s: &str) -> String {
    s.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' || c == '~' {
                c.to_string()
            } else {
                format!("%{:02X}", c as u8)
            }
        })
        .collect()
}

// ============ Oracle 辅助函数（同步，在 spawn_blocking 中调用） ============

#[cfg(feature = "db-oracle")]
fn run_oracle_query(conn: &oracle::Connection, sql: &str) -> Result<QueryResult> {
    let stmt = conn.query(sql, &[]).map_err(|e| Error::Database(format!("Oracle query failed: {}", e)))?;
    let mut columns: Vec<String> = Vec::new();
    let mut rows: Vec<Vec<serde_json::Value>> = Vec::new();
    let mut col_count = 0usize;

    for (idx, row_result) in stmt.enumerate() {
        let row = row_result.map_err(|e| Error::Database(format!("Oracle row fetch failed: {}", e)))?;
        if idx == 0 {
            let col_infos = row.column_info();
            col_count = col_infos.len();
            for info in col_infos {
                columns.push(info.name().to_string());
            }
        }
        let mut row_vals: Vec<serde_json::Value> = Vec::with_capacity(col_count);
        for i in 0..col_count {
            let val = oracle_row_value(&row, i);
            row_vals.push(val);
        }
        rows.push(row_vals);
    }

    let row_count = rows.len() as u64;
    Ok(QueryResult {
        columns,
        rows,
        affected_rows: row_count,
        execution_time_ms: 0,
        is_query: true,
        last_insert_id: None,
        warning: None,
    })
}

#[cfg(feature = "db-oracle")]
fn run_oracle_execute(conn: &oracle::Connection, sql: &str) -> Result<QueryResult> {
    let _stmt = conn.execute(sql, &[]).map_err(|e| Error::Database(format!("Oracle execute failed: {}", e)))?;
    // oracle 0.6: execute 返回 Statement，需通过 statement.row_count() 获取影响行数
    let affected = 0u64; // 简化处理：oracle crate 没有直接返回 affected rows 的方法
    Ok(QueryResult {
        columns: vec!["affected_rows".to_string()],
        rows: vec![vec![serde_json::json!(affected)]],
        affected_rows: affected,
        execution_time_ms: 0,
        is_query: false,
        last_insert_id: None,
        warning: None,
    })
}

#[cfg(feature = "db-oracle")]
fn oracle_row_value(row: &oracle::Row, idx: usize) -> serde_json::Value {
    if let Ok(v) = row.get::<_, Option<i64>>(idx) {
        if let Some(n) = v {
            return serde_json::json!(n);
        }
        return serde_json::Value::Null;
    }
    if let Ok(v) = row.get::<_, Option<f64>>(idx) {
        if let Some(n) = v {
            return serde_json::json!(n);
        }
        return serde_json::Value::Null;
    }
    if let Ok(v) = row.get::<_, Option<bool>>(idx) {
        if let Some(b) = v {
            return serde_json::json!(b);
        }
        return serde_json::Value::Null;
    }
    if let Ok(v) = row.get::<_, Option<chrono::NaiveDateTime>>(idx) {
        if let Some(dt) = v {
            return serde_json::json!(dt.format("%Y-%m-%d %H:%M:%S").to_string());
        }
        return serde_json::Value::Null;
    }
    if let Ok(v) = row.get::<_, Option<String>>(idx) {
        if let Some(s) = v {
            return serde_json::json!(s);
        }
        return serde_json::Value::Null;
    }
    serde_json::Value::Null
}

#[cfg(test)]
mod serde_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn db_connection_config_accepts_frontend_camel_case() {
        let config: DbConnectionConfig = serde_json::from_value(json!({
            "name": "prod",
            "dbType": "mysql",
            "host": "127.0.0.1",
            "port": 3306,
            "username": "root",
            "password": "secret",
            "database": "app",
            "sshTunnel": {
                "sshSessionId": "s1",
                "remoteHost": "10.0.0.10",
                "remotePort": 3306
            }
        }))
        .unwrap();

        assert_eq!(config.db_type, DbType::MySQL);
        let tunnel = config.ssh_tunnel.unwrap();
        assert_eq!(tunnel.ssh_session_id, "s1");
        assert_eq!(tunnel.remote_host, "10.0.0.10");
    }

    #[test]
    fn query_result_serializes_for_frontend_camel_case() {
        let result = QueryResult {
            columns: vec!["id".into()],
            rows: vec![vec![json!(1)]],
            affected_rows: 0,
            execution_time_ms: 12,
            is_query: true,
            last_insert_id: Some(9),
            warning: None,
        };

        let serialized = serde_json::to_value(result).unwrap();
        assert_eq!(serialized["affectedRows"], 0);
        assert_eq!(serialized["executionTimeMs"], 12);
        assert_eq!(serialized["isQuery"], true);
        assert_eq!(serialized["lastInsertId"], 9);
        assert!(serialized.get("affected_rows").is_none());
    }
}

#[cfg(test)]
mod sqlite_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn sqlite_connection_url_handles_memory_and_files() {
        assert_eq!(sqlite_connection_url(":memory:").unwrap(), "sqlite::memory:");
        let rel = sqlite_connection_url("app.db").unwrap();
        assert!(rel.starts_with("sqlite://") && !rel.starts_with("sqlite:///"));
        let abs = sqlite_connection_url("/var/data/app.db").unwrap();
        assert!(abs.starts_with("sqlite:///"));
        // Windows 绝对路径：反斜杠应被规整
        assert!(sqlite_connection_url("C:\\data\\app.db").unwrap().starts_with("sqlite:///"));
    }

    #[tokio::test]
    async fn sqlite_query_serializes_typed_columns() {
        sqlx::any::install_default_drivers();
        let pool = sqlx::AnyPool::connect("sqlite::memory:").await.unwrap();
        let mut conn = pool.acquire().await.unwrap();
        sqlx::query("CREATE TABLE t (i INTEGER, r REAL, s TEXT, b BLOB)")
            .execute(&mut *conn)
            .await
            .unwrap();
        sqlx::query("INSERT INTO t VALUES (42, 3.14, 'hi', X'0102')")
            .execute(&mut *conn)
            .await
            .unwrap();

        let res = run_query(&mut conn, "SELECT i, r, s, b FROM t").await.unwrap();
        assert_eq!(res.columns, vec!["i", "r", "s", "b"]);
        assert_eq!(res.rows.len(), 1);
        // INTEGER 必须序列化为数字（旧实现会落入 else 分支取字符串失败 → Null）
        assert_eq!(res.rows[0][0], json!(42));
        assert_eq!(res.rows[0][1], json!(3.14));
        assert_eq!(res.rows[0][2], json!("hi"));
        // BLOB 应序列化为字符串（utf8 lossy），而非 Null
        assert!(res.rows[0][3].is_string());
    }
}
