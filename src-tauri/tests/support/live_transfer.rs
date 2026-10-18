//! Real remote transfer checks. Every write is confined to a UUID-named /tmp directory.
use ssh_echo_lib::{sftp, ssh::{self, SshState}};
use std::time::Instant;
use tauri::Manager;

fn check_root(root: &str) -> Result<(), String> {
    let suffix = root.strip_prefix("/tmp/ssh-echo-live-")
        .or_else(|| root.strip_prefix("/dev/shm/ssh-echo-live-")).ok_or("invalid test directory")?;
    uuid::Uuid::parse_str(suffix).map_err(|_| "invalid test UUID".to_string())?;
    Ok(())
}

pub async fn cleanup(app: &tauri::App, session: &str, root: &str) -> Result<(), String> {
    check_root(root)?;
    if sftp::sftp_stat(app.state(), session.into(), root.into()).await.map_err(|e| e.to_string())?.is_none() {
        return Ok(());
    }
    let entries = sftp::sftp_list_dir(app.state(), session.into(), root.into()).await.map_err(|e| e.to_string())?;
    for entry in entries {
        if entry.name == "." || entry.name == ".." { continue; }
        if entry.is_dir || entry.name.contains('/') || entry.name.contains('\\') {
            return Err("refusing unexpected nested entry in test directory".into());
        }
        sftp::sftp_remove_file(app.state(), session.into(), format!("{root}/{}", entry.name)).await.map_err(|e| e.to_string())?;
    }
    sftp::sftp_remove_dir(app.state(), session.into(), root.into()).await.map_err(|e| e.to_string())
}

