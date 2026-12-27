//! Opt-in real SSH smoke test using the application's Tauri command handlers.
//! Set SSH_TEST_HOST, SSH_TEST_USER and SSH_TEST_PASSWORD before running:
//! cargo test --test ssh_live
//! Creates a real Tauri app without windows; no frontend or SSH mocks are used.

use std::time::Duration;
use ssh_echo_lib::config::{AppConfig, ConfigState};
use ssh_echo_lib::ssh::{self, HostConfig, SshState};
use tauri::{Listener, Manager};

#[path = "support/live_transfer.rs"]
mod live_transfer;

fn main() {
    if std::env::var("SSH_TEST_ENOSPC_ONLY").as_deref() == Ok("1") {
        assert!(cfg!(debug_assertions), "isolated volume acceptance requires a debug test binary");
        assert!(std::env::var_os("SSH_ECHO_TEST_KNOWN_HOSTS").is_some(), "isolated volume acceptance requires a dedicated trust store");
    }
    let Ok(host) = std::env::var("SSH_TEST_HOST") else {
        println!("SKIP: set SSH_TEST_HOST, SSH_TEST_USER and SSH_TEST_PASSWORD to run live SSH checks");
        return;
    };
    let config = HostConfig {
        name: "live-smoke".into(),
        host,
        port: std::env::var("SSH_TEST_PORT").unwrap_or_else(|_| "22".into()).parse().expect("SSH_TEST_PORT must be a port"),
        user: std::env::var("SSH_TEST_USER").expect("SSH_TEST_USER is required"),
        auth_method: std::env::var("SSH_TEST_AUTH_METHOD").unwrap_or_else(|_| "password".into()),
        password: std::env::var("SSH_TEST_PASSWORD").ok(),
        identity_file: std::env::var("SSH_TEST_IDENTITY_FILE").ok(),
        identity_passphrase: std::env::var("SSH_TEST_IDENTITY_PASSPHRASE").ok(),
        timeout: 10,
        proxy_jump: std::env::var("SSH_TEST_PROXY_JUMP").ok(),
        group: None,
        tags: vec![],
    };
    let mut context = tauri::generate_context!();
    context.config_mut().app.windows.clear();
    let app = tauri::Builder::default().build(context).expect("build windowless Tauri app");
    let state = SshState::new();
    state.sessions.set_app_handle(app.handle().clone());
    app.manage(state);
    let mut app_config = AppConfig::default();
    app_config.ssh.keepalive_interval = 0;
    app.manage(ConfigState::new(app_config).expect("create test config state"));

    let runtime = tokio::runtime::Runtime::new().expect("create test runtime");
    let idle_secs = std::env::var("SSH_TEST_IDLE_SECS").unwrap_or_else(|_| "12".into()).parse::<u64>().expect("SSH_TEST_IDLE_SECS must be seconds");
    assert!((12..=86400).contains(&idle_secs), "SSH_TEST_IDLE_SECS must be 12..86400");
    let soak_secs = std::env::var("SSH_TEST_SOAK_SECS").unwrap_or_else(|_| "0".into()).parse::<u64>().expect("SSH_TEST_SOAK_SECS must be seconds");
    assert!(soak_secs <= 86400, "SSH_TEST_SOAK_SECS must be 0..86400");
    let remote_root = std::env::var("SSH_TEST_REMOTE_DIR").unwrap_or_else(|_| "/tmp".into());
    assert!(["/tmp", "/dev/shm"].contains(&remote_root.as_str()), "SSH_TEST_REMOTE_DIR must be /tmp or /dev/shm");
    let sandbox = format!("{remote_root}/ssh-echo-live-{}", uuid::Uuid::new_v4());
    let result = runtime.block_on(async {
        let check = tokio::time::timeout(Duration::from_secs(idle_secs + soak_secs + 180), run(&app, config, &sandbox, idle_secs, soak_secs)).await;
        let cleanup = if let Some(id) = app.state::<SshState>().sessions.list().await.first() {
            tokio::time::timeout(Duration::from_secs(30), live_transfer::cleanup(&app, id, &sandbox)).await
                .map_err(|_| "remote sandbox cleanup timed out".to_string()).and_then(|result| result)
        } else { Ok(()) };
        // Always attempt cleanup, including after a failed assertion or timeout.
        for id in app.state::<SshState>().sessions.list().await {
            let _ = tokio::time::timeout(Duration::from_secs(2), ssh::ssh_disconnect(app.state(), id)).await;
        }
        let check = check.map_err(|_| "live SSH test exceeded configured deadline".to_string()).and_then(|result| result);
        match (check, cleanup) {
            (Err(cause), Err(cleanup_error)) => Err(format!("{cause}; cleanup also failed: {cleanup_error}")),
            (Err(cause), _) => Err(cause),
            (Ok(()), cleanup) => cleanup,
        }
    });
    if let Err(error) = result {
        eprintln!("FAIL: {error}");
        std::process::exit(1);
    }
}

