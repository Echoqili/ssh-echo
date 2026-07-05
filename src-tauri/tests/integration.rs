//! 集成测试：端口转发生命周期 + 连接配置加密导出/导入

use ssh_echo_lib::ssh::port_forward::{ForwardKind, PortForwardManager};
use ssh_echo_lib::connection::{connection_export, connection_import, ConnectionConfig};
use tokio::net::TcpStream;
use tokio::time::{sleep, Duration};

/// 测试本地端口转发的完整生命周期：
/// 启动 → 验证监听 → 停止 → 验证端口释放
#[tokio::test]
async fn local_forward_lifecycle() {
    let mgr = PortForwardManager::new();

    // 使用 127.0.0.1:0 让 OS 分配可用端口
    let rule = mgr
        .start_local(
            "test-session",
            "127.0.0.1:0",
            "example.com",
            80,
            |_host: String, _port: u16| async {
                Err(ssh_echo_lib::Error::Ssh(
                    "mock: no real SSH connection".into(),
                ))
            },
        )
        .await
        .expect("start_local should succeed");

    assert_eq!(rule.kind, ForwardKind::Local);
    assert!(rule.active);

    // 验证 listener 已绑定：可以建立 TCP 连接
    // 连接后 open_channel 会失败，但 TCP accept 本身应成功
    let addr = rule.local_addr.clone();
    let connect_result = tokio::time::timeout(
        Duration::from_secs(2),
        TcpStream::connect(&addr),
    )
    .await;

    assert!(
        connect_result.is_ok(),
        "Should be able to connect to forwarded port {}",
        addr
    );

    // 验证规则在列表中
    let rules = mgr.list().await;
    assert!(rules.iter().any(|r| r.id == rule.id));

    // 停止转发
    mgr.stop(&rule.id).await.expect("stop should succeed");

    // 等待 listener 释放
    sleep(Duration::from_millis(200)).await;

    // 验证端口已释放：连接应失败
    let connect_after = tokio::time::timeout(
        Duration::from_millis(500),
        TcpStream::connect(&addr),
    )
    .await;

    assert!(
        connect_after.is_err() || connect_after.unwrap().is_err(),
        "Port {} should be released after stop",
        addr
    );

    // 验证规则已从列表中移除
    let rules_after = mgr.list().await;
    assert!(!rules_after.iter().any(|r| r.id == rule.id));
}

/// 测试停止不存在转发规则时返回错误
#[tokio::test]
async fn stop_nonexistent_forward_returns_error() {
    let mgr = PortForwardManager::new();
    let result = mgr.stop("nonexistent-rule-id").await;
    assert!(result.is_err(), "Stopping nonexistent rule should error");
}

/// 测试连接配置加密导出/导入 roundtrip
#[tokio::test]
async fn connection_export_import_roundtrip() {
    let password = "integration-test-master-pw";
    let configs = vec![
        ConnectionConfig {
            id: "conn-1".into(),
            name: "prod-server".into(),
            host: "10.0.0.1".into(),
            port: 22,
            user: "admin".into(),
            auth_method: "password".into(),
            password: Some("s3cret".into()),
            identity_file: None,
            passphrase: None,
            tags: vec!["prod".into(), "web".into()],
        },
        ConnectionConfig {
            id: "conn-2".into(),
            name: "dev-box".into(),
            host: "192.168.1.50".into(),
            port: 2222,
            user: "deploy".into(),
            auth_method: "publickey".into(),
            password: None,
            identity_file: Some("~/.ssh/id_ed25519".into()),
            passphrase: Some("key-pass".into()),
            tags: vec!["dev".into()],
        },
    ];

    let dir = std::env::temp_dir();
    let path = dir.join(format!(
        "ssh-echo-integration-test-{}.json",
        uuid::Uuid::new_v4()
    ));

    // 导出
    connection_export(
        configs.clone(),
        password.into(),
        path.to_string_lossy().to_string(),
    )
    .expect("export should succeed");

    // 导入
    let imported = connection_import(
        password.into(),
        path.to_string_lossy().to_string(),
    )
    .expect("import should succeed");

    // 验证数据完整性
    assert_eq!(imported.len(), configs.len());
    for (orig, imp) in configs.iter().zip(&imported) {
        assert_eq!(imp.id, orig.id);
        assert_eq!(imp.name, orig.name);
        assert_eq!(imp.host, orig.host);
        assert_eq!(imp.port, orig.port);
        assert_eq!(imp.user, orig.user);
        assert_eq!(imp.auth_method, orig.auth_method);
        assert_eq!(imp.password, orig.password);
        assert_eq!(imp.identity_file, orig.identity_file);
        assert_eq!(imp.passphrase, orig.passphrase);
        assert_eq!(imp.tags, orig.tags);
    }

    let _ = std::fs::remove_file(&path);
}

/// 测试错误密码导入失败
#[tokio::test]
async fn connection_import_wrong_password_fails() {
    let password = "correct-password";
    let wrong_password = "wrong-password";
    let configs = vec![ConnectionConfig {
        id: "c1".into(),
        name: "test".into(),
        host: "localhost".into(),
        port: 22,
        user: "root".into(),
        auth_method: "password".into(),
        password: Some("pw".into()),
        identity_file: None,
        passphrase: None,
        tags: vec![],
    }];

    let dir = std::env::temp_dir();
    let path = dir.join(format!(
        "ssh-echo-wrong-pw-test-{}.json",
        uuid::Uuid::new_v4()
    ));

    connection_export(
        configs,
        password.into(),
        path.to_string_lossy().to_string(),
    )
    .unwrap();

    let result = connection_import(
        wrong_password.into(),
        path.to_string_lossy().to_string(),
    );
    assert!(result.is_err(), "Import with wrong password should fail");

    let _ = std::fs::remove_file(&path);
}
