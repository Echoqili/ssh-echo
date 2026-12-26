//! MCP 服务暴露 - 让 AI 助手能调用 SSH 操作
//!
//! 设计参考：ESSH 的 MCP 桥接、ssh-licco 生态
//!
//! 能力：
//! - **内置工具目录（Built-in tools）**：将 SSH / SFTP / 监控能力以 MCP 工具形式暴露，
//!   通过 `mcp_call_tool` 直接分发到已连接的 SSH 会话（无需额外进程，真正可用）。
//! - **外部 MCP 服务器生命周期管理**：启动 / 停止一个由用户配置的外部 MCP stdio 服务器进程，
//!   跟踪运行状态与错误，提供清晰的错误分支与边界校验。
//!
//! 与 [ssh-licco](https://github.com/Echoqili/ssh-licco) 生态联动。

use serde::{Deserialize, Serialize};
use std::process::{Command as ProcCommand, Stdio};
use std::sync::Arc;
use tauri::{AppHandle, State};
use tokio::sync::Mutex;

use crate::{Error, Result};
use crate::config::{ConfigState, McpSecurityConfig, McpSecurityLevel};
use crate::ssh::audit::{AuditCategory, AuditLog, AuditRecord, AuditStatus};
use crate::ssh::{record_audit, SshState};

pub mod policy;

fn security_level_str(level: McpSecurityLevel) -> &'static str {
    match level {
        McpSecurityLevel::Strict => "strict",
        McpSecurityLevel::Balanced => "balanced",
        McpSecurityLevel::Relaxed => "relaxed",
    }
}

async fn audit_policy_block(
    audit: &std::sync::Arc<AuditLog>,
    security: &McpSecurityConfig,
    tool: &str,
    err: &policy::PolicyError,
    params: Option<&serde_json::Value>,
) {
    let mut details = serde_json::json!({
        "tool": tool,
        "errorCode": err.code.as_str(),
        "hardBlock": err.hard_block,
        "securityLevel": security_level_str(security.security_level),
    });
    if let Some(p) = params {
        details["params"] = p.clone();
    }
    // AuditLog::record 内部已对 details 执行 redact_json，此处不重复脱敏
    let record = AuditRecord::new(
        AuditCategory::Security,
        "mcp_policy_block",
        AuditStatus::Failure,
        format!("MCP policy blocked: {}", tool),
    )
    .details(details);
    record_audit(audit, record).await;
}

async fn audit_server_event(
    audit: &std::sync::Arc<AuditLog>,
    security: &McpSecurityConfig,
    action: &str,
    status: AuditStatus,
    config: &McpServerConfig,
    extra: serde_json::Value,
) {
    if !security.audit_mcp_calls {
        return;
    }
    let mut details = serde_json::json!({
        "command": config.command,
        "args": config.args,
    });
    if let serde_json::Value::Object(map) = extra {
        for (k, v) in map {
            details[k] = v;
        }
    }
    // AuditLog::record 内部已对 details 执行 redact_json，此处不重复脱敏
    let record = AuditRecord::new(
        AuditCategory::Security,
        action,
        status,
        format!("MCP server {}", action),
    )
    .details(details);
    record_audit(audit, record).await;
}

/// 构造外部 MCP 子进程命令：清空宿主环境变量，仅透传最小安全集
fn clean_env_command(command: &str) -> ProcCommand {
    let mut cmd = ProcCommand::new(command);
    cmd.env_clear();
    #[cfg(windows)]
    const SAFE_ENV_KEYS: &[&str] = &[
        "SystemRoot",
        "PATH",
        "PATHEXT",
        "TEMP",
        "TMP",
        "USERPROFILE",
        "HOMEDRIVE",
        "HOMEPATH",
        "APPDATA",
        "LOCALAPPDATA",
        "COMSPEC",
        "LANG",
        "LC_ALL",
    ];
    #[cfg(not(windows))]
    const SAFE_ENV_KEYS: &[&str] = &[
        "PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "TERM", "USER", "SHELL",
    ];
    for key in SAFE_ENV_KEYS {
        if let Some(value) = std::env::var_os(key) {
            cmd.env(key, value);
        }
    }
    cmd
}

pub fn register_commands(_app: &AppHandle) -> Result<()> {
    log::info!("🤖 MCP module commands registered");
    Ok(())
}

// ============== 类型定义 ==============

