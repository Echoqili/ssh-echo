//! Oracle 集成测试
//!
//! 验证 Oracle 数据库连接、表列表、表结构、查询执行等功能。
//! 运行条件：需要可访问的 Oracle 服务器；相关环境变量未设置时自动跳过。
//! 必填环境变量（无默认凭据）：
//!   ORACLE_HOST
//!   ORACLE_USER
//!   ORACLE_PASSWORD
//!   ORACLE_SERVICE
//! 可选环境变量：
//!   ORACLE_PORT (默认 1521)

use std::env;
use std::sync::Arc;

fn get_config() -> Option<(String, u16, String, String, String)> {
    let host = env::var("ORACLE_HOST").ok()?;
    let port: u16 = env::var("ORACLE_PORT")
        .unwrap_or_else(|_| "1521".to_string())
        .parse()
        .unwrap_or(1521);
    let user = env::var("ORACLE_USER").ok()?;
    let password = env::var("ORACLE_PASSWORD").ok()?;
    let service = env::var("ORACLE_SERVICE").ok()?;
    if host.is_empty() || user.is_empty() || password.is_empty() || service.is_empty() {
        return None;
    }
    Some((host, port, user, password, service))
}

fn build_connect_string() -> Option<String> {
    let (host, port, _, _, service) = get_config()?;
    Some(format!("//{}:{}/{}", host, port, service))
}

async fn connect() -> Option<Arc<std::sync::Mutex<oracle::Connection>>> {
    let (_, _, user, password, _) = get_config()?;
    let connect_string = build_connect_string()?;

    let conn = tokio::task::spawn_blocking(move || {
        oracle::Connection::connect(&user, &password, &connect_string)
            .expect("Oracle connect failed")
    })
    .await
    .expect("spawn_blocking join failed");

    Some(Arc::new(std::sync::Mutex::new(conn)))
}

#[tokio::test]
async fn test_oracle_connect_string_builder() {
    let Some((host, port, _, _, service)) = get_config() else { return; };
    let Some(cs) = build_connect_string() else { return; };
    assert!(cs.starts_with("//"));
    assert!(cs.contains(&host));
    assert!(cs.contains(&port.to_string()));
    assert!(cs.contains(&service));
    println!("Connect string (redacted): {} (user: {})", cs, "***");
}

#[tokio::test]
async fn test_oracle_ping() {
    let Some(conn) = connect().await else { return; };
    let conn = Arc::clone(&conn);
    let result = tokio::task::spawn_blocking(move || {
        let conn = conn.lock().unwrap();
        let stmt = conn.query("SELECT 1 FROM DUAL", &[])?;
        for row_result in stmt {
            let _ = row_result?;
        }
        Ok::<(), oracle::Error>(())
    })
    .await
    .expect("join failed");

    assert!(result.is_ok(), "Ping failed: {:?}", result.err());
    println!("✓ Oracle PING 成功 (SELECT 1 FROM DUAL)");
}

#[tokio::test]
async fn test_oracle_list_users() {
    let Some(conn) = connect().await else { return; };
    let conn = Arc::clone(&conn);
    let users: Vec<String> = tokio::task::spawn_blocking(move || {
        let conn = conn.lock().unwrap();
        let sql = "SELECT username FROM all_users ORDER BY username";
        let stmt = conn.query(sql, &[]).expect("query failed");
        let mut result = Vec::new();
        for row_result in stmt {
            let row = row_result.expect("row fetch failed");
            let name: String = row.get(0).unwrap_or_default();
            if !name.is_empty() {
                result.push(name);
            }
        }
        result
    })
    .await
    .expect("join failed");

    println!("✓ 用户列表 ({} 个):", users.len());
    for u in &users {
        println!("  - {}", u);
    }
    assert!(users.len() > 0, "应该至少有一个用户");
    assert!(users.iter().any(|u| u == "SYSTEM"), "SYSTEM 用户应存在");
    assert!(users.iter().any(|u| u == "SYS"), "SYS 用户应存在");
    assert!(users.iter().any(|u| u == "SSHECHO"), "SSHECHO 用户应存在");
}

