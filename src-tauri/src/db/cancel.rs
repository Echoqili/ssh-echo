//! 数据库查询取消机制
//!
//! 设计参考：BaseMaster 的 KILL QUERY 机制
//!
//! 不同数据库的取消方式：
//! - MySQL:  `KILL QUERY <connection_id>`
//! - PostgreSQL: `SELECT pg_cancel_backend(<pid>)` 或 `pg_terminate_backend`
//! - SQLite: 无（本地引擎，无法取消）
//! - MongoDB: `db.killOp(opId)` 或 `db.currentOp()` + `killOp`
//! - Redis: `CLIENT KILL TYPE normal` 或 `CLIENT KILL ID <id>`

use crate::db::DbType;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;

/// 活跃查询追踪
#[derive(Debug, Clone)]
pub struct ActiveQuery {
    pub id: String,
    pub db_type: DbType,
    pub conn_id: String,
    pub query: String,
    pub started_at: u64,
    pub ssh_session: String,
    /// 数据库 PID/connection_id
    pub backend_pid: Option<String>,
}

/// 取消机制调度器
#[derive(Default)]
pub struct CancelRegistry {
    /// query_id -> ActiveQuery
    queries: HashMap<String, ActiveQuery>,
    /// 取消请求队列
    cancels: Vec<String>,
}

impl CancelRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    /// 注册活跃查询
    pub fn register(&mut self, q: ActiveQuery) {
        self.queries.insert(q.id.clone(), q);
    }

    /// 标记查询完成
    pub fn complete(&mut self, id: &str) {
        self.queries.remove(id);
    }

    /// 列出所有活跃查询
    pub fn list(&self) -> Vec<&ActiveQuery> {
        self.queries.values().collect()
    }

    pub fn get(&self, id: &str) -> Option<ActiveQuery> {
        self.queries.get(id).cloned()
    }

    /// 请求取消（不立即执行）
    pub fn request_cancel(&mut self, id: &str) -> Option<ActiveQuery> {
        let q = self.queries.get(id)?.clone();
        self.cancels.push(id.to_string());
        Some(q)
    }

    /// 取出待执行的取消请求
    pub fn take_cancels(&mut self) -> Vec<String> {
        std::mem::take(&mut self.cancels)
    }
}

/// 取消 SQL 命令生成器
pub fn cancel_command(db_type: DbType, backend_pid: &str) -> String {
    match db_type {
        DbType::MySQL => format!("KILL QUERY {};", backend_pid),
        DbType::PostgreSQL | DbType::Oscar => {
            // pg_cancel_backend 优雅取消，pg_terminate_backend 强制
            // Oscar 兼容 PG 协议，沿用同一命令
            format!("SELECT pg_cancel_backend({});", backend_pid)
        }
        DbType::MongoDB => {
            // MongoDB 用 killOp
            format!("db.killOp({})", backend_pid)
        }
        DbType::SQLite => {
            // SQLite 无远程取消，本地也无法中断
            String::new()
        }
        DbType::Redis => {
            // Redis CLIENT KILL
            format!("CLIENT KILL ID {}", backend_pid)
        }
        DbType::InfluxDB => {
            // InfluxDB HTTP API 无主动取消；通过 reqwest 超时控制
            String::new()
        }
        DbType::Oracle => {
            // Oracle: ALTER SYSTEM KILL SESSION 'sid,serial#'
            // backend_pid 格式约定为 "sid,serial#"
            format!("ALTER SYSTEM KILL SESSION '{}'", backend_pid)
        }
    }
}

fn db_type_str(t: DbType) -> &'static str {
    match t {
        DbType::MySQL => "MySQL",
        DbType::PostgreSQL => "PostgreSQL",
        DbType::Oscar => "Oscar",
        DbType::MongoDB => "MongoDB",
        DbType::SQLite => "SQLite",
        DbType::Redis => "Redis",
        DbType::InfluxDB => "InfluxDB",
        DbType::Oracle => "Oracle",
    }
}

/// 通过 SSH 通道执行取消（生成命令，由调用方实际执行）
///
/// 注意：这需要在同一个 SSH 隧道上执行，
/// 或者通过另一个通道发送（不推荐）
pub async fn cancel_query_via_ssh(
    ssh_session: &str,
    db_type: DbType,
    backend_pid: &str,
) -> Result<String, String> {
    let cmd = cancel_command(db_type, backend_pid);
    if cmd.is_empty() {
        return Err("Database type does not support remote cancellation".into());
    }

    // TODO: 实际通过 SSH 通道执行
    // 这需要 ssh_session 的引用，由调用方传入
    log::info!(
        "Cancelling query on {} (pid={}) via SSH {}: {}",
        db_type_str(db_type),
        backend_pid,
        ssh_session,
        cmd
    );

    Ok(cmd)
}

/// 全局注册表（应用级共享）
pub type SharedRegistry = Arc<Mutex<CancelRegistry>>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_mysql_cancel() {
        let cmd = cancel_command(DbType::MySQL, "12345");
        assert_eq!(cmd, "KILL QUERY 12345;");
    }

    #[test]
    fn test_pg_cancel() {
        let cmd = cancel_command(DbType::PostgreSQL, "67890");
        assert_eq!(cmd, "SELECT pg_cancel_backend(67890);");
    }

    #[test]
    fn test_mongo_cancel() {
        let cmd = cancel_command(DbType::MongoDB, "123");
        assert_eq!(cmd, "db.killOp(123)");
    }

    #[test]
    fn test_register_and_cancel() {
        let mut reg = CancelRegistry::new();
        reg.register(ActiveQuery {
            id: "q1".into(),
            db_type: DbType::MySQL,
            conn_id: "100".into(),
            query: "SELECT * FROM huge".into(),
            started_at: 0,
            ssh_session: "s1".into(),
            backend_pid: Some("12345".into()),
        });
        assert_eq!(reg.list().len(), 1);
        reg.request_cancel("q1");
        let cancels = reg.take_cancels();
        assert_eq!(cancels, vec!["q1".to_string()]);
    }
}
