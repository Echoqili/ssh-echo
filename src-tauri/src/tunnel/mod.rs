//! SSH 隧道模块

use tauri::AppHandle;
use crate::Result;

pub fn register_commands(_app: &AppHandle) -> Result<()> {
    log::info!("🔒 Tunnel module commands registered");
    Ok(())
}

pub struct Tunnel {
    pub id: String,
    pub local_port: u16,
    pub remote_host: String,
    pub remote_port: u16,
}