/// 一个暴露给 AI 助手调用的 MCP 工具描述
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpTool {
    /// 工具名（如 ssh_exec）
    pub name: String,
    /// 人类可读描述
    pub description: String,
    /// 分类（ssh / sftp / monitor）
    pub category: String,
    /// JSON Schema 描述的入参结构
    pub input_schema: serde_json::Value,
}

/// 一次工具调用的返回结果
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpCallResult {
    /// 结构化返回内容（由具体工具决定形状）
    pub content: serde_json::Value,
    /// 工具是否以"业务错误"结束（如命令非零退出），便于 AI 客户端区分
    pub is_error: bool,
}

/// 外部 MCP 服务器配置
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerConfig {
    /// 启动命令（可执行文件名，不含参数）
    pub command: String,
    /// 启动参数
    #[serde(default)]
    pub args: Vec<String>,
    /// 是否启用（外部服务器随应用自动启动时的开关）
    #[serde(default)]
    pub enabled: bool,
}

impl McpServerConfig {
    /// 边界校验：命令非空、长度与参数数量受限、参数不含控制字符
    pub fn validate(&self) -> Result<()> {
        if self.command.trim().is_empty() {
            return Err(Error::Mcp("command must not be empty".into()));
        }
        if self.command.len() > 512 {
            return Err(Error::Mcp("command too long (max 512)".into()));
        }
        if self.command.contains('\0') || self.command.contains('\n') || self.command.contains('\r') {
            return Err(Error::Mcp("command contains invalid control characters".into()));
        }
        if self.args.len() > 64 {
            return Err(Error::Mcp("too many args (max 64)".into()));
        }
        for arg in &self.args {
            if arg.len() > 512 {
                return Err(Error::Mcp("arg too long (max 512)".into()));
            }
            if arg.contains('\0') || arg.contains('\n') || arg.contains('\r') {
                return Err(Error::Mcp("arg contains invalid control characters".into()));
            }
        }
        Ok(())
    }
}

/// 外部 MCP 服务器运行状态
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct McpServerStatus {
    pub running: bool,
    pub pid: Option<u32>,
    pub command: Option<String>,
    pub last_error: Option<String>,
    pub started_at: Option<i64>,
}

// ============== 内置工具目录 ==============

/// 返回内置 MCP 工具目录（可直接调用的 SSH 操作）
pub fn builtin_tools() -> Vec<McpTool> {
    vec![
        McpTool {
            name: "ssh_exec".into(),
            description: "Execute a shell command on a connected SSH session and return its output".into(),
            category: "ssh".into(),
            input_schema: serde_json::json!({
                "type": "object",
                "properties": {
                    "sessionId": { "type": "string", "description": "Active SSH session id" },
                    "command": { "type": "string", "description": "Shell command to execute" }
                },
                "required": ["sessionId", "command"]
            }),
        },
        McpTool {
            name: "ssh_list_sessions".into(),
            description: "List all active SSH session ids".into(),
            category: "ssh".into(),
            input_schema: serde_json::json!({
                "type": "object",
                "properties": {},
                "required": []
            }),
        },
        McpTool {
            name: "sftp_list_dir".into(),
            description: "List a remote directory over SFTP on a connected SSH session".into(),
            category: "sftp".into(),
            input_schema: serde_json::json!({
                "type": "object",
                "properties": {
                    "sessionId": { "type": "string", "description": "Active SSH session id" },
                    "path": { "type": "string", "description": "Remote directory path" }
                },
                "required": ["sessionId", "path"]
            }),
        },
        McpTool {
            name: "system_metrics".into(),
            description: "Collect CPU / memory / disk / network metrics from a connected host".into(),
            category: "monitor".into(),
            input_schema: serde_json::json!({
                "type": "object",
                "properties": {
                    "sessionId": { "type": "string", "description": "Active SSH session id" }
                },
                "required": ["sessionId"]
            }),
        },
    ]
}

// ============== 参数校验辅助 ==============

/// 从 JSON 参数中取字符串字段（非空）
fn get_str<'a>(p: &'a serde_json::Value, key: &str) -> Result<&'a str> {
    match p.get(key) {
        Some(serde_json::Value::String(s)) if !s.is_empty() => Ok(s.as_str()),
        Some(_) => Err(Error::Mcp(format!(
            "param '{}' must be a non-empty string",
            key
        ))),
        None => Err(Error::Mcp(format!("missing required param: {}", key))),
    }
}

