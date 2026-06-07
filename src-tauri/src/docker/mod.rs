//! Docker 容器管理（通过 SSH 远程管理）

use tauri::AppHandle;
use crate::Result;
use serde::{Deserialize, Serialize};

pub fn register_commands(_app: &AppHandle) -> Result<()> {
    log::info!("🐳 Docker module commands registered");
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Container {
    pub id: String,
    pub name: String,
    pub image: String,
    pub status: String,
    pub state: ContainerState,
    pub ports: Vec<String>,
    pub created: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum ContainerState {
    Running,
    Paused,
    Exited,
    Dead,
    Created,
    Restarting,
}
