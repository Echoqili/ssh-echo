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
pub mod history;
pub mod tunnel;

pub fn register_commands(_app: &AppHandle) -> Result<()> {
    log::info!("🗄️ Database module commands registered");
    Ok(())
}

/// 数据库类型
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum DbType {
    MySQL,
    PostgreSQL,
    SQLite,
    MongoDB,
    Redis,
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

/// 数据库连接元数据（存储在 manager 中）
pub struct DbConnection {
    pub id: String,
    pub config: DbConnectionConfig,
    pub pool: sqlx::MySqlPool,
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
        self.pool.close().await;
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

        // 2. 构建 sqlx 连接 URL（隧道模式下指向 127.0.0.1:local_port）
        let url = build_connection_url(&config, tunnel_handle.as_ref().map(|h| h.local_addr))?;

        // 3. 创建连接池
        let pool = sqlx::mysql::MySqlPoolOptions::new()
            .max_connections(5)
            .acquire_timeout(std::time::Duration::from_secs(10))
            .connect(&url)
            .await
            .map_err(|e| {
                // 连接失败时主动 drop 隧道
                // 错误信息可能包含带密码的连接 URL，落盘/返回前脱敏
                let safe = crate::security::redact_url_password(&e.to_string());
                Error::Database(format!("MySQL connect failed: {}", safe))
            })?;

        // 4. 组装并存储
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

        // 2. 构建 URL
        let url = build_connection_url(&config, tunnel_handle.as_ref().map(|h| h.local_addr))?;

        // 3. 单次连接 + ping（不缓存）
        let pool = sqlx::mysql::MySqlPoolOptions::new()
            .max_connections(1)
            .acquire_timeout(std::time::Duration::from_secs(5))
            .connect(&url)
            .await
            .map_err(|e| {
                let safe = crate::security::redact_url_password(&e.to_string());
                Error::Database(format!("Connection failed: {}", safe))
            })?;

        let ping_result = sqlx::query("SELECT 1")
            .execute(&pool)
            .await
            .map_err(|e| Error::Database(format!("Ping failed: {}", e)));

        // 立即关闭（不进入 manager）
        pool.close().await;
        // tunnel_handle drop 时自动关闭

        ping_result?;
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

    let rows = sqlx::query("SHOW DATABASES")
        .fetch_all(&conn.pool)
        .await
        .map_err(|e| Error::Database(format!("List databases failed: {}", e)))?;

    let dbs: Vec<String> = rows
        .iter()
        .map(|row| {
            use sqlx::Row;
            row.try_get::<String, _>(0).unwrap_or_default()
        })
        .filter(|s| !s.is_empty())
        .collect();

    Ok(dbs)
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

    // 切换到指定数据库
    sqlx::query(&format!("USE `{}`", database.replace('`', "``")))
        .execute(&conn.pool)
        .await
        .map_err(|e| Error::Database(format!("USE database failed: {}", e)))?;

    let rows = sqlx::query(
        "SELECT TABLE_NAME, TABLE_TYPE, TABLE_ROWS \
         FROM information_schema.TABLES \
         WHERE TABLE_SCHEMA = ? \
         ORDER BY TABLE_NAME"
    )
    .bind(&database)
    .fetch_all(&conn.pool)
    .await
    .map_err(|e| Error::Database(format!("List tables failed: {}", e)))?;

    let tables: Vec<TableInfo> = rows
        .iter()
        .map(|row| {
            use sqlx::Row;
            TableInfo {
                name: row.try_get("TABLE_NAME").unwrap_or_default(),
                schema: Some(database.clone()),
                table_type: row.try_get("TABLE_TYPE").unwrap_or_default(),
                rows: row.try_get::<Option<u64>, _>("TABLE_ROWS").unwrap_or(None),
            }
        })
        .collect();

    Ok(tables)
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

    let rows = sqlx::query(
        "SELECT COLUMN_NAME, DATA_TYPE, IS_NULLABLE, COLUMN_KEY, COLUMN_DEFAULT \
         FROM information_schema.COLUMNS \
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? \
         ORDER BY ORDINAL_POSITION"
    )
    .bind(&database)
    .bind(&table)
    .fetch_all(&conn.pool)
    .await
    .map_err(|e| Error::Database(format!("Describe table failed: {}", e)))?;

    let columns: Vec<ColumnInfo> = rows
        .iter()
        .map(|row| {
            use sqlx::Row;
            ColumnInfo {
                name: row.try_get("COLUMN_NAME").unwrap_or_default(),
                data_type: row.try_get("DATA_TYPE").unwrap_or_default(),
                nullable: row.try_get::<String, _>("IS_NULLABLE").unwrap_or_default() == "YES",
                is_primary_key: row.try_get::<String, _>("COLUMN_KEY").unwrap_or_default() == "PRI",
                default_value: row.try_get::<Option<String>, _>("COLUMN_DEFAULT").unwrap_or(None),
            }
        })
        .collect();

    Ok(columns)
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
    let mut mysql_conn = conn.pool.acquire().await
        .map_err(|e| Error::Database(format!("Acquire connection failed: {}", e)))?;
    let backend_pid = mysql_connection_id(&mut mysql_conn).await.ok();
    let ssh_session = conn
        .config
        .ssh_tunnel
        .as_ref()
        .map(|tunnel| tunnel.ssh_session_id.clone())
        .unwrap_or_default();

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

    // 执行 + 记录历史
    let result: Result<QueryResult> = if is_query {
        run_query(&mut mysql_conn, &sql).await
    } else {
        run_execute(&mut mysql_conn, &sql).await
    };

    cancel_registry.lock().await.complete(&query_id);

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

    if active.db_type != DbType::MySQL {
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

    sqlx::query(&command)
        .execute(&conn.pool)
        .await
        .map_err(|e| Error::Database(format!("Cancel query failed: {}", e)))?;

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

async fn mysql_connection_id(
    conn: &mut sqlx::pool::PoolConnection<sqlx::MySql>,
) -> Result<String> {
    use sqlx::Row;

    let row = sqlx::query("SELECT CONNECTION_ID()")
        .fetch_one(&mut **conn)
        .await
        .map_err(|e| Error::Database(format!("Read connection id failed: {}", e)))?;
    let id = row
        .try_get::<u64, _>(0)
        .map_err(|e| Error::Database(format!("Parse connection id failed: {}", e)))?;

    Ok(id.to_string())
}

async fn run_query(
    conn: &mut sqlx::pool::PoolConnection<sqlx::MySql>,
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
                                if type_name == "INT" || type_name == "BIGINT" {
                                    row.try_get::<i64, _>(i).map(serde_json::Value::from).unwrap_or(serde_json::Value::Null)
                                } else if type_name == "FLOAT" || type_name == "DOUBLE" || type_name == "DECIMAL" {
                                    row.try_get::<f64, _>(i).map(serde_json::Value::from).unwrap_or(serde_json::Value::Null)
                                } else if type_name == "BOOLEAN" || type_name == "BOOL" {
                                    row.try_get::<bool, _>(i).map(serde_json::Value::from).unwrap_or(serde_json::Value::Null)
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
    conn: &mut sqlx::pool::PoolConnection<sqlx::MySql>,
    sql: &str,
) -> Result<QueryResult> {
    let start = Instant::now();
    let result = sqlx::query(sql)
        .execute(&mut **conn)
        .await
        .map_err(|e| Error::Database(format!("Execute failed: {}", e)))?;

    Ok(QueryResult {
        columns: vec![],
        rows: vec![],
        affected_rows: result.rows_affected(),
        execution_time_ms: start.elapsed().as_millis() as u64,
        is_query: false,
        last_insert_id: Some(result.last_insert_id()),
        warning: None,
    })
}

/// 列出所有活跃数据库连接
#[tauri::command]
pub async fn db_list_connections(manager: State<'_, DbManager>) -> Result<Vec<String>> {
    Ok(manager.list().await)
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

/// 构建 MySQL 连接 URL
fn build_connection_url(
    config: &DbConnectionConfig,
    tunnel_local_addr: Option<std::net::SocketAddr>,
) -> Result<String> {
    if config.db_type != DbType::MySQL {
        return Err(Error::Database(format!(
            "Database type {:?} not yet supported in v0.4",
            config.db_type
        )));
    }

    let password = config.password.as_deref().unwrap_or("");
    let database = config.database.as_deref().unwrap_or("");

    // 隧道模式下，DB 驱动连接本地监听端口（由 tunnel.rs 转发到内网 DB）
    let (host, port) = match tunnel_local_addr {
        Some(addr) => (addr.ip().to_string(), addr.port()),
        None => (config.host.clone(), config.port),
    };

    Ok(format!(
        "mysql://{}:{}@{}:{}/{}",
        urlencoding(&config.username),
        urlencoding(password),
        host,
        port,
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
