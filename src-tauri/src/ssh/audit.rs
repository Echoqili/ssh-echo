//! Structured SSH activity audit log.

use std::collections::VecDeque;
use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::sync::Arc;

use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::Mutex;

use crate::{Error, Result};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AuditCategory {
    Connection,
    Command,
    Shell,
    File,
    Database,
    Security,
    System,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AuditStatus {
    Started,
    Success,
    Failure,
    Info,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditEvent {
    pub id: u64,
    pub timestamp: i64,
    pub category: AuditCategory,
    pub action: String,
    pub status: AuditStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub host: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    pub summary: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<u64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditFilter {
    pub session_id: Option<String>,
    pub category: Option<AuditCategory>,
    pub status: Option<AuditStatus>,
    pub query: Option<String>,
    pub limit: Option<usize>,
}

#[derive(Debug, Clone)]
pub struct AuditRecord {
    pub category: AuditCategory,
    pub action: String,
    pub status: AuditStatus,
    pub session_id: Option<String>,
    pub host: Option<String>,
    pub username: Option<String>,
    pub summary: String,
    pub details: Option<Value>,
    pub duration_ms: Option<u64>,
}

impl AuditRecord {
    pub fn new(
        category: AuditCategory,
        action: impl Into<String>,
        status: AuditStatus,
        summary: impl Into<String>,
    ) -> Self {
        Self {
            category,
            action: action.into(),
            status,
            session_id: None,
            host: None,
            username: None,
            summary: summary.into(),
            details: None,
            duration_ms: None,
        }
    }

    pub fn session(mut self, session_id: impl Into<String>) -> Self {
        self.session_id = Some(session_id.into());
        self
    }

    pub fn host(mut self, host: impl Into<String>) -> Self {
        self.host = Some(host.into());
        self
    }

    pub fn username(mut self, username: impl Into<String>) -> Self {
        self.username = Some(username.into());
        self
    }

    pub fn details(mut self, details: Value) -> Self {
        self.details = Some(details);
        self
    }

    pub fn duration_ms(mut self, duration_ms: u64) -> Self {
        self.duration_ms = Some(duration_ms);
        self
    }
}

#[derive(Clone)]
pub struct AuditLog {
    inner: Arc<Mutex<AuditInner>>,
}

struct AuditInner {
    events: VecDeque<AuditEvent>,
    next_id: u64,
    path: Option<PathBuf>,
    capacity: usize,
}

impl AuditLog {
    pub fn new(capacity: usize) -> Self {
        Self::with_path(default_path().ok(), capacity).unwrap_or_else(|e| {
            log::warn!("Audit log persistence disabled: {}", e);
            Self::memory_only(capacity)
        })
    }

    pub fn memory_only(capacity: usize) -> Self {
        Self {
            inner: Arc::new(Mutex::new(AuditInner {
                events: VecDeque::new(),
                next_id: 1,
                path: None,
                capacity: capacity.max(1),
            })),
        }
    }

    pub fn with_path(path: Option<PathBuf>, capacity: usize) -> Result<Self> {
        let capacity = capacity.max(1);
        let mut events = VecDeque::new();
        let mut max_id = 0;

        if let Some(path) = &path {
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent)?;
            }

            if path.exists() {
                let file = File::open(path)?;
                for line in BufReader::new(file).lines() {
                    let line = line?;
                    if line.trim().is_empty() {
                        continue;
                    }
                    match serde_json::from_str::<AuditEvent>(&line) {
                        Ok(event) => {
                            max_id = max_id.max(event.id);
                            events.push_back(event);
                            while events.len() > capacity {
                                events.pop_front();
                            }
                        }
                        Err(e) => log::warn!("Skipping invalid audit event: {}", e),
                    }
                }
            }
        }

        Ok(Self {
            inner: Arc::new(Mutex::new(AuditInner {
                events,
                next_id: max_id + 1,
                path,
                capacity,
            })),
        })
    }

    pub async fn record(&self, record: AuditRecord) -> Result<u64> {
        let mut inner = self.inner.lock().await;
        let id = inner.next_id;
        inner.next_id += 1;

        // 落盘前对 details 进行脱敏，避免密码/密钥/URL 凭据进入审计日志
        let details = record.details.map(|mut d| {
            crate::security::redact_json(&mut d);
            d
        });

        let event = AuditEvent {
            id,
            timestamp: Utc::now().timestamp_millis(),
            category: record.category,
            action: record.action,
            status: record.status,
            session_id: record.session_id,
            host: record.host,
            username: record.username,
            summary: record.summary,
            details,
            duration_ms: record.duration_ms,
        };

        if let Some(path) = &inner.path {
            append_event(path, &event)?;
        }

        inner.events.push_back(event);
        while inner.events.len() > inner.capacity {
            inner.events.pop_front();
        }

        Ok(id)
    }

    pub async fn list(&self, filter: AuditFilter) -> Vec<AuditEvent> {
        let limit = filter.limit.unwrap_or(200);
        let query = filter.query.as_ref().map(|q| q.trim().to_lowercase());
        let inner = self.inner.lock().await;

        inner
            .events
            .iter()
            .rev()
            .filter(|event| matches_filter(event, &filter, query.as_deref()))
            .take(limit)
            .cloned()
            .collect()
    }

    pub async fn clear(&self) -> Result<()> {
        let mut inner = self.inner.lock().await;
        inner.events.clear();
        inner.next_id = 1;

        if let Some(path) = &inner.path {
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent)?;
            }
            File::create(path)?;
        }

        Ok(())
    }
}

