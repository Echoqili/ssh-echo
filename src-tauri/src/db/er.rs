//! ER 图 schema 内省命令
//!
//! 仅 SQL 库（MySQL / PostgreSQL / Oscar / SQLite）支持：
//! - 一次返回全库「表结构（列 + 主键）」与「外键关系」，供前端自绘 ER 图。
//! - NoSQL（Redis / MongoDB / InfluxDB）未定义表/外键概念，返回明确错误。
//! - Oracle 因需要 Instant Client 运行时且为 feature-gated，暂不实现，返回明确错误。
//!
//! 设计取舍：不引入任何图布局/可视化第三方库（避免供应链风险），外键关系由
//! 前端 ErDiagram 组件自绘 SVG 连线。后端只负责把"数据库级"元数据聚合成单一结构。

use serde::{Deserialize, Serialize};
use tauri::State;

use super::{DbManager, DbPool, DbType};
use crate::{Error, Result};

/// ER 图中的单表结构（列清单）
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ErColumn {
    pub name: String,
    pub data_type: String,
    pub is_primary_key: bool,
}

/// ER 图中的一张表
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ErTable {
    pub name: String,
    pub columns: Vec<ErColumn>,
}

/// ER 图中的一条外键关系（从 from 指向 to）
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ErForeignKey {
    pub from_table: String,
    pub from_column: String,
    pub to_table: String,
    pub to_column: String,
}

/// 整个数据库的 ER schema
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ErSchema {
    pub database: String,
    pub tables: Vec<ErTable>,
    pub foreign_keys: Vec<ErForeignKey>,
}

/// 一次性获取某个数据库的完整 ER schema（表结构 + 外键）
#[tauri::command]
pub async fn db_get_er_schema(
    manager: State<'_, DbManager>,
    conn_id: String,
    database: String,
) -> Result<ErSchema> {
    let conn = manager
        .get(&conn_id)
        .await
        .ok_or_else(|| Error::Other(format!("Connection not found: {}", conn_id)))?;

    match &conn.pool {
        DbPool::Sql(pool) => {
            let table_names = list_er_tables(pool, conn.config.db_type, &database).await?;
            let mut tables = Vec::with_capacity(table_names.len());
            let mut foreign_keys = Vec::new();
            for tname in &table_names {
                let columns = describe_er_columns(pool, conn.config.db_type, &database, tname).await?;
                let fks = read_foreign_keys(pool, conn.config.db_type, &database, tname).await?;
                foreign_keys.extend(fks);
                tables.push(ErTable {
                    name: tname.clone(),
                    columns,
                });
            }
            Ok(ErSchema {
                database,
                tables,
                foreign_keys,
            })
        }
        #[cfg(feature = "db-oracle")]
        DbPool::Oracle(_conn) => Err(Error::Database(
            "Oracle ER schema is not yet implemented (requires Oracle Instant Client runtime)".into(),
        )),
        _ => Err(Error::Database(format!(
            "ER schema visualization is only supported for SQL databases, not {:?}",
            conn.config.db_type
        ))),
    }
}

/// 列出数据库中的表名（SQL 库专有）
async fn list_er_tables(
    pool: &sqlx::AnyPool,
    db_type: DbType,
    database: &str,
) -> Result<Vec<String>> {
    if matches!(db_type, DbType::SQLite) {
        let rows = sqlx::query(
            "SELECT name FROM sqlite_master \
             WHERE type = 'table' AND name NOT LIKE 'sqlite_%' \
             ORDER BY name",
        )
        .fetch_all(pool)
        .await
        .map_err(|e| Error::Database(format!("ER list tables failed: {}", e)))?;
        return Ok(rows
            .iter()
            .map(|row| {
                use sqlx::Row;
                row.try_get::<String, _>("name").unwrap_or_default()
            })
            .filter(|s| !s.is_empty())
            .collect());
    }

    let rows = match db_type {
        DbType::MySQL => sqlx::query(
            "SELECT TABLE_NAME FROM information_schema.TABLES \
             WHERE TABLE_SCHEMA = ? \
             ORDER BY TABLE_NAME",
        )
        .bind(database)
        .fetch_all(pool)
        .await
        .map_err(|e| Error::Database(format!("ER list tables failed: {}", e)))?,
        DbType::PostgreSQL | DbType::Oscar => sqlx::query(
            "SELECT table_name::text FROM information_schema.tables \
             WHERE table_catalog = ? AND table_schema = 'public' \
             ORDER BY table_name",
        )
        .bind(database)
        .fetch_all(pool)
        .await
        .map_err(|e| Error::Database(format!("ER list tables failed: {}", e)))?,
        _ => {
            return Err(Error::Database(format!(
                "ER list tables not supported for {:?}",
                db_type
            )))
        }
    };

    let names: Vec<String> = rows
        .iter()
        .map(|row| {
            use sqlx::Row;
            row.try_get::<String, _>(0).unwrap_or_default()
        })
        .filter(|s| !s.is_empty())
        .collect();
    Ok(names)
}