async fn run(app: &tauri::App, config: HostConfig, sandbox: &str, idle_secs: u64, soak_secs: u64) -> Result<(), String> {
    let username = config.user.clone();
    let first = ssh::ssh_connect(app.state(), app.state(), config.clone()).await.map_err(|e| e.to_string())?;
    println!("PASS: Tauri ssh_connect authenticated using Rust backend");
    let result = tokio::time::timeout(Duration::from_secs(5), ssh::ssh_execute(app.state(), first.clone(), "whoami".into()))
        .await.map_err(|_| "ssh_execute timed out".to_string())?.map_err(|e| e.to_string())?;
    if result.exit_code != 0 || result.stdout.trim() != username {
        return Err("ssh_execute did not return the authenticated username".into());
    }
    println!("PASS: Tauri ssh_execute returns real remote output");
    if std::env::var("SSH_TEST_ENOSPC_ONLY").as_deref() == Ok("1") {
        let second = ssh::ssh_connect(app.state(), app.state(), config.clone()).await.map_err(|e| e.to_string())?;
        println!("INFO: volume fixture has two authenticated sessions");
        live_transfer::full_volume_recovery(app, &first, &second, sandbox).await?;
        for id in [first, second] {
            ssh::ssh_disconnect(app.state(), id).await.map_err(|e| e.to_string())?;
        }
        if !ssh::ssh_list_sessions(app.state()).await.map_err(|e| e.to_string())?.is_empty() {
            return Err("volume recovery left registered sessions".into());
        }
        println!("PASS: volume recovery sessions disconnected and registry cleared");
        return Ok(());
    }
    if std::env::var("SSH_TEST_AUTH_ONLY").as_deref() == Ok("1") {
        ssh::ssh_reconnect(app.state(), app.state(), first.clone()).await.map_err(|e| e.to_string())?;
        let result = ssh::ssh_execute(app.state(), first.clone(), "whoami".into()).await.map_err(|e| e.to_string())?;
        if result.stdout.trim() != username { return Err("authenticated reconnect identity mismatch".into()); }
        ssh::ssh_disconnect(app.state(), first).await.map_err(|e| e.to_string())?;
        println!("PASS: authentication mode reconnect and disconnect");
        return Ok(());
    }
    let second = ssh::ssh_connect(app.state(), app.state(), config.clone()).await.map_err(|e| e.to_string())?;
    if first == second || ssh::ssh_list_sessions(app.state()).await.map_err(|e| e.to_string())?.len() != 2 {
        return Err("parallel sessions did not retain independent IDs".into());
    }
    println!("PASS: same-host sessions have independent backend IDs");

    live_transfer::verify(app, &first, sandbox).await?;
    let mut concurrent_ids = vec![first.clone(), second.clone()];
    for _ in 0..2 {
        concurrent_ids.push(ssh::ssh_connect(app.state(), app.state(), config.clone()).await.map_err(|e| e.to_string())?);
    }
    live_transfer::concurrent(app, &concurrent_ids).await?;
    if soak_secs > 0 { live_transfer::soak(app, &concurrent_ids, sandbox, soak_secs).await?; }
    for id in &concurrent_ids[2..] {
        ssh::ssh_disconnect(app.state(), id.clone()).await.map_err(|e| e.to_string())?;
    }

    let started = std::time::Instant::now();
    let files = tokio::time::timeout(Duration::from_secs(5), ssh_echo_lib::sftp::sftp_list_dir(app.state(), first.clone(), "/etc".into()))
        .await.map_err(|_| "SFTP directory listing timed out".to_string())?.map_err(|e| e.to_string())?;
    if !files.iter().any(|file| file.name == "os-release") {
        return Err("SFTP listing did not contain /etc/os-release".into());
    }
    let content = ssh_echo_lib::sftp::sftp_read_file(app.state(), first.clone(), "/etc/os-release".into()).await.map_err(|e| e.to_string())?;
    if !String::from_utf8_lossy(&content).contains("PRETTY_NAME=") {
        return Err("SFTP file contents did not match the remote OS metadata".into());
    }
    println!("PASS: real SFTP listing and file read ({}ms)", started.elapsed().as_millis());

    verify_shell(app, &first).await?;
    println!("PASS: PTY start, resize, input and Tauri output event");

    // A connection timeout limits establishment, not the lifetime of an idle session.
    println!("INFO: starting {idle_secs}-second idle/stability observation");
    tokio::time::sleep(Duration::from_secs(idle_secs)).await;
    let result = ssh::ssh_execute(app.state(), first.clone(), "printf idle-alive".into()).await.map_err(|e| e.to_string())?;
    if result.stdout != "idle-alive" { return Err("session did not survive an idle period".into()); }
    println!("PASS: SSH session survives {idle_secs} seconds idle, longer than connection timeout");

    ssh::ssh_reconnect(app.state(), app.state(), first.clone()).await.map_err(|e| e.to_string())?;
    let result = ssh::ssh_execute(app.state(), first.clone(), "printf reconnected".into()).await.map_err(|e| e.to_string())?;
    if result.stdout != "reconnected" { return Err("reconnected session is not usable".into()); }
    verify_shell(app, &first).await?;
    println!("PASS: reconnect preserves session ID and restores commands and PTY");

    let (closed_tx, mut closed_rx) = tokio::sync::mpsc::unbounded_channel();
    let closed_event = app.listen("ssh://closed", move |event| { let _ = closed_tx.send(event.payload().to_string()); });
    let disconnected = ssh::ssh_disconnect(app.state(), first.clone()).await.map_err(|e| e.to_string());
    app.unlisten(closed_event);
    disconnected?;
    let payload = tokio::time::timeout(Duration::from_secs(2), closed_rx.recv()).await
        .map_err(|_| "disconnect event timed out".to_string())?.ok_or("disconnect event missing")?;
    let event: serde_json::Value = serde_json::from_str(&payload).map_err(|e| e.to_string())?;
    if event["sessionId"].as_str() != Some(first.as_str()) { return Err("disconnect event has wrong session ID".into()); }
    if app.state::<SshState>().sessions.info(&first).is_some() {
        return Err("disconnected session metadata was not removed".into());
    }
    let result = ssh::ssh_execute(app.state(), second.clone(), "printf independent".into()).await.map_err(|e| e.to_string())?;
    if result.stdout != "independent" { return Err("closing first session affected second session".into()); }
    ssh::ssh_disconnect(app.state(), second).await.map_err(|e| e.to_string())?;
    if !ssh::ssh_list_sessions(app.state()).await.map_err(|e| e.to_string())?.is_empty() {
        return Err("session registry was not cleared".into());
    }
    println!("PASS: disconnect event, registry cleanup and remaining connection independence");
    Ok(())
}

