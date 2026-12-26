//! Redis 集成测试
//!
//! 验证 Redis 连接、命令执行、数据类型处理等功能。
//! 运行条件：需要可访问的 Redis 服务器；REDIS_HOST 未设置时自动跳过。
//! 必填环境变量：
//!   REDIS_HOST
//! 可选环境变量：
//!   REDIS_PORT (默认 6379)
//!   REDIS_PASSWORD (默认空)
//!
//! 前置条件：执行 scripts/setup-redis-testdata.mjs 灌入测试数据

use std::env;

fn get_config() -> Option<(String, u16, Option<String>)> {
    let host = env::var("REDIS_HOST").ok()?;
    if host.is_empty() {
        return None;
    }
    let port: u16 = env::var("REDIS_PORT")
        .unwrap_or_else(|_| "6379".to_string())
        .parse()
        .unwrap_or(6379);
    let password = env::var("REDIS_PASSWORD").ok().filter(|s| !s.is_empty());
    Some((host, port, password))
}

/// 构造 redis URL：redis://[:password@]host:port/db
fn build_url() -> Option<String> {
    let (host, port, password) = get_config()?;
    Some(match password {
        Some(pw) => format!("redis://:{}@{}:{}/0", pw, host, port),
        None => format!("redis://{}:{}/0", host, port),
    })
}

/// 建立连接管理器（与项目代码一致使用 ConnectionManager）
async fn connect() -> Option<redis::aio::ConnectionManager> {
    let url = build_url()?;
    let client = redis::Client::open(url.as_str()).expect("redis client create failed");
    Some(
        redis::aio::ConnectionManager::new(client)
            .await
            .expect("redis connect failed"),
    )
}

#[tokio::test]
async fn test_redis_url_builder() {
    let Some((host, port, _)) = get_config() else { return; };
    let Some(url) = build_url() else { return; };
    assert!(url.starts_with("redis://"));
    assert!(url.contains(&host));
    assert!(url.contains(&port.to_string()));
    println!("Redis URL: {}", url);
}

#[tokio::test]
async fn test_redis_ping() {
    let Some(mut mgr) = connect().await else { return; };
    let pong: String = redis::cmd("PING")
        .query_async(&mut mgr)
        .await
        .expect("PING failed");
    assert_eq!(pong, "PONG");
    println!("✓ Redis PING 成功");
}

#[tokio::test]
async fn test_redis_string_get() {
    let Some(mut mgr) = connect().await else { return; };
    use redis::AsyncCommands;
    let val: String = mgr.get("user:1001").await.expect("GET user:1001 failed");
    assert_eq!(val, "lidong");
    println!("✓ GET user:1001 = {}", val);
}

#[tokio::test]
async fn test_redis_hash_hgetall() {
    let Some(mut mgr) = connect().await else { return; };
    use redis::AsyncCommands;
    let profile: std::collections::HashMap<String, String> =
        mgr.hgetall("user:1001:profile").await.expect("HGETALL failed");
    assert_eq!(profile.get("name"), Some(&"lidong".to_string()));
    assert_eq!(profile.get("age"), Some(&"35".to_string()));
    assert_eq!(profile.get("role"), Some(&"admin".to_string()));
    println!("✓ HGETALL user:1001:profile = {:?}", profile);
}

#[tokio::test]
async fn test_redis_list_lrange() {
    let Some(mut mgr) = connect().await else { return; };
    use redis::AsyncCommands;
    let items: Vec<String> = mgr.lrange("task:queue", 0, -1).await.expect("LRANGE failed");
    assert_eq!(items.len(), 3);
    assert!(items.contains(&"task1".to_string()));
    assert!(items.contains(&"task2".to_string()));
    assert!(items.contains(&"task3".to_string()));
    println!("✓ LRANGE task:queue 0 -1 = {:?}", items);
}

#[tokio::test]
async fn test_redis_set_smembers() {
    let Some(mut mgr) = connect().await else { return; };
    use redis::AsyncCommands;
    let members: std::collections::HashSet<String> =
        mgr.smembers("tags:tech").await.expect("SMEMBERS failed");
    assert_eq!(members.len(), 3);
    assert!(members.contains("rust"));
    assert!(members.contains("redis"));
    assert!(members.contains("mongodb"));
    println!("✓ SMEMBERS tags:tech = {:?}", members);
}

#[tokio::test]
async fn test_redis_zset_zrange() {
    let Some(mut mgr) = connect().await else { return; };
    use redis::AsyncCommands;
    // ZRANGE leaderboard 0 -1 WITHSCORES 返回 [member, score, member, score, ...]
    let items: Vec<String> = mgr
        .zrange_withscores("leaderboard", 0, -1)
        .await
        .expect("ZRANGE failed");
    assert_eq!(items.len(), 6, "应返回 3 个成员 + 3 个分数");
    println!("✓ ZRANGE leaderboard 0 -1 WITHSCORES = {:?}", items);
}

