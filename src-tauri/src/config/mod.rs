//! 应用配置管理

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::RwLock;
use tauri::{AppHandle, Manager};
use crate::{Error, Result};

pub fn register_commands(_app: &AppHandle) -> Result<()> {
    log::info!("⚙️ Config module commands registered");
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppConfig {
    pub theme: String,
    pub language: String,
    pub terminal: TerminalConfig,
    pub ssh: SshConfig,
    pub security: SecurityConfig,
    pub ui: UiConfig,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TerminalConfig {
    pub font_family: String,
    pub font_size: u32,
    pub cursor_blink: bool,
    pub scrollback: u32,
    pub shell: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SshConfig {
    pub default_timeout: u64,
    pub keepalive_interval: u32,
    pub strict_host_key_checking: bool,
    pub compression: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SecurityConfig {
    pub password_cipher: String,
    pub auto_lock_minutes: u32,
    pub require_master_password: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UiConfig {
    pub show_sidebar: bool,
    pub show_statusbar: bool,
    pub tab_position: String,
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

    /// 保存配置
    pub fn save(&self, path: &PathBuf) -> Result<()> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let content = toml::to_string_pretty(self)
            .map_err(|e| Error::Config(format!("Serialize: {}", e)))?;
        std::fs::write(path, content)?;
        Ok(())
    }
}

fn config_path() -> Result<PathBuf> {
    let dir = dirs::config_dir()
        .ok_or_else(|| Error::Config("No config dir".into()))?
        .join("sshlicco");
    std::fs::create_dir_all(&dir)?;
    Ok(dir.join("config.toml"))
}

/// 配置状态（用于 Tauri State）
pub struct ConfigState {
    pub config: Arc<RwLock<AppConfig>>,
}

impl ConfigState {
    pub fn new(config: AppConfig) -> Self {
        Self {
            config: Arc::new(RwLock::new(config)),
        }
    }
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