async fn verify_shell(app: &tauri::App, first: &str) -> Result<(), String> {
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let event_id = app.listen("ssh://output", move |event| { let _ = tx.send(event.payload().to_string()); });
    let shell_result = async {
        ssh::ssh_start_shell(app.state(), first.to_string(), 80, 24).await.map_err(|e| e.to_string())?;
        tokio::time::timeout(Duration::from_secs(3), ssh::ssh_resize_shell(app.state(), first.to_string(), 100, 30))
            .await.map_err(|_| "ssh_resize_shell timed out (PTY reader may hold the channel lock)".to_string())?
            .map_err(|e| e.to_string())?;
        ssh::ssh_write_shell(app.state(), first.to_string(), "printf '__SSH_ECHO_%s__\\n' RUST_OK\n".into()).await.map_err(|e| e.to_string())?;
        tokio::time::timeout(Duration::from_secs(5), async {
            let mut output = String::new();
            while let Some(payload) = rx.recv().await {
                let value: serde_json::Value = serde_json::from_str(&payload).map_err(|e| e.to_string())?;
                if value["sessionId"].as_str() == Some(first) {
                    output.push_str(value["data"].as_str().unwrap_or_default());
                    if output.contains("__SSH_ECHO_RUST_OK__") { return Ok::<(), String>(()); }
                }
            }
            Err("SSH output listener closed".into())
        }).await.map_err(|_| "PTY output event timed out".to_string())??;
        Ok::<(), String>(())
    }.await;
    app.unlisten(event_id);
    shell_result
}
