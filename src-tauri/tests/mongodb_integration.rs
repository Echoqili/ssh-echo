//! MongoDB 集成测试
//!
//! 验证 MongoDB 连接、集合列表、文档查询、命令执行等功能。
//! 运行条件：需要可访问的 MongoDB 7.0 服务器；相关环境变量未设置时自动跳过。
//! 必填环境变量（无默认凭据）：
//!   MONGO_HOST
//!   MONGO_USER
//!   MONGO_PASSWORD
//! 可选环境变量：
//!   MONGO_PORT (默认 27017)
//!   MONGO_AUTH_DB (默认 admin)
//!
//! 前置条件：执行 scripts/setup-mongo-user.mjs 创建用户
//!           执行 scripts/setup-mongodb-testdata.mjs 灌入测试数据

use std::env;

fn get_config() -> Option<(String, u16, String, String, String)> {
    let host = env::var("MONGO_HOST").ok()?;
    let port: u16 = env::var("MONGO_PORT")
        .unwrap_or_else(|_| "27017".to_string())
        .parse()
        .unwrap_or(27017);
    let user = env::var("MONGO_USER").ok()?;
    let password = env::var("MONGO_PASSWORD").ok()?;
    let auth_db = env::var("MONGO_AUTH_DB").unwrap_or_else(|_| "admin".to_string());
    if host.is_empty() || user.is_empty() || password.is_empty() {
        return None;
    }
    Some((host, port, user, password, auth_db))
}

fn build_url() -> Option<String> {
    let (host, port, user, password, auth_db) = get_config()?;
    Some(format!(
        "mongodb://{}:{}@{}:{}/?authSource={}",
        user, password, host, port, auth_db
    ))
}

async fn connect() -> Option<mongodb::Client> {
    let url = build_url()?;
    let mut opts = mongodb::options::ClientOptions::parse(url.as_str())
        .await
        .expect("mongo url parse failed");
    opts.connect_timeout = Some(std::time::Duration::from_secs(10));
    opts.server_selection_timeout = Some(std::time::Duration::from_secs(10));
    Some(mongodb::Client::with_options(opts).expect("mongo client create failed"))
}

#[tokio::test]
async fn test_mongo_url_builder() {
    let Some((host, port, user, _, _)) = get_config() else { return; };
    let Some(url) = build_url() else { return; };
    assert!(url.starts_with("mongodb://"));
    assert!(url.contains(&host));
    assert!(url.contains(&port.to_string()));
    assert!(url.contains(&user));
    println!("MongoDB URL: mongodb://{}:***@{}:{}/", user, host, port);
}

#[tokio::test]
async fn test_mongo_ping() {
    let Some(client) = connect().await else { return; };
    let result = client
        .database("admin")
        .run_command(mongodb::bson::doc! { "ping": 1 })
        .await;
    assert!(result.is_ok(), "Ping failed: {:?}", result.err());
    println!("✓ MongoDB ping 成功");
}

#[tokio::test]
async fn test_mongo_list_databases() {
    let Some(client) = connect().await else { return; };
    let dbs = client
        .list_database_names()
        .await
        .expect("list databases failed");
    println!("✓ 数据库列表: {:?}", dbs);
    assert!(dbs.contains(&"sshecho_test".to_string()), "sshecho_test 数据库未找到");
    assert!(dbs.contains(&"admin".to_string()), "admin 数据库未找到");
}

#[tokio::test]
async fn test_mongo_list_collections() {
    let Some(client) = connect().await else { return; };
    let db = client.database("sshecho_test");
    let collections = db
        .list_collection_names()
        .await
        .expect("list collections failed");
    println!("✓ 集合列表: {:?}", collections);
    assert!(collections.contains(&"users".to_string()), "users 集合未找到");
    assert!(collections.contains(&"products".to_string()), "products 集合未找到");
    assert!(collections.contains(&"orders".to_string()), "orders 集合未找到");
}

#[tokio::test]
async fn test_mongo_count_users() {
    let Some(client) = connect().await else { return; };
    let coll = client
        .database("sshecho_test")
        .collection::<mongodb::bson::Document>("users");
    let count = coll
        .count_documents(mongodb::bson::doc! {})
        .await
        .expect("count failed");
    assert_eq!(count, 3, "应有 3 个用户文档");
    println!("✓ users.count_documents = {}", count);
}

