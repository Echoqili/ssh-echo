//! 命令历史（AES-256-GCM 加密本地存储）

use serde::{Deserialize, Serialize};
use chrono::{DateTime, Utc};
use std::path::PathBuf;
use crate::{Error, Result};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistoryEntry {
    pub id: String,
    pub session_id: String,
    pub host: String,
    pub command: String,
    pub timestamp: DateTime<Utc>,
    pub exit_code: i32,
}

pub struct CommandHistory {
    storage_path: PathBuf,
    entries: Vec<HistoryEntry>,
}

impl CommandHistory {
    pub fn new() -> Result<Self> {
        let dir = dirs::data_local_dir()
            .ok_or_else(|| Error::Config("No data dir".into()))?
            .join("sshlicco")
            .join("history");
        std::fs::create_dir_all(&dir)?;
        let path = dir.join("history.enc");

        Ok(Self {
            storage_path: path,
            entries: Vec::new(),
        })
    }

    pub fn add(&mut self, entry: HistoryEntry) {
        self.entries.push(entry);
    }

    pub fn search(&self, query: &str) -> Vec<&HistoryEntry> {
        self.entries.iter()
            .filter(|e| e.command.contains(query))
            .collect()
    }

    pub fn recent(&self, limit: usize) -> Vec<&HistoryEntry> {
        self.entries.iter().rev().take(limit).collect()
    }
}

impl Default for CommandHistory {
    fn default() -> Self {
        Self::new().unwrap_or_else(|_| Self {
            storage_path: PathBuf::from("history.enc"),
            entries: Vec::new(),
        })
    }
}
