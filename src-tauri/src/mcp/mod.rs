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
use crate::ssh::SshState;

pub mod policy;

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
        match ProcCommand::new(&config.command)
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

/// 调用一个内置 MCP 工具（分发到已连接的 SSH 会话）
#[tauri::command]
pub async fn mcp_call_tool(
    state: State<'_, SshState>,
    name: String,
    params: Option<serde_json::Value>,
) -> Result<McpCallResult> {
    let tool = builtin_tools()
        .into_iter()
        .find(|t| t.name == name)
        .ok_or_else(|| Error::Mcp(format!("unknown MCP tool: {}", name)))?;

    let p = params.unwrap_or(serde_json::Value::Null);
    validate_params(&tool, &p)?;

    match name.as_str() {
        "ssh_exec" => {
            let session_id = get_str(&p, "sessionId")?.to_string();
            let command = get_str(&p, "command")?.to_string();
            let res = crate::ssh::ssh_execute(state, session_id, command).await?;
            let is_error = res.exit_code != 0;
            Ok(McpCallResult {
                content: serde_json::json!({
                    "stdout": res.stdout,
                    "stderr": res.stderr,
                    "exitCode": res.exit_code,
                    "durationMs": res.duration_ms,
                }),
                is_error,
            })
        }
        "ssh_list_sessions" => {
            let ids = crate::ssh::ssh_list_sessions(state).await?;
            Ok(McpCallResult {
                content: serde_json::json!(ids),
                is_error: false,
            })
        }
        "sftp_list_dir" => {
            let session_id = get_str(&p, "sessionId")?.to_string();
            let path = get_str(&p, "path")?.to_string();
            let entries = crate::sftp::sftp_list_dir(state, session_id, path).await?;
            Ok(McpCallResult {
                content: serde_json::json!(entries),
                is_error: false,
            })
        }
        "system_metrics" => {
            let session_id = get_str(&p, "sessionId")?.to_string();
            let m = crate::monitor::monitor_collect_metrics(state, session_id).await?;
            Ok(McpCallResult {
                content: serde_json::to_value(&m)?,
                is_error: false,
            })
        }
        _ => Err(Error::Mcp(format!("tool not dispatchable: {}", name))),
    }
}

/// 查询外部 MCP 服务器运行状态
#[tauri::command]
pub async fn mcp_server_status(manager: State<'_, McpServerManager>) -> Result<McpServerStatus> {
    Ok(manager.status().await)
}

/// 启动外部 MCP 服务器（先校验配置，若已运行则返回错误）
#[tauri::command]
pub async fn mcp_start_server(
    manager: State<'_, McpServerManager>,
    config_state: State<'_, crate::config::ConfigState>,
    config: McpServerConfig,
) -> Result<McpServerStatus> {
    let security = config_state.config.read().await.mcp_security.clone();
    config.validate()?;
    policy::validate_server_binary(&config.command, &security).map_err(Error::McpPolicy)?;
    manager.start(config).await
}

/// 停止外部 MCP 服务器（幂等）
#[tauri::command]
pub async fn mcp_stop_server(
    manager: State<'_, McpServerManager>,
) -> Result<McpServerStatus> {
    manager.stop().await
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
