//! 应用配置管理

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Manager, State};
use tokio::sync::RwLock;
use crate::{Error, Result};

pub fn register_commands(_app: &AppHandle) -> Result<()> {
    log::info!("⚙️ Config module commands registered");
    Ok(())
}

fn default_true() -> bool {
    true
}

fn default_remote_base_dir() -> String {
    "/home".to_string()
}

fn default_sensitive_paths() -> Vec<String> {
    [
        "/",
        "/etc/shadow",
        "/etc/passwd",
        "/etc",
        "/root",
        "/boot",
        "/proc",
        "/sys",
        "/dev",
        "/bin",
        "/sbin",
        "/usr/bin",
        "/usr/sbin",
        "/lib",
        "/lib64",
        "/var/log",
        "/var/lib/docker",
        "/var/lib/mysql",
        "/var/lib/postgresql",
        "/var/lib/redis",
        "C:\\Windows",
        "C:\\Program Files",
        "C:\\Program Files (x86)",
        "C:\\ProgramData",
        "C:\\Recovery",
        "C:\\$Recycle.Bin",
    ]
    .iter()
    .map(|s| (*s).to_string())
    .collect()
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum McpSecurityLevel {
    Strict,
    #[default]
    Balanced,
    Relaxed,
}

/// 内置 MCP 安全护栏配置（对应 config.toml 的 [mcpSecurity] 段）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpSecurityConfig {
    /// 安全级别：strict | balanced（默认）| relaxed
    #[serde(default)]
    pub security_level: McpSecurityLevel,

    /// 全局禁止删除命令（rm/rmdir/unlink/find -delete），默认 true（硬拦截）
    #[serde(default = "default_true")]
    pub forbid_rm_commands: bool,

    /// 在 Strict 模式下追加允许的基础命令名
    #[serde(default)]
    pub extra_allowed_commands: Vec<String>,

    /// SFTP MCP 工具允许访问的远端根目录（Strict/Balanced 生效）
    #[serde(default = "default_remote_base_dir")]
    pub remote_base_dir: String,

    /// 所有模式均拒绝访问的敏感路径列表
    #[serde(default = "default_sensitive_paths")]
    pub sensitive_paths: Vec<String>,

    /// 是否将 MCP 工具调用与策略拦截写入审计日志
    #[serde(default = "default_true")]
    pub audit_mcp_calls: bool,

    /// 外部 MCP 服务器可选可执行文件白名单（为空表示仅做基础合法性校验）
    #[serde(default)]
    pub allowed_server_binaries: Vec<String>,
}