/// 根据工具的 input_schema 校验必填入参是否齐全
fn validate_params(tool: &McpTool, p: &serde_json::Value) -> Result<()> {
    let required = tool
        .input_schema
        .get("required")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    for r in &required {
        let present = match p.get(r) {
            Some(serde_json::Value::String(s)) => !s.is_empty(),
            Some(_) => true,
            None => false,
        };
        if !present {
            return Err(Error::Mcp(format!("missing required param: {}", r)));
        }
    }
    Ok(())
}

// ============== 外部 MCP 服务器进程管理 ==============

struct McpServerState {
    child: Option<std::process::Child>,
    config: Option<McpServerConfig>,
    last_error: Option<String>,
    started_at: Option<i64>,
}

/// 外部 MCP 服务器生命周期管理器（作为 Tauri 托管状态）
#[derive(Clone)]
pub struct McpServerManager {
    inner: Arc<Mutex<McpServerState>>,
}

impl McpServerManager {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(McpServerState {
                child: None,
                config: None,
                last_error: None,
                started_at: None,
            })),
        }
    }

    pub async fn status(&self) -> McpServerStatus {
        let s = self.inner.lock().await;
        Self::snapshot(&s)
    }

    pub async fn start(&self, config: McpServerConfig) -> Result<McpServerStatus> {
        config.validate()?;
        let mut s = self.inner.lock().await;
        if s.child.is_some() {
            return Err(Error::Mcp("MCP server is already running".into()));
        }
        match clean_env_command(&config.command)
            .args(&config.args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        {
            Ok(child) => {
                s.child = Some(child);
                s.config = Some(config);
                s.last_error = None;
                s.started_at = Some(chrono::Utc::now().timestamp());
                Ok(Self::snapshot(&s))
            }
            Err(e) => {
                let msg = format!("failed to spawn MCP server '{}': {}", config.command, e);
                s.last_error = Some(msg.clone());
                Err(Error::Mcp(msg))
            }
        }
    }

    /// 停止外部服务器（幂等：未运行时直接返回 stopped 状态）
    pub async fn stop(&self) -> Result<McpServerStatus> {
        let mut s = self.inner.lock().await;
        if let Some(mut child) = s.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        s.config = None;
        s.started_at = None;
        Ok(Self::snapshot(&s))
    }

    fn snapshot(s: &McpServerState) -> McpServerStatus {
        McpServerStatus {
            running: s.child.is_some(),
            pid: s.child.as_ref().map(|c| c.id()),
            command: s.config.as_ref().map(|c| c.command.clone()),
            last_error: s.last_error.clone(),
            started_at: s.started_at,
        }
    }
}

impl Default for McpServerManager {
    fn default() -> Self {
        Self::new()
    }
}

// ============== Tauri 命令 ==============

/// 列出内置 MCP 工具目录
#[tauri::command]
pub async fn mcp_list_tools() -> Result<Vec<McpTool>> {
    Ok(builtin_tools())
}

