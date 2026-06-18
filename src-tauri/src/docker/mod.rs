//! Docker 容器管理（通过 SSH 远程管理）
//!
//! 设计思路：不依赖本地 Docker，所有操作通过 SSH exec 远程 `docker` CLI 完成。
//! 解析 `docker ps --format '{{json .}}'` 的 JSON 行输出。

use tauri::{AppHandle, State};
use crate::{Error, Result};
use serde::{Deserialize, Serialize};
use crate::ssh::SshState;

pub fn register_commands(_app: &AppHandle) -> Result<()> {
    log::info!("🐳 Docker module commands registered");
    Ok(())
}

// ============ Data Structures ============

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Container {
    pub id: String,
    pub name: String,
    pub image: String,
    pub status: String,
    pub state: String,
    pub ports: Vec<String>,
    pub created: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Image {
    pub id: String,
    pub repository: String,
    pub tag: String,
    pub size: String,
    pub created: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainerStats {
    pub container_id: String,
    pub name: String,
    pub cpu_percent: f64,
    pub mem_usage: String,
    pub mem_percent: f64,
    pub net_io: String,
    pub block_io: String,
    pub pids: u64,
}

// ============ Helpers ============

/// 通过 SSH 执行命令并返回 stdout
async fn exec_ssh(state: &SshState, session_id: &str, cmd: &str) -> Result<String> {
    let session = state
        .sessions
        .get(session_id)
        .await
        .ok_or_else(|| Error::SessionNotFound(session_id.to_string()))?;
    let result = session.execute(cmd).await?;
    if result.exit_code != 0 && !result.stderr.is_empty() {
        return Err(Error::Docker(result.stderr.trim().to_string()));
    }
    Ok(result.stdout)
}

/// 解析 `docker ps --format '{{json .}}'` 的逐行 JSON 输出
fn parse_container_lines(output: &str) -> Vec<Container> {
    output
        .lines()
        .filter(|l| !l.trim().is_empty())
        .filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
        .map(|v| Container {
            id: v.get("ID").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            name: v.get("Names").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            image: v.get("Image").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            status: v.get("Status").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            state: v.get("State").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            ports: v
                .get("Ports")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .split(", ")
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .collect(),
            created: parse_docker_time(
                v.get("RunningFor").and_then(|x| x.as_str()).unwrap_or(""),
            ),
        })
        .collect()
}

/// 解析 `docker images --format '{{json .}}'` 的逐行 JSON 输出
fn parse_image_lines(output: &str) -> Vec<Image> {
    output
        .lines()
        .filter(|l| !l.trim().is_empty())
        .filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
        .map(|v| Image {
            id: v.get("ID").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            repository: v.get("Repository").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            tag: v.get("Tag").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            size: v.get("Size").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            created: parse_docker_time(
                v.get("CreatedSince").and_then(|x| x.as_str()).unwrap_or(""),
            ),
        })
        .collect()
}

/// 将 docker 的相对时间描述（如 "2 hours ago"）转为 unix 时间戳（粗略）
fn parse_docker_time(s: &str) -> i64 {
    if s.is_empty() {
        return 0;
    }
    let now = chrono::Utc::now().timestamp();
    let s = s.to_lowercase();
    let s = s.trim_end_matches(" ago");
    let parts: Vec<&str> = s.split_whitespace().collect();
    if parts.len() < 2 {
        return now;
    }
    let n: i64 = parts[0].parse().unwrap_or(0);
    let unit = parts[1];
    let secs = match unit {
        u if u.starts_with("second") => n,
        u if u.starts_with("minute") => n * 60,
        u if u.starts_with("hour") => n * 3600,
        u if u.starts_with("day") => n * 86400,
        u if u.starts_with("week") => n * 604800,
        u if u.starts_with("month") => n * 2592000,
        u if u.starts_with("year") => n * 31536000,
        _ => 0,
    };
    now - secs
}

// ============ Tauri Commands ============

/// 列出所有容器（包括已停止的）
#[tauri::command]
pub async fn docker_list_containers(
    state: State<'_, SshState>,
    session_id: String,
) -> Result<Vec<Container>> {
    let cmd = r#"docker ps -a --format '{{json .}}'"#;
    let output = exec_ssh(&state, &session_id, cmd).await?;
    Ok(parse_container_lines(&output))
}

/// 启动容器
#[tauri::command]
pub async fn docker_start_container(
    state: State<'_, SshState>,
    session_id: String,
    container_id: String,
) -> Result<()> {
    let cmd = format!("docker start {}", shell_escape(&container_id));
    exec_ssh(&state, &session_id, &cmd).await?;
    Ok(())
}

/// 停止容器
#[tauri::command]
pub async fn docker_stop_container(
    state: State<'_, SshState>,
    session_id: String,
    container_id: String,
) -> Result<()> {
    let cmd = format!("docker stop {}", shell_escape(&container_id));
    exec_ssh(&state, &session_id, &cmd).await?;
    Ok(())
}

/// 重启容器
#[tauri::command]
pub async fn docker_restart_container(
    state: State<'_, SshState>,
    session_id: String,
    container_id: String,
) -> Result<()> {
    let cmd = format!("docker restart {}", shell_escape(&container_id));
    exec_ssh(&state, &session_id, &cmd).await?;
    Ok(())
}

/// 删除容器（强制）
#[tauri::command]
pub async fn docker_remove_container(
    state: State<'_, SshState>,
    session_id: String,
    container_id: String,
) -> Result<()> {
    let cmd = format!("docker rm -f {}", shell_escape(&container_id));
    exec_ssh(&state, &session_id, &cmd).await?;
    Ok(())
}

/// 获取容器日志
#[tauri::command]
pub async fn docker_container_logs(
    state: State<'_, SshState>,
    session_id: String,
    container_id: String,
    tail: Option<u32>,
) -> Result<String> {
    let tail = tail.unwrap_or(200);
    let cmd = format!(
        "docker logs --tail {} {} 2>&1",
        tail,
        shell_escape(&container_id)
    );
    exec_ssh(&state, &session_id, &cmd).await
}

/// 列出镜像
#[tauri::command]
pub async fn docker_list_images(
    state: State<'_, SshState>,
    session_id: String,
) -> Result<Vec<Image>> {
    let cmd = r#"docker images --format '{{json .}}'"#;
    let output = exec_ssh(&state, &session_id, cmd).await?;
    Ok(parse_image_lines(&output))
}

/// 获取容器资源使用统计
#[tauri::command]
pub async fn docker_container_stats(
    state: State<'_, SshState>,
    session_id: String,
    container_id: String,
) -> Result<ContainerStats> {
    let cmd = format!(
        r#"docker stats --no-stream --format '{{{{json .}}}}' {}"#,
        shell_escape(&container_id)
    );
    let output = exec_ssh(&state, &session_id, &cmd).await?;
    let line = output.lines().next().unwrap_or("").trim();
    let v: serde_json::Value = serde_json::from_str(line)
        .map_err(|e| Error::Docker(format!("Failed to parse stats: {}", e)))?;

    let parse_pct = |s: &str| -> f64 {
        s.trim_end_matches('%').parse().unwrap_or(0.0)
    };

    Ok(ContainerStats {
        container_id: v.get("Container").and_then(|x| x.as_str()).unwrap_or("").to_string(),
        name: v.get("Name").and_then(|x| x.as_str()).unwrap_or("").to_string(),
        cpu_percent: parse_pct(v.get("CPUPerc").and_then(|x| x.as_str()).unwrap_or("0%")),
        mem_usage: v.get("MemUsage").and_then(|x| x.as_str()).unwrap_or("").to_string(),
        mem_percent: parse_pct(v.get("MemPerc").and_then(|x| x.as_str()).unwrap_or("0%")),
        net_io: v.get("NetIO").and_then(|x| x.as_str()).unwrap_or("").to_string(),
        block_io: v.get("BlockIO").and_then(|x| x.as_str()).unwrap_or("").to_string(),
        pids: v.get("PIDs").and_then(|x| x.as_str()).unwrap_or("0").parse().unwrap_or(0),
    })
}

/// 删除镜像
#[tauri::command]
pub async fn docker_remove_image(
    state: State<'_, SshState>,
    session_id: String,
    image_id: String,
) -> Result<()> {
    let cmd = format!("docker rmi {}", shell_escape(&image_id));
    exec_ssh(&state, &session_id, &cmd).await?;
    Ok(())
}

/// 检查远程主机是否安装了 Docker
#[tauri::command]
pub async fn docker_check_available(
    state: State<'_, SshState>,
    session_id: String,
) -> Result<bool> {
    let cmd = "command -v docker >/dev/null 2>&1 && echo yes || echo no";
    let output = exec_ssh(&state, &session_id, cmd).await?;
    Ok(output.trim() == "yes")
}

/// 获取 Docker 系统信息摘要
#[tauri::command]
pub async fn docker_system_info(
    state: State<'_, SshState>,
    session_id: String,
) -> Result<serde_json::Value> {
    let cmd = r#"docker info --format '{{json .}}' 2>/dev/null || echo '{}'"#;
    let output = exec_ssh(&state, &session_id, cmd).await?;
    let v: serde_json::Value = serde_json::from_str(output.trim())
        .unwrap_or(serde_json::json!({}));
    Ok(v)
}

/// Shell 转义，防止注入
fn shell_escape(s: &str) -> String {
    // 只允许字母数字、冒号、下划线、短横线、点（容器 ID / 镜像名安全字符）
    let cleaned: String = s.chars()
        .filter(|c| c.is_alphanumeric() || matches!(c, ':' | '_' | '-' | '.' | '/'))
        .collect();
    cleaned
}