pub async fn verify(app: &tauri::App, session: &str, root: &str) -> Result<(), String> {
    check_root(root)?;
    sftp::sftp_create_dir(app.state(), session.into(), root.into()).await.map_err(|e| e.to_string())?;
    let empty_path = format!("{root}/空文件.txt");
    sftp::sftp_write_file(app.state(), session.into(), empty_path.clone(), vec![]).await.map_err(|e| e.to_string())?;
    let meta = sftp::sftp_stat(app.state(), session.into(), empty_path.clone()).await.map_err(|e| e.to_string())?.ok_or("empty upload file missing")?;
    if meta.size != 0 || !sftp::sftp_read_file(app.state(), session.into(), empty_path).await.map_err(|e| e.to_string())?.is_empty() {
        return Err("empty-file roundtrip mismatch".into());
    }
    println!("PASS: empty file and Unicode filename roundtrip");

    let mib = std::env::var("SSH_TEST_FILE_MIB").unwrap_or_else(|_| "16".into()).parse::<usize>().map_err(|_| "invalid SSH_TEST_FILE_MIB")?;
    if !(1..=128).contains(&mib) { return Err("SSH_TEST_FILE_MIB must be 1..128".into()); }
    let payload: Vec<u8> = (0..mib * 1024 * 1024).map(|index| ((index * 31 + index / 257) % 256) as u8).collect();
    let path = format!("{root}/二进制-往返.bin");
    let started = Instant::now();
    const CHUNK: usize = 256 * 1024;
    for (index, chunk) in payload.chunks(CHUNK).enumerate() {
        let written = sftp::sftp_write_range(app.state(), session.into(), path.clone(), (index * CHUNK) as u64,
            if index == 0 { "overwrite" } else { "append" }.into(), chunk.to_vec()).await.map_err(|e| e.to_string())?;
        if written != chunk.len() as u64 { return Err("upload short write".into()); }
        if index == 1 {
            // Leave the partial remote file, close the channel, and resume at the confirmed offset.
            let stat = sftp::sftp_stat(app.state(), session.into(), path.clone()).await.map_err(|e| e.to_string())?.ok_or("partial file missing")?;
            if stat.size != (CHUNK * 2) as u64 { return Err("resume offset differs from committed file length".into()); }
        }
    }
    let upload_secs = started.elapsed().as_secs_f64();
    let started = Instant::now();
    let mut downloaded = Vec::with_capacity(payload.len());
    while downloaded.len() < payload.len() {
        let chunk = sftp::sftp_read_range(app.state(), session.into(), path.clone(), downloaded.len() as u64, CHUNK as u32).await.map_err(|e| e.to_string())?;
        if chunk.is_empty() { return Err("premature download EOF".into()); }
        downloaded.extend_from_slice(&chunk);
    }
    let download_secs = started.elapsed().as_secs_f64();
    if downloaded != payload { return Err("binary roundtrip byte comparison failed".into()); }
    let eof = sftp::sftp_read_range(app.state(), session.into(), path.clone(), payload.len() as u64, CHUNK as u32).await.map_err(|e| e.to_string())?;
    if !eof.is_empty() { return Err("read past EOF returned data".into()); }
    println!("PASS: {mib} MiB binary range roundtrip and committed-offset resume; upload {:.2} MiB/s, download {:.2} MiB/s (single run)", mib as f64 / upload_secs, mib as f64 / download_secs);

    let denied = format!("{root}/permission-check.bin");
    sftp::sftp_write_file(app.state(), session.into(), denied.clone(), b"test-only".to_vec()).await.map_err(|e| e.to_string())?;
    sftp::sftp_set_permissions(app.state(), session.into(), denied.clone(), 0).await.map_err(|e| e.to_string())?;
    let denied_result = sftp::sftp_read_file(app.state(), session.into(), denied.clone()).await;
    sftp::sftp_set_permissions(app.state(), session.into(), denied, 0o600).await.map_err(|e| e.to_string())?;
    let user = ssh::ssh_execute(app.state(), session.into(), "id -u".into()).await.map_err(|e| e.to_string())?;
    if user.stdout.trim() == "0" {
        println!("SKIP: permission denial requires non-root account");
    } else if denied_result.is_ok() {
        return Err("mode-000 file read unexpectedly succeeded".into());
    } else {
        println!("PASS: permission-denied read surfaces an error and is recoverable");
    }
    if sftp::sftp_write_file(app.state(), session.into(), format!("{root}/missing-parent/file.bin"), vec![1]).await.is_ok() {
        return Err("write to nonexistent parent unexpectedly succeeded".into());
    }
    println!("PASS: failed transfer reports error without creating missing parent");
    cleanup(app, session, root).await?;
    println!("PASS: all test-created remote files and directory removed");
    Ok(())
}

pub async fn concurrent(app: &tauri::App, sessions: &[String]) -> Result<(), String> {
    let started = Instant::now();
    let results = futures::future::join_all(sessions.iter().enumerate().map(|(index, id)| async move {
        let marker = format!("concurrent-{index}");
        let (command, file) = tokio::join!(
            ssh::ssh_execute(app.state(), id.clone(), format!("printf {marker}")),
            sftp::sftp_read_file(app.state(), id.clone(), "/etc/os-release".into()),
        );
        let command = command.map_err(|e| e.to_string())?;
        let file = file.map_err(|e| e.to_string())?;
        if command.stdout != marker || !String::from_utf8_lossy(&file).contains("PRETTY_NAME=") {
            return Err("concurrent command/file data mismatch".into());
        }
        Ok::<(), String>(())
    })).await;
    for result in results { result?; }
    let registered = app.state::<SshState>().sessions.list().await;
    if !sessions.iter().all(|id| registered.contains(id)) { return Err("concurrent session registry mismatch".into()); }
    println!("PASS: {} real sessions execute commands and SFTP concurrently ({}ms)", sessions.len(), started.elapsed().as_millis());
    Ok(())
}