/// 描述单表的列（SQL 库专有）
async fn describe_er_columns(
    pool: &sqlx::AnyPool,
    db_type: DbType,
    database: &str,
    table: &str,
) -> Result<Vec<ErColumn>> {
    if matches!(db_type, DbType::SQLite) {
        let safe = table.replace('"', "\"\"");
        let rows = sqlx::query(&format!("PRAGMA table_info(\"{}\")", safe))
            .fetch_all(pool)
            .await
            .map_err(|e| Error::Database(format!("ER describe table failed: {}", e)))?;
        return Ok(rows
            .iter()
            .map(|row| {
                use sqlx::Row;
                let pk: i64 = row.try_get::<i64, _>("pk").unwrap_or(0);
                ErColumn {
                    name: row.try_get::<String, _>("name").unwrap_or_default(),
                    data_type: row.try_get::<String, _>("type").unwrap_or_default(),
                    is_primary_key: pk > 0,
                }
            })
            .collect());
    }

    let rows = match db_type {
        DbType::MySQL => sqlx::query(
            "SELECT COLUMN_NAME, DATA_TYPE, COLUMN_KEY \
             FROM information_schema.COLUMNS \
             WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? \
             ORDER BY ORDINAL_POSITION",
        )
        .bind(database)
        .bind(table)
        .fetch_all(pool)
        .await
        .map_err(|e| Error::Database(format!("ER describe table failed: {}", e)))?,
        DbType::PostgreSQL | DbType::Oscar => sqlx::query(
            "SELECT columns.column_name::text, columns.data_type::text, \
             CASE WHEN tc.constraint_type = 'PRIMARY KEY' THEN 'PRI' ELSE '' END as column_key \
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
             ORDER BY columns.ordinal_position",
        )
        .bind(database)
        .bind(table)
        .fetch_all(pool)
        .await
        .map_err(|e| Error::Database(format!("ER describe table failed: {}", e)))?,
        _ => {
            return Err(Error::Database(format!(
                "ER describe table not supported for {:?}",
                db_type
            )))
        }
    };

    let columns: Vec<ErColumn> = rows
        .iter()
        .map(|row| {
            use sqlx::Row;
            ErColumn {
                name: row
                    .try_get::<String, _>("column_name")
                    .unwrap_or_else(|_| row.try_get::<String, _>("COLUMN_NAME").unwrap_or_default()),
                data_type: row
                    .try_get::<String, _>("data_type")
                    .unwrap_or_else(|_| row.try_get::<String, _>("DATA_TYPE").unwrap_or_default()),
                is_primary_key: row.try_get::<String, _>("column_key").unwrap_or_default() == "PRI",
            }
        })
        .collect();
    Ok(columns)
}