/// 调用一个内置 MCP 工具（先经策略护栏校验，再分发到已连接的 SSH 会话）
#[tauri::command]
pub async fn mcp_call_tool(
    state: State<'_, SshState>,
    config_state: State<'_, ConfigState>,
    name: String,
    params: Option<serde_json::Value>,
) -> Result<McpCallResult> {
    let tool = builtin_tools()
        .into_iter()
        .find(|t| t.name == name)
        .ok_or_else(|| Error::Mcp(format!("unknown MCP tool: {}", name)))?;

    let p = params.unwrap_or(serde_json::Value::Null);
    validate_params(&tool, &p)?;
    let security = config_state.config.read().await.mcp_security.clone();
    let started = std::time::Instant::now();

    if let Err(policy_err) = policy::evaluate_policy(&name, &p, &security) {
        if security.audit_mcp_calls {
            audit_policy_block(&state.audit, &security, &name, &policy_err, Some(&p)).await;
        }
        return Err(Error::McpPolicy(policy_err));
    }

    let outcome: Result<(
        serde_json::Value,
        AuditCategory,
        &'static str,
        Option<String>,
        bool,
    )> = async {
        match name.as_str() {
            "ssh_exec" => {
                let session_id = get_str(&p, "sessionId")?.to_string();
                let command = get_str(&p, "command")?.to_string();
                let res = crate::ssh::ssh_execute(state.clone(), session_id.clone(), command).await?;
                let is_error = res.exit_code != 0;
                Ok((
                    serde_json::json!({
                        "stdout": res.stdout,
                        "stderr": res.stderr,
                        "exitCode": res.exit_code,
                        "durationMs": res.duration_ms,
                    }),
                    AuditCategory::Command,
                    "mcp_ssh_exec",
                    Some(session_id),
                    is_error,
                ))
            }
            "ssh_list_sessions" => {
                let ids = crate::ssh::ssh_list_sessions(state.clone()).await?;
                Ok((
                    serde_json::json!(ids),
                    AuditCategory::System,
                    "mcp_ssh_list_sessions",
                    None,
                    false,
                ))
            }
            "sftp_list_dir" => {
                let session_id = get_str(&p, "sessionId")?.to_string();
                let path = get_str(&p, "path")?.to_string();
                let entries = crate::sftp::sftp_list_dir(state.clone(), session_id.clone(), path).await?;
                Ok((
                    serde_json::json!(entries),
                    AuditCategory::File,
                    "mcp_sftp_list_dir",
                    Some(session_id),
                    false,
                ))
            }
            "system_metrics" => {
                let session_id = get_str(&p, "sessionId")?.to_string();
                let m = crate::monitor::monitor_collect_metrics(state.clone(), session_id.clone()).await?;
                Ok((
                    serde_json::to_value(&m)?,
                    AuditCategory::System,
                    "mcp_system_metrics",
                    Some(session_id),
                    false,
                ))
            }
            _ => Err(Error::Mcp(format!("tool not dispatchable: {}", name))),
        }
    }
    .await;

    let duration_ms = started.elapsed().as_millis() as u64;
    if security.audit_mcp_calls {
        let (category, action, session_id, status, is_error) = match &outcome {
            Ok((_, cat, act, sid, tool_err)) => (
                cat.clone(),
                *act,
                sid.clone(),
                if *tool_err {
                    AuditStatus::Failure
                } else {
                    AuditStatus::Success
                },
                *tool_err,
            ),
            Err(_) => (
                AuditCategory::System,
                "mcp_call_error",
                None,
                AuditStatus::Failure,
                true,
            ),
        };
        let details = serde_json::json!({
            "tool": name,
            "params": p,
            "isError": is_error,
        });
        // AuditLog::record 内部已对 details 执行 redact_json，此处不重复脱敏
        let mut record =
            AuditRecord::new(category, action, status, format!("MCP tool: {}", name))
                .details(details)
                .duration_ms(duration_ms);
        if let Some(sid) = session_id {
            record = record.session(sid);
        }
        record_audit(&state.audit, record).await;
    }

    outcome.map(|(content, _, _, _, is_error)| McpCallResult { content, is_error })
}

/// 查询外部 MCP 服务器运行状态
#[tauri::command]
pub async fn mcp_server_status(manager: State<'_, McpServerManager>) -> Result<McpServerStatus> {
    Ok(manager.status().await)
}

/// 策略预演结果（供 UI 即时校验与测试）
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PolicyEvaluation {
    pub allowed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<policy::PolicyError>,
}

/// 读取当前 MCP 安全配置
#[tauri::command]
pub async fn mcp_get_security_config(
    config_state: State<'_, ConfigState>,
) -> Result<McpSecurityConfig> {
    Ok(config_state.config.read().await.mcp_security.clone())
}

/// 更新 MCP 安全配置（仅改 mcp_security 字段并原子落盘）
#[tauri::command]
pub async fn mcp_update_security_config(
    config_state: State<'_, ConfigState>,
    security: McpSecurityConfig,
) -> Result<McpSecurityConfig> {
    config_state
        .update(|current| {
            current.mcp_security = security;
            Ok(())
        })
        .await
        .map(|cfg| cfg.mcp_security)
}

/// 纯校验预演：不执行命令、不写审计
#[tauri::command]
pub async fn mcp_evaluate_policy(
    config_state: State<'_, ConfigState>,
    tool: String,
    params: Option<serde_json::Value>,
) -> Result<PolicyEvaluation> {
    let security = config_state.config.read().await.mcp_security.clone();
    let p = params.unwrap_or(serde_json::Value::Null);
    Ok(match policy::evaluate_policy(&tool, &p, &security) {
        Ok(()) => PolicyEvaluation {
            allowed: true,
            error: None,
        },
        Err(err) => PolicyEvaluation {
            allowed: false,
            error: Some(err),
        },
    })
}