fn default_path() -> Result<PathBuf> {
    let dir = dirs::data_local_dir()
        .ok_or_else(|| Error::Config("No data dir".into()))?
        .join("sshlicco")
        .join("audit");
    Ok(dir.join("activity.jsonl"))
}

fn append_event(path: &PathBuf, event: &AuditEvent) -> Result<()> {
    let mut file = OpenOptions::new().create(true).append(true).open(path)?;
    let line = serde_json::to_string(event)?;
    writeln!(file, "{}", line)?;
    Ok(())
}

fn matches_filter(event: &AuditEvent, filter: &AuditFilter, query: Option<&str>) -> bool {
    if let Some(session_id) = &filter.session_id {
        if event.session_id.as_deref() != Some(session_id.as_str()) {
            return false;
        }
    }
    if let Some(category) = &filter.category {
        if &event.category != category {
            return false;
        }
    }
    if let Some(status) = &filter.status {
        if &event.status != status {
            return false;
        }
    }
    if let Some(query) = query {
        if query.is_empty() {
            return true;
        }
        let haystack = format!(
            "{} {} {} {} {} {}",
            event.summary,
            event.action,
            event.session_id.as_deref().unwrap_or_default(),
            event.host.as_deref().unwrap_or_default(),
            event.username.as_deref().unwrap_or_default(),
            event
                .details
                .as_ref()
                .map(Value::to_string)
                .unwrap_or_default(),
        )
        .to_lowercase();
        return haystack.contains(query);
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[tokio::test]
    async fn records_and_filters_newest_first() {
        let log = AuditLog::memory_only(10);

        log.record(
            AuditRecord::new(
                AuditCategory::Connection,
                "connect",
                AuditStatus::Success,
                "Connected to prod",
            )
            .session("s1")
            .host("prod.example.com"),
        )
        .await
        .unwrap();
        log.record(
            AuditRecord::new(
                AuditCategory::Command,
                "shell_command",
                AuditStatus::Info,
                "docker ps",
            )
            .session("s1")
            .host("prod.example.com"),
        )
        .await
        .unwrap();

        let events = log
            .list(AuditFilter {
                category: Some(AuditCategory::Command),
                query: Some("docker".into()),
                ..Default::default()
            })
            .await;

        assert_eq!(events.len(), 1);
        assert_eq!(events[0].summary, "docker ps");
    }

    #[tokio::test]
    async fn persists_jsonl_events() {
        let path = std::env::temp_dir().join(format!(
            "ssh-echo-audit-test-{}.jsonl",
            uuid::Uuid::new_v4()
        ));

        let log = AuditLog::with_path(Some(path.clone()), 10).unwrap();
        log.record(
            AuditRecord::new(
                AuditCategory::Connection,
                "connect",
                AuditStatus::Failure,
                "Authentication failed",
            )
            .details(json!({ "error": "Permission denied" })),
        )
        .await
        .unwrap();

        let reloaded = AuditLog::with_path(Some(path.clone()), 10).unwrap();
        let events = reloaded.list(AuditFilter::default()).await;

        assert_eq!(events.len(), 1);
        assert_eq!(events[0].status, AuditStatus::Failure);

        let _ = std::fs::remove_file(path);
    }
}