#[tokio::test]
async fn test_oracle_create_table_and_insert() {
    let Some(conn) = connect().await else { return; };
    let conn = Arc::clone(&conn);

    let result = tokio::task::spawn_blocking(move || {
        let conn = conn.lock().unwrap();

        // 清理旧表（如果存在）
        let _ = conn.execute("DROP TABLE test_users PURGE", &[]);

        // 创建表
        conn.execute(
            "CREATE TABLE test_users (
                id NUMBER(10) PRIMARY KEY,
                username VARCHAR2(50) NOT NULL,
                email VARCHAR2(100),
                created_at DATE DEFAULT SYSDATE
            )",
            &[],
        )
        .expect("CREATE TABLE failed");
        println!("✓ 创建表 test_users 成功");

        // 插入数据
        conn.execute(
            "INSERT INTO test_users (id, username, email) VALUES (1, 'alice', 'alice@test.com')",
            &[],
        )
        .expect("INSERT 1 failed");
        conn.execute(
            "INSERT INTO test_users (id, username, email) VALUES (2, 'bob', 'bob@test.com')",
            &[],
        )
        .expect("INSERT 2 failed");
        conn.execute(
            "INSERT INTO test_users (id, username, email) VALUES (3, 'charlie', 'charlie@test.com')",
            &[],
        )
        .expect("INSERT 3 failed");
        println!("✓ 插入 3 条数据成功");

        // 提交
        conn.commit().expect("COMMIT failed");
        println!("✓ 事务已提交");

        // 查询
        let stmt = conn
            .query("SELECT id, username, email FROM test_users ORDER BY id", &[])
            .expect("SELECT failed");
        let mut rows: Vec<(i64, String, String)> = Vec::new();
        for row_result in stmt {
            let row = row_result.expect("row fetch failed");
            let id: i64 = row.get(0).unwrap_or_default();
            let username: String = row.get(1).unwrap_or_default();
            let email: String = row.get(2).unwrap_or_default();
            rows.push((id, username, email));
        }
        rows
    })
    .await
    .expect("join failed");

    println!("✓ test_users 表数据 ({} 行):", result.len());
    for (id, username, email) in &result {
        println!("  [{}] {} <{}>", id, username, email);
    }

    assert_eq!(result.len(), 3, "应该有 3 条数据");
    assert_eq!(result[0].1, "alice", "第一条应该是 alice");
    assert_eq!(result[2].1, "charlie", "第三条应该是 charlie");
}

#[tokio::test]
async fn test_oracle_list_tables() {
    let Some(conn) = connect().await else { return; };
    let conn = Arc::clone(&conn);
    let Some((_, _, user, _, _)) = get_config() else { return; };
    let schema = user.to_uppercase();

    let tables: Vec<(String, String, Option<i64>)> = tokio::task::spawn_blocking(move || {
        let conn = conn.lock().unwrap();
        let sql = "SELECT table_name, 'TABLE' as table_type, num_rows \
                   FROM all_tables \
                   WHERE owner = :1 \
                   ORDER BY table_name";
        let stmt = conn.query(sql, &[&schema]).expect("query failed");
        let mut result = Vec::new();
        for row_result in stmt {
            let row = row_result.expect("row fetch failed");
            let name: String = row.get(0).unwrap_or_default();
            let table_type: String = row.get(1).unwrap_or_else(|_| "TABLE".to_string());
            let num_rows: Option<i64> = row.get(2).ok();
            result.push((name, table_type, num_rows));
        }
        result
    })
    .await
    .expect("join failed");

    println!("✓ 表列表 ({} 个表):", tables.len());
    for (name, ttype, rows) in &tables {
        let rows_str = rows.map(|r| r.to_string()).unwrap_or_else(|| "?".to_string());
        println!("  - {} ({}) [{} rows]", name, ttype, rows_str);
    }

    assert!(
        tables.iter().any(|(n, _, _)| n == "USERS"),
        "USERS 表应存在"
    );
    assert!(
        tables.iter().any(|(n, _, _)| n == "PRODUCTS"),
        "PRODUCTS 表应存在"
    );
    assert!(
        tables.iter().any(|(n, _, _)| n == "ORDERS"),
        "ORDERS 表应存在"
    );
    assert!(
        tables.iter().any(|(n, _, _)| n == "TEST_USERS"),
        "TEST_USERS 表应存在（来自 create_table 测试）"
    );
}

#[tokio::test]
async fn test_oracle_describe_table() {
    let Some(conn) = connect().await else { return; };
    let conn = Arc::clone(&conn);
    let Some((_, _, user, _, _)) = get_config() else { return; };
    let schema = user.to_uppercase();
    let table = "USERS".to_string();
    let query_table = table.clone();

    let columns: Vec<(String, String, bool, bool, Option<String>)> =
        tokio::task::spawn_blocking(move || {
            let conn = conn.lock().unwrap();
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
            let stmt = conn.query(sql, &[&schema, &query_table]).expect("query failed");
            let mut result = Vec::new();
            for row_result in stmt {
                let row = row_result.expect("row fetch failed");
                let col_name: String = row.get(0).unwrap_or_default();
                let data_type: String = row.get(1).unwrap_or_default();
                let nullable: String = row.get(2).unwrap_or_else(|_| "Y".to_string());
                let default_val: Option<String> = row.get(3).ok();
                let is_pk: String = row.get(4).unwrap_or_else(|_| "NO".to_string());
                result.push((
                    col_name,
                    data_type,
                    nullable == "Y",
                    is_pk == "YES",
                    default_val,
                ));
            }
            result
        })
        .await
        .expect("join failed");

    println!("✓ {} 表结构:", table);
    for (name, dtype, nullable, is_pk, default) in &columns {
        let pk_marker = if *is_pk { " [PK]" } else { "" };
        let null_marker = if *nullable { " NULL" } else { " NOT NULL" };
        let default_str = default
            .as_ref()
            .map(|d| format!(" DEFAULT {}", d))
            .unwrap_or_default();
        println!(
            "  - {} {}{}{}{}",
            name, dtype, null_marker, pk_marker, default_str
        );
    }

    assert!(columns.iter().any(|(n, _, _, _, _)| n == "ID"), "缺少 ID 列");
    assert!(
        columns.iter().any(|(n, _, _, _, _)| n == "USERNAME"),
        "缺少 USERNAME 列"
    );
    assert!(
        columns.iter().any(|(n, _, _, _, _)| n == "EMAIL"),
        "缺少 EMAIL 列"
    );
    assert!(
        columns.iter().any(|(_, _, _, pk, _)| *pk),
        "未找到主键"
    );
}