async fn volume_usage(app: &tauri::App, session: &str) -> Result<(u64, u64), String> {
    let result = ssh::ssh_execute(app.state(), session.into(), "df -Pk /dev/shm".into()).await.map_err(|e| e.to_string())?;
    if result.exit_code != 0 { return Err("fixture df failed".into()); }
    let fields: Vec<_> = result.stdout.lines().last().ok_or("missing df output")?.split_whitespace().collect();
    if fields.len() < 6 { return Err("unexpected fixture df output".into()); }
    let total = fields[1].parse::<u64>().map_err(|_| "invalid df total")? * 1024;
    let available = fields[3].parse::<u64>().map_err(|_| "invalid df available")? * 1024;
    Ok((total, available))
}

/// Actual ENOSPC on a small, explicitly tagged Docker tmpfs; never fill a host disk.
pub async fn full_volume_recovery(app: &tauri::App, first: &str, second: &str, root: &str) -> Result<(), String> {
    check_root(root)?;
    if !root.starts_with("/dev/shm/") { return Err("volume test requires isolated /dev/shm".into()); }
    let token = std::env::var("SSH_TEST_VOLUME_TOKEN").map_err(|_| "missing fixture UUID")?;
    uuid::Uuid::parse_str(&token).map_err(|_| "invalid fixture UUID")?;
    let marker = ssh::ssh_execute(app.state(), first.into(), "cat /dev/shm/.ssh-echo-enospc-fixture; printf '\\n'; stat -f -c %T /dev/shm".into()).await.map_err(|e| e.to_string())?;
    if marker.exit_code != 0 || marker.stdout.trim() != format!("{token}\ntmpfs") {
        return Err("refusing to fill a filesystem without this run's tmpfs fixture marker".into());
    }
    println!("INFO: isolated tmpfs UUID marker verified");
    let (capacity, available) = volume_usage(app, first).await?;
    if !(1024 * 1024..=16 * 1024 * 1024).contains(&capacity) || available < 1024 * 1024 {
        return Err("fixture capacity must be 1..16 MiB with at least 1 MiB free".into());
    }
    sftp::sftp_create_dir(app.state(), first.into(), root.into()).await.map_err(|e| e.to_string())?;
    let path = format!("{root}/full.bin");
    let oversized = vec![0x5a; capacity as usize + 1024 * 1024];
    let whole_error = sftp::sftp_write_file(app.state(), first.into(), path.clone(), oversized).await;
    if whole_error.is_ok() { return Err("oversized whole-file upload incorrectly reported success".into()); }
    if volume_usage(app, first).await?.1 != 0 { return Err("whole-file failure did not actually exhaust fixture space".into()); }
    println!("PASS: real ENOSPC whole-file upload returns error with zero available bytes");
    sftp::sftp_remove_file(app.state(), first.into(), path.clone()).await.map_err(|e| e.to_string())?;

    const CHUNK: usize = 256 * 1024;
    let chunk = vec![0xa5; CHUNK];
    let mut committed = 0u64;
    let mut failed = false;
    while committed <= capacity {
        let result = sftp::sftp_write_range(app.state(), first.into(), path.clone(), committed,
            if committed == 0 { "overwrite" } else { "append" }.into(), chunk.clone()).await;
        match result {
            Ok(bytes) if bytes == CHUNK as u64 => committed += bytes,
            Ok(_) => return Err("range upload returned an unreported short write".into()),
            Err(_) => { failed = true; break; }
        }
    }
    if !failed || volume_usage(app, first).await?.1 != 0 { return Err("range upload did not fail at actual capacity".into()); }
    let partial = sftp::sftp_stat(app.state(), first.into(), path.clone()).await.map_err(|e| e.to_string())?.ok_or("missing partial upload")?;
    if committed > partial.size || partial.size >= capacity + CHUNK as u64 {
        return Err("invalid partial size or confirmed upload offset".into());
    }
    let prefix = sftp::sftp_read_range(app.state(), first.into(), path.clone(), 0, 65536).await.map_err(|e| e.to_string())?;
    if prefix.len() != 65536 || prefix.iter().any(|&byte| byte != 0xa5) { return Err("partial-file prefix corrupted".into()); }
    for session in [first, second] {
        let result = ssh::ssh_execute(app.state(), session.into(), "printf full-but-connected".into()).await.map_err(|e| e.to_string())?;
        if result.exit_code != 0 || result.stdout != "full-but-connected" { return Err("full volume broke an SSH session".into()); }
    }
    println!("PASS: real ENOSPC range upload fails; partial bytes preserved and both SSH sessions usable (confirmed={committed}, actual={})", partial.size);

    sftp::sftp_remove_file(app.state(), first.into(), path.clone()).await.map_err(|e| e.to_string())?;
    if volume_usage(app, first).await?.1 < 1024 * 1024 { return Err("test-file removal did not release capacity".into()); }
    let payload: Vec<u8> = (0..1024 * 1024).map(|index| ((index * 73 + index / 113) % 251) as u8).collect();
    sftp::sftp_write_file(app.state(), first.into(), path.clone(), payload.clone()).await.map_err(|e| e.to_string())?;
    if sftp::sftp_read_file(app.state(), first.into(), path).await.map_err(|e| e.to_string())? != payload {
        return Err("upload after freeing space did not match source bytes".into());
    }
    println!("PASS: freeing only the test partial file restores a byte-exact 1 MiB upload/download");
    cleanup(app, first, root).await?;
    println!("PASS: volume recovery sandbox removed");
    Ok(())
}