impl Default for McpSecurityConfig {
    fn default() -> Self {
        Self {
            security_level: McpSecurityLevel::default(),
            forbid_rm_commands: true,
            extra_allowed_commands: Vec::new(),
            remote_base_dir: default_remote_base_dir(),
            sensitive_paths: default_sensitive_paths(),
            audit_mcp_calls: true,
            allowed_server_binaries: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    #[serde(default, alias = "theme")]
    pub theme: String,
    #[serde(default, alias = "language")]
    pub language: String,
    #[serde(default, alias = "terminal")]
    pub terminal: TerminalConfig,
    #[serde(default, alias = "ssh")]
    pub ssh: SshConfig,
    #[serde(default, alias = "security")]
    pub security: SecurityConfig,
    #[serde(default, alias = "ui")]
    pub ui: UiConfig,
    #[serde(default, alias = "mcp_security")]
    pub mcp_security: McpSecurityConfig,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalConfig {
    #[serde(default, alias = "font_family")]
    pub font_family: String,
    #[serde(default, alias = "font_size")]
    pub font_size: u32,
    #[serde(default, alias = "cursor_blink")]
    pub cursor_blink: bool,
    #[serde(default, alias = "scrollback")]
    pub scrollback: u32,
    #[serde(default, alias = "shell")]
    pub shell: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshConfig {
    #[serde(default, alias = "default_timeout")]
    pub default_timeout: u64,
    #[serde(default, alias = "keepalive_interval")]
    pub keepalive_interval: u32,
    #[serde(default, alias = "strict_host_key_checking")]
    pub strict_host_key_checking: bool,
    #[serde(default, alias = "compression")]
    pub compression: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SecurityConfig {
    #[serde(default, alias = "password_cipher")]
    pub password_cipher: String,
    #[serde(default, alias = "auto_lock_minutes")]
    pub auto_lock_minutes: u32,
    #[serde(default, alias = "require_master_password")]
    pub require_master_password: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiConfig {
    #[serde(default, alias = "show_sidebar")]
    pub show_sidebar: bool,
    #[serde(default, alias = "show_statusbar")]
    pub show_statusbar: bool,
    #[serde(default, alias = "tab_position")]
    pub tab_position: String,
    #[serde(default, alias = "accent_color")]
    pub accent_color: String,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            theme: "auto".to_string(),
            language: "zh-CN".to_string(),
            terminal: TerminalConfig {
                font_family: "JetBrains Mono, Cascadia Code, monospace".to_string(),
                font_size: 14,
                cursor_blink: true,
                scrollback: 10000,
                shell: std::env::var("SHELL").unwrap_or_else(|_| "/bin/bash".to_string()),
            },
            ssh: SshConfig {
                default_timeout: 30,
                keepalive_interval: 30,
                strict_host_key_checking: false,
                compression: false,
            },
            security: SecurityConfig {
                password_cipher: "aes-256-gcm".to_string(),
                auto_lock_minutes: 0,
                require_master_password: false,
            },
            ui: UiConfig {
                show_sidebar: true,
                show_statusbar: true,
                tab_position: "top".to_string(),
                accent_color: "#3b82f6".to_string(),
            },
            mcp_security: McpSecurityConfig::default(),
        }
    }
}

impl AppConfig {
    /// 从默认路径加载
    pub fn load(_app: &AppHandle) -> Result<Self> {
        let path = config_path()?;
        if !path.exists() {
            let config = Self::default();
            config.save(&path)?;
            return Ok(config);
        }
        let content = std::fs::read_to_string(&path)
            .map_err(|e| Error::Config(format!("Read config: {}", e)))?;
        toml::from_str(&content)
            .map_err(|e| Error::Config(format!("Parse config: {}", e)))
    }

    /// 保存到指定路径
    pub fn save(&self, path: &PathBuf) -> Result<()> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let content = toml::to_string_pretty(self)
            .map_err(|e| Error::Config(format!("Serialize: {}", e)))?;
        std::fs::write(path, content)?;
        Ok(())
    }

    /// 保存到默认路径
    pub fn save_default(&self) -> Result<()> {
        self.save(&config_path()?)
    }

    /// 校验配置合法性（包括 MCP 安全配置）
    pub fn validate(&self) -> Result<()> {
        crate::mcp::policy::validate_security_config(&self.mcp_security)
            .map_err(|e| Error::Config(e.message))
    }
}

pub(crate) fn config_path() -> Result<PathBuf> {
    let dir = dirs::config_dir()
        .ok_or_else(|| Error::Config("No config dir".into()))?
        .join("sshlicco");
    std::fs::create_dir_all(&dir)?;
    Ok(dir.join("config.toml"))
}

/// 配置状态（用于 Tauri State），作为配置读写的唯一入口
pub struct ConfigState {
    pub config: Arc<RwLock<AppConfig>>,
    config_path: PathBuf,
}

impl ConfigState {
    pub fn new(config: AppConfig) -> Result<Self> {
        Ok(Self {
            config: Arc::new(RwLock::new(config)),
            config_path: config_path()?,
        })
    }

    /// 在写锁内修改配置并原子落盘；落盘失败时内存保持不变
    pub async fn update<F>(&self, f: F) -> Result<AppConfig>
    where
        F: FnOnce(&mut AppConfig) -> Result<()>,
    {
        let mut guard = self.config.write().await;
        let mut next = guard.clone();
        f(&mut next)?;
        next.validate()?;

        let tmp = self.config_path.with_extension("toml.tmp");
        let content = toml::to_string_pretty(&next)
            .map_err(|e| Error::Config(format!("Serialize: {}", e)))?;
        if let Some(parent) = tmp.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let write_result = (|| -> Result<()> {
            std::fs::write(&tmp, content)?;
            #[cfg(windows)]
            if self.config_path.exists() {
                std::fs::remove_file(&self.config_path)?;
            }
            std::fs::rename(&tmp, &self.config_path)?;
            Ok(())
        })();
        if let Err(e) = write_result {
            let _ = std::fs::remove_file(&tmp);
            return Err(e);
        }
        *guard = next.clone();
        Ok(next)
    }
}

/// 读取完整配置
#[tauri::command]
pub async fn config_get(state: State<'_, ConfigState>) -> Result<AppConfig> {
    Ok(state.config.read().await.clone())
}

/// 全量更新配置并持久化
#[tauri::command]
pub async fn config_set(state: State<'_, ConfigState>, config: AppConfig) -> Result<()> {
    state.update(|current| {
        *current = config;
        Ok(())
    }).await?;
    Ok(())
}

/// 恢复默认配置并持久化
#[tauri::command]
pub async fn config_reset(state: State<'_, ConfigState>) -> Result<AppConfig> {
    state.update(|current| {
        *current = AppConfig::default();
        Ok(())
    }).await
}

/// 打开日志目录（系统文件管理器）
#[tauri::command]
pub fn open_log_dir(app_handle: AppHandle) -> Result<String> {
    let log_dir = app_handle
        .path()
        .app_log_dir()
        .map_err(|e| Error::Config(format!("Get log dir: {}", e)))?;

    std::fs::create_dir_all(&log_dir)?;

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&log_dir)
            .spawn()
            .ok();
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&log_dir)
            .spawn()
            .ok();
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&log_dir)
            .spawn()
            .ok();
    }

    let path_str = log_dir.to_string_lossy().to_string();
    log::info!("Opened log directory: {}", path_str);
    Ok(path_str)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_snake_case_toml_still_loads() {
        let legacy = r##"
theme = "dark"
language = "en-US"

[terminal]
font_family = "Consolas"
font_size = 16
cursor_blink = false
scrollback = 2000
shell = "/bin/zsh"

[ssh]
default_timeout = 45
keepalive_interval = 10
strict_host_key_checking = true
compression = true

[security]
password_cipher = "aes-256-gcm"
auto_lock_minutes = 15
require_master_password = true

[ui]
show_sidebar = false
show_statusbar = false
tab_position = "bottom"
accent_color = "#ff0000"
"##;
        let cfg: AppConfig = toml::from_str(legacy).unwrap();
        assert_eq!(cfg.terminal.font_family, "Consolas");
        assert_eq!(cfg.ssh.keepalive_interval, 10);
        assert!(cfg.ssh.strict_host_key_checking);
        assert_eq!(cfg.ui.tab_position, "bottom");
        assert_eq!(cfg.mcp_security.security_level, McpSecurityLevel::Balanced);
        assert!(cfg.mcp_security.forbid_rm_commands);
        assert_eq!(cfg.mcp_security.remote_base_dir, "/home");
    }

    #[test]
    fn camel_case_round_trip() {
        let mut cfg = AppConfig::default();
        cfg.mcp_security.security_level = McpSecurityLevel::Strict;
        cfg.mcp_security.allowed_server_binaries.push("node".into());
        let text = toml::to_string_pretty(&cfg).unwrap();
        assert!(text.contains("mcpSecurity"));
        assert!(text.contains("forbidRmCommands"));
        assert!(text.contains("keepaliveInterval"));
        let parsed: AppConfig = toml::from_str(&text).unwrap();
        assert_eq!(parsed.mcp_security.security_level, McpSecurityLevel::Strict);
        assert_eq!(parsed.mcp_security.allowed_server_binaries, vec!["node"]);
        assert_eq!(parsed.ssh.keepalive_interval, 30);
    }
}
