//! PostgreSQL 集成测试
//!
//! 验证 PostgreSQL 数据库连接、表列表、表结构、查询执行等功能。
//! 运行条件：需要可访问的 PostgreSQL 服务器。
//! 运行条件：需要可访问的 PostgreSQL 服务器；相关环境变量未设置时自动跳过。
//! 必填环境变量（无默认凭据）：
//!   PG_HOST
//!   PG_USER
//!   PG_PASSWORD
//! 可选环境变量：
//!   PG_PORT (默认 15432)
//!   PG_DATABASE (默认 sshecho)

use std::env;

fn get_config() -> Option<(String, u16, String, String, String)> {
    let host = env::var("PG_HOST").ok()?;
    let port: u16 = env::var("PG_PORT")
        .unwrap_or_else(|_| "15432".to_string())
        .parse()
        .unwrap_or(15432);
    let user = env::var("PG_USER").ok()?;
    let password = env::var("PG_PASSWORD").ok()?;
    let database = env::var("PG_DATABASE").unwrap_or_else(|_| "sshecho".to_string());
    if host.is_empty() || user.is_empty() || password.is_empty() {
        return None;
    }
    Some((host, port, user, password, database))
}

fn build_url() -> Option<String> {
    let (host, port, user, password, database) = get_config()?;
    Some(format!("postgres://{}:{}@{}:{}/{}", user, password, host, port, database))
}

/// 确保安装 sqlx::any 驱动（在 sqlx 0.8 中，AnyPool 需要显式安装驱动）
fn ensure_drivers_installed() {
    use std::sync::Once;
    static INIT: Once = Once::new();
    INIT.call_once(|| {
        sqlx::any::install_default_drivers();
    });
}

#[tokio::test]
async fn test_postgres_connection_url_builder() {
    let Some((host, port, user, _, database)) = get_config() else { return; };
    let Some(url) = build_url() else { return; };
    assert!(url.starts_with("postgres://"));
    assert!(url.contains(&host));
    assert!(url.contains(&port.to_string()));
    println!("Connection URL (redacted): postgres://{}:***@{}:{}/{}", user, host, port, database);
}

#[tokio::test]
async fn test_postgres_real_connect() {
    ensure_drivers_installed();
    let Some((host, port, _, _, _)) = get_config() else { return; };
    let Some(url) = build_url() else { return; };

    println!("Connecting to PostgreSQL at {}:{}...", host, port);

    let pool = sqlx::AnyPool::connect(&url).await;

    match pool {
        Ok(pool) => {
            println!("✓ PostgreSQL 连接成功");

            // 测试 ping
            let ping = sqlx::query("SELECT 1").execute(&pool).await;
            assert!(ping.is_ok(), "Ping failed: {:?}", ping.err());
            println!("✓ Ping 成功");

            // 测试 pg_backend_pid()
            let row = sqlx::query("SELECT pg_backend_pid()")
                .fetch_one(&pool)
                .await
                .expect("pg_backend_pid failed");
            use sqlx::Row;
            let pid: i64 = row.try_get(0).expect("parse pid failed");
            println!("✓ pg_backend_pid() = {}", pid);
            assert!(pid > 0);

            pool.close().await;
        }
        Err(e) => {
            panic!("PostgreSQL 连接失败: {}", e);
        }
    }
}

#[tokio::test]
async fn test_postgres_list_databases() {
    ensure_drivers_installed();
    let Some(url) = build_url() else { return; };
    let pool = sqlx::AnyPool::connect(&url).await.expect("connect failed");

    let rows = sqlx::query(
        "SELECT datname::text FROM pg_database WHERE datistemplate = false AND datallowconn = true"
    )
    .fetch_all(&pool)
    .await
    .expect("list databases failed");

    use sqlx::Row;
    let dbs: Vec<String> = rows
        .iter()
        .map(|row| row.try_get::<String, _>(0).unwrap_or_default())
        .filter(|s| !s.is_empty())
        .collect();

    println!("✓ 数据库列表: {:?}", dbs);
    assert!(dbs.contains(&"sshecho".to_string()), "sshecho 数据库未在列表中");
    assert!(dbs.contains(&"postgres".to_string()), "postgres 默认数据库未在列表中");

    pool.close().await;
}

#[tokio::test]
async fn test_postgres_list_tables() {
    ensure_drivers_installed();
    let Some((_, _, _, _, database)) = get_config() else { return; };
    let Some(url) = build_url() else { return; };
    let pool = sqlx::AnyPool::connect(&url).await.expect("connect failed");

    let rows = sqlx::query(
        "SELECT table_name::text, table_type::text, \
         (reltuples::bigint)::bigint as table_rows \
         FROM information_schema.tables \
         JOIN pg_class ON pg_class.relname = information_schema.tables.table_name \
         WHERE table_catalog = $1 AND table_schema = 'public' \
         ORDER BY table_name"
    )
    .bind(&database)
    .fetch_all(&pool)
    .await
    .expect("list tables failed");

    use sqlx::Row;
    let tables: Vec<String> = rows
        .iter()
        .map(|row| row.try_get::<String, _>(0).unwrap_or_default())
        .collect();

    println!("✓ 表列表: {:?}", tables);
    assert!(tables.contains(&"users".to_string()), "users 表未找到");
    assert!(tables.contains(&"products".to_string()), "products 表未找到");
    assert!(tables.contains(&"orders".to_string()), "orders 表未找到");

    pool.close().await;
}