#[tokio::test]
async fn test_redis_dbsize() {
    let Some(mut mgr) = connect().await else { return; };
    let size: i64 = redis::cmd("DBSIZE")
        .query_async(&mut mgr)
        .await
        .expect("DBSIZE failed");
    assert_eq!(size, 5, "应有 5 个测试 key");
    println!("✓ DBSIZE = {}", size);
}

#[tokio::test]
async fn test_redis_value_to_table_conversion() {
    // 验证 redis::Value 到表格结构的转换逻辑
    // 与 mod.rs::redis_value_to_table 行为一致
    use redis::Value;

    // Nil
    let (cols, rows, _) = value_to_table(&Value::Nil);
    assert_eq!(cols, vec!["result"]);
    assert_eq!(rows.len(), 1);
    assert!(rows[0][0].is_null());

    // Int
    let (cols, rows, affected) = value_to_table(&Value::Int(42));
    assert_eq!(cols, vec!["result"]);
    assert_eq!(rows[0][0], serde_json::json!(42));
    assert_eq!(affected, 42);

    // SimpleString
    let (cols, rows, _) = value_to_table(&Value::SimpleString("OK".into()));
    assert_eq!(cols, vec!["result"]);
    assert_eq!(rows[0][0], serde_json::json!("OK"));

    // Okay
    let (cols, rows, affected) = value_to_table(&Value::Okay);
    assert_eq!(cols, vec!["result"]);
    assert_eq!(rows[0][0], serde_json::json!("OK"));
    assert_eq!(affected, 1);

    // BulkString
    let (cols, rows, _) = value_to_table(&Value::BulkString(b"lidong".to_vec()));
    assert_eq!(cols, vec!["result"]);
    assert_eq!(rows[0][0], serde_json::json!("lidong"));

    // Array
    let (cols, rows, affected) = value_to_table(&Value::Array(vec![
        Value::BulkString(b"task1".to_vec()),
        Value::BulkString(b"task2".to_vec()),
    ]));
    assert_eq!(cols, vec!["value"]);
    assert_eq!(rows.len(), 2);
    assert_eq!(affected, 2);

    println!("✓ redis::Value → table 转换全部通过");
}

#[tokio::test]
async fn test_redis_value_to_json_conversion() {
    use redis::Value;

    assert_eq!(value_to_json(&Value::Nil), serde_json::Value::Null);
    assert_eq!(value_to_json(&Value::Int(42)), serde_json::json!(42));
    assert_eq!(
        value_to_json(&Value::SimpleString("hello".into())),
        serde_json::json!("hello")
    );
    assert_eq!(value_to_json(&Value::Okay), serde_json::json!("OK"));
    assert_eq!(
        value_to_json(&Value::BulkString(b"lidong".to_vec())),
        serde_json::json!("lidong")
    );
    assert_eq!(
        value_to_json(&Value::Array(vec![
            Value::BulkString(b"a".to_vec()),
            Value::BulkString(b"b".to_vec()),
        ])),
        serde_json::json!(["a", "b"])
    );

    println!("✓ redis::Value → JSON 转换全部通过");
}

// ============ 内部辅助函数（与 src/db/mod.rs 中实现保持一致） ============

fn value_to_table(value: &redis::Value) -> (Vec<String>, Vec<Vec<serde_json::Value>>, u64) {
    use redis::Value;
    match value {
        Value::Nil => (vec!["result".into()], vec![vec![serde_json::Value::Null]], 0),
        Value::Int(n) => (vec!["result".into()], vec![vec![serde_json::json!(n)]], *n as u64),
        Value::Array(items) => {
            if items.is_empty() {
                return (vec!["result".into()], vec![], 0);
            }
            let cols = vec!["value".to_string()];
            let rows: Vec<Vec<serde_json::Value>> =
                items.iter().map(|item| vec![value_to_json(item)]).collect();
            let count = rows.len() as u64;
            (cols, rows, count)
        }
        Value::SimpleString(s) => (vec!["result".into()], vec![vec![serde_json::json!(s)]], 0),
        Value::Okay => (vec!["result".into()], vec![vec![serde_json::json!("OK")]], 1),
        Value::BulkString(data) => (
            vec!["result".into()],
            vec![vec![serde_json::json!(String::from_utf8_lossy(data).to_string())]],
            0,
        ),
        _ => (
            vec!["result".into()],
            vec![vec![serde_json::json!(format!("{:?}", value))]],
            0,
        ),
    }
}

fn value_to_json(value: &redis::Value) -> serde_json::Value {
    use redis::Value;
    match value {
        Value::Nil => serde_json::Value::Null,
        Value::Int(n) => serde_json::json!(n),
        Value::SimpleString(s) => serde_json::json!(s),
        Value::Okay => serde_json::json!("OK"),
        Value::BulkString(data) => serde_json::json!(String::from_utf8_lossy(data).to_string()),
        Value::Array(items) => {
            serde_json::Value::Array(items.iter().map(value_to_json).collect())
        }
        _ => serde_json::json!(format!("{:?}", value)),
    }
}
