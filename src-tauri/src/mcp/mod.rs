//! MCP 服务暴露 - 让 AI 助手能调用 SSH 操作
//!
//! 与 [ssh-licco](https://github.com/Echoqili/ssh-licco) 生态联动

use tauri::AppHandle;
use crate::Result;

pub fn register_commands(_app: &AppHandle) -> Result<()> {
    log::info!("🤖 MCP module commands registered");
    Ok(())
}

#[cfg(feature = "mcp")]
pub fn start_mcp_server(_app: AppHandle) -> Result<()> {
    // TODO: 启动 MCP stdio server
    log::info!("🤖 MCP server started");
    Ok(())
}