/// Sustained low-rate SSH and SFTP correctness check, not a capacity benchmark.
pub async fn soak(app: &tauri::App, sessions: &[String], root: &str, seconds: u64) -> Result<(), String> {
    check_root(root)?;
    sftp::sftp_create_dir(app.state(), sessions[0].clone(), root.into()).await.map_err(|e| e.to_string())?;
    let started = Instant::now();
    let deadline = started + std::time::Duration::from_secs(seconds);
    let mut cycles = 0u64;
    let mut report_at = 0u64;
    println!("INFO: starting {seconds}-second four-session SSH/SFTP soak; sandbox {root}");
    while Instant::now() < deadline {
        let results = futures::future::join_all(sessions.iter().enumerate().map(|(index, id)| async move {
            let marker = format!("soak-{cycles}-{index}");
            let payload: Vec<u8> = (0..16 * 1024).map(|byte| ((byte + cycles as usize + index) % 256) as u8).collect();
            let path = format!("{root}/soak-{index}.bin");
            let file_check = async {
                sftp::sftp_write_file(app.state(), id.clone(), path.clone(), payload.clone()).await.map_err(|e| e.to_string())?;
                let actual = sftp::sftp_read_file(app.state(), id.clone(), path).await.map_err(|e| e.to_string())?;
                if actual != payload { return Err("soak byte mismatch".to_string()); }
                Ok::<_, String>(())
            };
            let (command, file) = tokio::join!(ssh::ssh_execute(app.state(), id.clone(), format!("printf {marker}")), file_check);
            let command = command.map_err(|e| e.to_string())?;
            if command.stdout != marker || command.exit_code != 0 { return Err("soak command mismatch".into()); }
            file
        })).await;
        for result in results { result?; }
        cycles += 1;
        let elapsed = started.elapsed().as_secs();
        if elapsed >= report_at {
            println!("INFO: soak elapsed={elapsed}s cycles={cycles} sessions={} byte_checks={}", sessions.len(), cycles * sessions.len() as u64);
            report_at = elapsed + 60;
        }
        tokio::time::sleep(std::time::Duration::from_secs(5).min(deadline.saturating_duration_since(Instant::now()))).await;
    }
    cleanup(app, &sessions[0], root).await?;
    println!("PASS: {}-second soak, {cycles} cycles, {} verified 16 KiB writes/reads and commands; sandbox removed", started.elapsed().as_secs(), cycles * sessions.len() as u64);
    Ok(())
}