/// 读取单表的外键关系（SQL 库专有）
async fn read_foreign_keys(
    pool: &sqlx::AnyPool,
    db_type: DbType,
    database: &str,
    table: &str,
) -> Result<Vec<ErForeignKey>> {
    let rows = match db_type {
        DbType::SQLite => {
            let safe = table.replace('"', "\"\"");
            sqlx::query(&format!("PRAGMA foreign_key_list(\"{}\")", safe))
                .fetch_all(pool)
                .await
                .map_err(|e| Error::Database(format!("ER read FK failed: {}", e)))?
        }
        DbType::MySQL => sqlx::query(
            "SELECT kcu.TABLE_NAME AS table_name, kcu.COLUMN_NAME AS column_name, \
             kcu.REFERENCED_TABLE_NAME AS ref_table, kcu.REFERENCED_COLUMN_NAME AS ref_column \
             FROM information_schema.KEY_COLUMN_USAGE kcu \
             JOIN information_schema.TABLE_CONSTRAINTS tc \
                 ON tc.CONSTRAINT_SCHEMA = kcu.CONSTRAINT_SCHEMA \
                 AND tc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME \
             WHERE tc.CONSTRAINT_TYPE = 'FOREIGN KEY' \
                 AND kcu.TABLE_SCHEMA = ? AND kcu.TABLE_NAME = ? \
                 AND kcu.REFERENCED_TABLE_NAME IS NOT NULL",
        )
        .bind(database)
        .bind(table)
        .fetch_all(pool)
        .await
        .map_err(|e| Error::Database(format!("ER read FK failed: {}", e)))?,
        DbType::PostgreSQL | DbType::Oscar => sqlx::query(
            "SELECT kcu.table_name::text AS table_name, kcu.column_name::text AS column_name, \
             ccu.table_name::text AS ref_table, ccu.column_name::text AS ref_column \
             FROM information_schema.table_constraints tc \
             JOIN information_schema.key_column_usage kcu \
                 ON kcu.constraint_name = tc.constraint_name \
                 AND kcu.table_schema = tc.table_schema \
             JOIN information_schema.constraint_column_usage ccu \
                 ON ccu.constraint_name = tc.constraint_name \
                 AND ccu.table_schema = tc.table_schema \
             WHERE tc.constraint_type = 'FOREIGN KEY' \
                 AND tc.table_catalog = ? AND tc.table_schema = 'public' AND tc.table_name = ?",
        )
        .bind(database)
        .bind(table)
        .fetch_all(pool)
        .await
        .map_err(|e| Error::Database(format!("ER read FK failed: {}", e)))?,
        _ => {
            return Err(Error::Database(format!(
                "ER read FK not supported for {:?}",
                db_type
            )))
        }
    };

    let mut fks = Vec::new();
    for row in &rows {
        use sqlx::Row;
        if matches!(db_type, DbType::SQLite) {
            // PRAGMA foreign_key_list 列：table=被引用表, from=本表列, to=被引用列
            let to_table: String = row.try_get::<String, _>("table").unwrap_or_default();
            let from_column: String = row.try_get::<String, _>("from").unwrap_or_default();
            let to_column: String = row.try_get::<String, _>("to").unwrap_or_default();
            if !to_table.is_empty() {
                fks.push(ErForeignKey {
                    from_table: table.to_string(),
                    from_column,
                    to_table,
                    to_column,
                });
            }
        } else {
            let from_table: String = row
                .try_get::<String, _>("table_name")
                .unwrap_or_else(|_| row.try_get::<String, _>("TABLE_NAME").unwrap_or_default());
            let from_column: String = row
                .try_get::<String, _>("column_name")
                .unwrap_or_else(|_| row.try_get::<String, _>("COLUMN_NAME").unwrap_or_default());
            let to_table: String = row
                .try_get::<String, _>("ref_table")
                .unwrap_or_else(|_| row.try_get::<String, _>("REFERENCED_TABLE_NAME").unwrap_or_default());
            let to_column: String = row
                .try_get::<String, _>("ref_column")
                .unwrap_or_else(|_| row.try_get::<String, _>("REFERENCED_COLUMN_NAME").unwrap_or_default());
            if !to_table.is_empty() {
                fks.push(ErForeignKey {
                    from_table,
                    from_column,
                    to_table,
                    to_column,
                });
            }
        }
    }
    Ok(fks)
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn sqlite_pool() -> sqlx::AnyPool {
        sqlx::any::install_default_drivers();
        // max_connections(1) 确保内存库在池内所有查询间共享，
        // 否则 sqlite::memory: 每次取连接都会得到独立的空库。
        sqlx::any::AnyPoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn er_schema_sqlite_reads_tables_columns_and_fks() {
        let pool = sqlite_pool().await;
        sqlx::query("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL)")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query(
            "CREATE TABLE posts (id INTEGER PRIMARY KEY, title TEXT, user_id INTEGER, \
             FOREIGN KEY(user_id) REFERENCES users(id))",
        )
        .execute(&pool)
        .await
        .unwrap();

        let tables = list_er_tables(&pool, DbType::SQLite, "").await.unwrap();
        assert_eq!(tables.len(), 2);
        assert!(tables.contains(&"users".to_string()));
        assert!(tables.contains(&"posts".to_string()));

        let users_cols = describe_er_columns(&pool, DbType::SQLite, "", "users")
            .await
            .unwrap();
        let id_col = users_cols.iter().find(|c| c.name == "id").unwrap();
        assert!(id_col.is_primary_key);
        assert_eq!(id_col.data_type.to_uppercase(), "INTEGER");
        let name_col = users_cols.iter().find(|c| c.name == "name").unwrap();
        assert!(!name_col.is_primary_key);

        let fks = read_foreign_keys(&pool, DbType::SQLite, "", "posts")
            .await
            .unwrap();
        assert_eq!(fks.len(), 1);
        assert_eq!(fks[0].from_table, "posts");
        assert_eq!(fks[0].from_column, "user_id");
        assert_eq!(fks[0].to_table, "users");
        assert_eq!(fks[0].to_column, "id");
    }
}