#[tokio::test]
async fn test_postgres_describe_table() {
    ensure_drivers_installed();
    let Some((_, _, _, _, database)) = get_config() else { return; };
    let Some(url) = build_url() else { return; };
    let pool = sqlx::AnyPool::connect(&url).await.expect("connect failed");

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
         WHERE columns.table_catalog = $1 AND columns.table_schema = 'public' AND columns.table_name = $2 \
         ORDER BY columns.ordinal_position"
    )
    .bind(&database)
    .bind("users")
    .fetch_all(&pool)
    .await
    .expect("describe table failed");

    use sqlx::Row;
    let columns: Vec<(String, String, bool, bool)> = rows
        .iter()
        .map(|row| {
            let name: String = row.try_get(0).unwrap_or_default();
            let data_type: String = row.try_get(1).unwrap_or_default();
            let nullable: bool = row.try_get::<String, _>(2).unwrap_or_default() == "YES";
            let is_pk: bool = row.try_get::<String, _>(3).unwrap_or_default() == "PRI";
            (name, data_type, nullable, is_pk)
        })
        .collect();

    println!("✓ users 表结构:");
    for (name, dtype, nullable, is_pk) in &columns {
        let pk_marker = if *is_pk { " [PK]" } else { "" };
        let null_marker = if *nullable { " NULL" } else { " NOT NULL" };
        println!("  - {} {}{}{}", name, dtype, null_marker, pk_marker);
    }

    assert!(columns.iter().any(|(n, _, _, _)| n == "id"), "缺少 id 列");
    assert!(columns.iter().any(|(n, _, _, _)| n == "username"), "缺少 username 列");
    assert!(columns.iter().any(|(n, _, _, _)| n == "email"), "缺少 email 列");
    assert!(columns.iter().any(|(n, _, _, _)| n == "created_at"), "缺少 created_at 列");
    assert!(columns.iter().any(|(_, _, _, pk)| *pk), "未找到主键");

    pool.close().await;
}

#[tokio::test]
async fn test_postgres_select_users() {
    ensure_drivers_installed();
    let Some(url) = build_url() else { return; };
    let pool = sqlx::AnyPool::connect(&url).await.expect("connect failed");

    let rows = sqlx::query("SELECT id, username, email FROM users ORDER BY id")
        .fetch_all(&pool)
        .await
        .expect("select users failed");

    use sqlx::Row;
    let users: Vec<(i64, String, String)> = rows
        .iter()
        .map(|row| {
            (
                row.try_get(0).unwrap_or_default(),
                row.try_get(1).unwrap_or_default(),
                row.try_get(2).unwrap_or_default(),
            )
        })
        .collect();

    println!("✓ users 表数据 ({} 行):", users.len());
    for (id, username, email) in &users {
        println!("  [{}] {} <{}>", id, username, email);
    }

    assert_eq!(users.len(), 5, "应该有 5 个用户");
    assert_eq!(users[0].1, "alice", "第一个用户应该是 alice");
    assert_eq!(users[4].1, "eve", "最后一个用户应该是 eve");

    pool.close().await;
}

#[tokio::test]
async fn test_postgres_select_products() {
    ensure_drivers_installed();
    let Some(url) = build_url() else { return; };
    let pool = sqlx::AnyPool::connect(&url).await.expect("connect failed");

    let rows = sqlx::query("SELECT name::text, price::text, stock::text FROM products ORDER BY id")
        .fetch_all(&pool)
        .await
        .expect("select products failed");

    use sqlx::Row;
    let products: Vec<(String, String, String)> = rows
        .iter()
        .map(|row| {
            (
                row.try_get(0).unwrap_or_default(),
                row.try_get(1).unwrap_or_default(),
                row.try_get(2).unwrap_or_default(),
            )
        })
        .collect();

    println!("✓ products 表数据 ({} 行):", products.len());
    for (name, price, stock) in &products {
        println!("  {} - 价格: {}, 库存: {}", name, price, stock);
    }

    assert_eq!(products.len(), 5, "应该有 5 个产品");

    pool.close().await;
}

#[tokio::test]
async fn test_postgres_insert_and_rollback() {
    ensure_drivers_installed();
    let Some(url) = build_url() else { return; };
    let pool = sqlx::AnyPool::connect(&url).await.expect("connect failed");

    // 开启事务
    let mut tx = pool.begin().await.expect("begin tx failed");

    // INSERT
    let result = sqlx::query(
        "INSERT INTO users (username, email) VALUES ('test_e2e_user', 'test_e2e@test.com')"
    )
    .execute(&mut *tx)
    .await
    .expect("insert failed");

    assert_eq!(result.rows_affected(), 1, "应该插入 1 行");
    println!("✓ INSERT 成功，受影响行数: {}", result.rows_affected());

    // 验证插入
    let row = sqlx::query("SELECT username FROM users WHERE username = 'test_e2e_user'")
        .fetch_one(&mut *tx)
        .await
        .expect("select failed");
    use sqlx::Row;
    let username: String = row.try_get(0).unwrap_or_default();
    assert_eq!(username, "test_e2e_user");
    println!("✓ 验证插入数据成功: {}", username);

    // 回滚事务，保持测试数据清洁
    tx.rollback().await.expect("rollback failed");
    println!("✓ 事务已回滚，测试数据已清理");

    pool.close().await;
}