/// 启动外部 MCP 服务器（先校验配置与白名单，若已运行则返回错误）
#[tauri::command]
pub async fn mcp_start_server(
    manager: State<'_, McpServerManager>,
    config_state: State<'_, ConfigState>,
    ssh_state: State<'_, SshState>,
    config: McpServerConfig,
) -> Result<McpServerStatus> {
    let security = config_state.config.read().await.mcp_security.clone();
    config.validate()?;
    if let Err(policy_err) = policy::validate_server_binary(&config.command, &security) {
        if security.audit_mcp_calls {
            audit_policy_block(
                &ssh_state.audit,
                &security,
                "mcp_start_server",
                &policy_err,
                None,
            )
            .await;
        }
        return Err(Error::McpPolicy(policy_err));
    }
    let result = manager.start(config.clone()).await;
    match &result {
        Ok(status) => {
            audit_server_event(
                &ssh_state.audit,
                &security,
                "mcp_server_start",
                AuditStatus::Success,
                &config,
                serde_json::json!({ "pid": status.pid }),
            )
            .await;
        }
        Err(e) => {
            audit_server_event(
                &ssh_state.audit,
                &security,
                "mcp_server_start",
                AuditStatus::Failure,
                &config,
                serde_json::json!({ "lastError": e.to_string() }),
            )
            .await;
        }
    }
    result
}

/// 停止外部 MCP 服务器（幂等）
#[tauri::command]
pub async fn mcp_stop_server(
    manager: State<'_, McpServerManager>,
    config_state: State<'_, ConfigState>,
    ssh_state: State<'_, SshState>,
) -> Result<McpServerStatus> {
    let security = config_state.config.read().await.mcp_security.clone();
    let before = manager.status().await;
    let result = manager.stop().await;
    if security.audit_mcp_calls {
        let cfg = McpServerConfig {
            command: before.command.clone().unwrap_or_default(),
            args: Vec::new(),
            enabled: false,
        };
        audit_server_event(
            &ssh_state.audit,
            &security,
            "mcp_server_stop",
            AuditStatus::Success,
            &cfg,
            serde_json::json!({ "pid": before.pid }),
        )
        .await;
    }
    result
}

// ============== 单元测试 ==============

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_builtin_tools_nonempty_and_serializable() {
        let tools = builtin_tools();
        assert!(!tools.is_empty());
        // 至少包含 ssh_exec / sftp_list_dir / system_metrics
        let names: Vec<&str> = tools.iter().map(|t| t.name.as_str()).collect();
        assert!(names.contains(&"ssh_exec"));
        assert!(names.contains(&"sftp_list_dir"));
        assert!(names.contains(&"system_metrics"));

        // 序列化应无错误，且含 inputSchema 字段
        let json = serde_json::to_value(&tools).unwrap();
        assert!(json.is_array());
        assert!(json[0].get("inputSchema").is_some());
    }

    #[test]
    fn test_config_validate() {
        // 空命令应被拒绝
        let empty = McpServerConfig {
            command: "  ".into(),
            args: vec![],
            enabled: false,
        };
        assert!(empty.validate().is_err());

        // 正常命令应通过
        let ok = McpServerConfig {
            command: "my-mcp-server".into(),
            args: vec!["--port".into(), "8080".into()],
            enabled: true,
        };
        assert!(ok.validate().is_ok());

        // 含控制字符的参数应被拒绝
        let bad_arg = McpServerConfig {
            command: "x".into(),
            args: vec!["bad\narg".into()],
            enabled: false,
        };
        assert!(bad_arg.validate().is_err());

        // 参数过多应被拒绝
        let too_many = McpServerConfig {
            command: "x".into(),
            args: (0..65).map(|i| format!("a{}", i)).collect(),
            enabled: false,
        };
        assert!(too_many.validate().is_err());
    }

    #[test]
    fn test_validate_params() {
        let tool = builtin_tools()
            .into_iter()
            .find(|t| t.name == "ssh_exec")
            .unwrap();

        // 缺少必填项
        let p = serde_json::json!({ "sessionId": "abc" });
        assert!(validate_params(&tool, &p).is_err());

        // 必填齐全
        let p2 = serde_json::json!({ "sessionId": "abc", "command": "ls" });
        assert!(validate_params(&tool, &p2).is_ok());

        // 空字符串视为缺失
        let p3 = serde_json::json!({ "sessionId": "", "command": "ls" });
        assert!(validate_params(&tool, &p3).is_err());
    }

    #[test]
    fn test_get_str() {
        let p = serde_json::json!({ "a": "hello", "b": 123 });
        assert_eq!(get_str(&p, "a").unwrap(), "hello");
        assert!(get_str(&p, "b").is_err());
        assert!(get_str(&p, "missing").is_err());
    }
}