#[tokio::test]
async fn test_oracle_select_users() {
    let Some(conn) = connect().await else { return; };
    let conn = Arc::clone(&conn);

    let users: Vec<(i64, String, String)> = tokio::task::spawn_blocking(move || {
        let conn = conn.lock().unwrap();
        let stmt = conn
            .query("SELECT id, username, email FROM users ORDER BY id", &[])
            .expect("SELECT failed");
        let mut result = Vec::new();
        for row_result in stmt {
            let row = row_result.expect("row fetch failed");
            let id: i64 = row.get(0).unwrap_or_default();
            let username: String = row.get(1).unwrap_or_default();
            let email: String = row.get(2).unwrap_or_default();
            result.push((id, username, email));
        }
        result
    })
    .await
    .expect("join failed");

    println!("✓ users 表数据 ({} 行):", users.len());
    for (id, username, email) in &users {
        println!("  [{}] {} <{}>", id, username, email);
    }

    assert_eq!(users.len(), 5, "应该有 5 个用户");
    assert_eq!(users[0].1, "alice", "第一个用户应该是 alice");
    assert_eq!(users[4].1, "eve", "最后一个用户应该是 eve");
}

#[tokio::test]
async fn test_oracle_select_products() {
    let Some(conn) = connect().await else { return; };
    let conn = Arc::clone(&conn);

    let products: Vec<(String, f64, i64)> = tokio::task::spawn_blocking(move || {
        let conn = conn.lock().unwrap();
        let stmt = conn
            .query("SELECT name, price, stock FROM products ORDER BY id", &[])
            .expect("SELECT failed");
        let mut result = Vec::new();
        for row_result in stmt {
            let row = row_result.expect("row fetch failed");
            let name: String = row.get(0).unwrap_or_default();
            let price: f64 = row.get(1).unwrap_or_default();
            let stock: i64 = row.get(2).unwrap_or_default();
            result.push((name, price, stock));
        }
        result
    })
    .await
    .expect("join failed");

    println!("✓ products 表数据 ({} 行):", products.len());
    for (name, price, stock) in &products {
        println!("  {} - 价格: {:.2}, 库存: {}", name, price, stock);
    }

    assert_eq!(products.len(), 5, "应该有 5 个产品");
}

#[tokio::test]
async fn test_oracle_row_value_conversion() {
    let Some(conn) = connect().await else { return; };
    let conn = Arc::clone(&conn);

    let result: Vec<Vec<serde_json::Value>> = tokio::task::spawn_blocking(move || {
        let conn = conn.lock().unwrap();
        let stmt = conn
            .query(
                "SELECT 123 as int_val, 'hello' as str_val, 3.14 as float_val, \
                       SYSDATE as date_val, CAST(NULL AS VARCHAR2(10)) as null_val \
                FROM DUAL",
                &[],
            )
            .expect("query failed");
        let mut rows: Vec<Vec<serde_json::Value>> = Vec::new();
        for row_result in stmt {
            let row = row_result.expect("row fetch failed");
            let col_count = row.column_info().len();
            let mut row_vals: Vec<serde_json::Value> = Vec::with_capacity(col_count);
            for i in 0..col_count {
                row_vals.push(oracle_row_value(&row, i));
            }
            rows.push(row_vals);
        }
        rows
    })
    .await
    .expect("join failed");

    assert_eq!(result.len(), 1);
    let row = &result[0];
    assert_eq!(row.len(), 5);

    assert!(row[0].is_number(), "int_val 应该是数字: {:?}", row[0]);
    assert_eq!(row[1], serde_json::json!("hello"));
    assert!(row[2].is_number(), "float_val 应该是数字: {:?}", row[2]);
    assert!(row[3].is_string(), "date_val 应该是字符串: {:?}", row[3]);
    assert!(row[4].is_null(), "null_val 应该是 null: {:?}", row[4]);

    println!("✓ Oracle 行值转换测试通过");
    println!("  int_val: {:?}", row[0]);
    println!("  str_val: {:?}", row[1]);
    println!("  float_val: {:?}", row[2]);
    println!("  date_val: {:?}", row[3]);
    println!("  null_val: {:?}", row[4]);
}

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