#[tokio::test]
async fn test_mongo_find_user_by_name() {
    let Some(client) = connect().await else { return; };
    let coll = client
        .database("sshecho_test")
        .collection::<mongodb::bson::Document>("users");
    let doc = coll
        .find_one(mongodb::bson::doc! { "name": "lidong" })
        .await
        .expect("find_one failed")
        .expect("lidong 用户未找到");
    let name: &str = doc.get_str("name").expect("name field");
    let age: i32 = doc.get_i32("age").expect("age field");
    let role: &str = doc.get_str("role").expect("role field");
    assert_eq!(name, "lidong");
    assert_eq!(age, 35);
    assert_eq!(role, "admin");
    println!("✓ find_one lidong: name={}, age={}, role={}", name, age, role);
}

#[tokio::test]
async fn test_mongo_find_all_users_sorted() {
    let Some(client) = connect().await else { return; };
    let coll = client
        .database("sshecho_test")
        .collection::<mongodb::bson::Document>("users");
    use futures::stream::TryStreamExt;
    let mut cursor = coll
        .find(mongodb::bson::doc! {})
        .sort(mongodb::bson::doc! { "age": 1 })
        .await
        .expect("find failed");
    let mut names: Vec<String> = Vec::new();
    while let Some(doc) = cursor.try_next().await.expect("cursor error") {
        names.push(doc.get_str("name").unwrap_or("").to_string());
    }
    assert_eq!(names.len(), 3, "应返回 3 个用户");
    // 按 age 升序：zhangsan(28) < lidong(35) < lisi(42)
    assert_eq!(names, vec!["zhangsan", "lidong", "lisi"]);
    println!("✓ find sorted by age: {:?}", names);
}

#[tokio::test]
async fn test_mongo_run_command_count() {
    let Some(client) = connect().await else { return; };
    let result = client
        .database("sshecho_test")
        .run_command(mongodb::bson::doc! { "count": "users" })
        .await
        .expect("count command failed");
    let n: i32 = result.get_i32("n").expect("n field");
    assert_eq!(n, 3, "count 命令应返回 3");
    println!("✓ run_command {{count: 'users'}} = {}", n);
}

#[tokio::test]
async fn test_mongo_aggregate_count() {
    let Some(client) = connect().await else { return; };
    let coll = client
        .database("sshecho_test")
        .collection::<mongodb::bson::Document>("orders");
    use futures::stream::TryStreamExt;
    let mut cursor = coll
        .aggregate(vec![
            mongodb::bson::doc! { "$group": { "_id": "$status", "count": { "$sum": 1 } } },
            mongodb::bson::doc! { "$sort": { "_id": 1 } },
        ])
        .await
        .expect("aggregate failed");
    let mut groups: Vec<(String, i32)> = Vec::new();
    while let Some(doc) = cursor.try_next().await.expect("cursor error") {
        let status = doc.get_str("_id").unwrap_or("").to_string();
        let count = doc.get_i32("count").unwrap_or(0);
        groups.push((status, count));
    }
    assert_eq!(groups.len(), 2, "应有 2 个状态分组");
    // completed: 1, pending: 1
    assert!(groups.contains(&("completed".to_string(), 1)));
    assert!(groups.contains(&("pending".to_string(), 1)));
    println!("✓ aggregate by status: {:?}", groups);
}

#[tokio::test]
async fn test_mongo_doc_to_json() {
    // 验证 BSON Document → serde_json::Value 转换
    let doc = mongodb::bson::doc! {
        "name": "lidong",
        "age": 35,
        "active": true,
        "tags": ["rust", "redis"],
        "meta": { "key": "value" }
    };
    let json_val: serde_json::Value = serde_json::to_value(&doc).expect("serialize failed");
    assert_eq!(json_val["name"], serde_json::json!("lidong"));
    assert_eq!(json_val["age"], serde_json::json!(35));
    assert_eq!(json_val["active"], serde_json::json!(true));
    assert_eq!(json_val["tags"][0], serde_json::json!("rust"));
    assert_eq!(json_val["meta"]["key"], serde_json::json!("value"));
    println!("✓ BSON Document → JSON 转换: {}", json_val);
}
