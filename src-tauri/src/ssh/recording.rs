//! Terminal session recording and playback storage.

use std::collections::{HashMap, VecDeque};
use std::fs::{self, File};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Instant;

use chrono::Utc;
use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;

use crate::{Error, Result};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RecordingStatus {
    Active,
    Completed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingFrame {
    pub offset_ms: u64,
    pub stream: String,
    pub data: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalRecordingSummary {
    pub id: String,
    pub session_id: String,
    pub host: String,
    pub username: String,
    pub started_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ended_at: Option<i64>,
    pub duration_ms: u64,
    pub bytes: u64,
    pub frame_count: usize,
    pub status: RecordingStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalRecording {
    #[serde(flatten)]
    pub summary: TerminalRecordingSummary,
    pub frames: Vec<RecordingFrame>,
}

impl TerminalRecording {
    pub fn to_asciicast(&self, width: u16, height: u16) -> Result<String> {
        let header = serde_json::json!({
            "version": 2,
            "width": width,
            "height": height,
            "timestamp": self.summary.started_at / 1000,
            "title": format!("{}@{}", self.summary.username, self.summary.host),
            "env": {
                "TERM": "xterm-256color",
                "SHELL": "ssh-echo"
            }
        });

        let mut out = String::new();
        out.push_str(&serde_json::to_string(&header)?);
        out.push('\n');

        for frame in &self.frames {
            let stream = match frame.stream.as_str() {
                "input" => "i",
                _ => "o",
            };
            let timestamp = (frame.offset_ms as f64) / 1000.0;
            let event = serde_json::json!([timestamp, stream, frame.data]);
            out.push_str(&serde_json::to_string(&event)?);
            out.push('\n');
        }

        Ok(out)
    }
}

struct ActiveRecording {
    recording: TerminalRecording,
    started: Instant,
}

#[derive(Clone)]
pub struct RecordingStore {
    inner: Arc<Mutex<RecordingInner>>,
}

struct RecordingInner {
    active: HashMap<String, ActiveRecording>,
    completed: VecDeque<TerminalRecording>,
    path: Option<PathBuf>,
    capacity: usize,
}

impl RecordingStore {
    pub fn new(capacity: usize) -> Self {
        Self::with_path(default_path().ok(), capacity).unwrap_or_else(|e| {
            log::warn!("Recording persistence disabled: {}", e);
            Self::memory_only(capacity)
        })
    }

    pub fn memory_only(capacity: usize) -> Self {
        Self {
            inner: Arc::new(Mutex::new(RecordingInner {
                active: HashMap::new(),
                completed: VecDeque::new(),
                path: None,
                capacity: capacity.max(1),
            })),
        }
    }

    pub fn with_path(path: Option<PathBuf>, capacity: usize) -> Result<Self> {
        let capacity = capacity.max(1);
        let mut completed = VecDeque::new();

        if let Some(path) = &path {
            fs::create_dir_all(path)?;
            let mut recordings = Vec::new();
            for entry in fs::read_dir(path)? {
                let entry = entry?;
                if entry.path().extension().and_then(|ext| ext.to_str()) != Some("json") {
                    continue;
                }
                match File::open(entry.path())
                    .ok()
                    .and_then(|file| serde_json::from_reader::<_, TerminalRecording>(file).ok())
                {
                    Some(recording) => recordings.push(recording),
                    None => log::warn!("Skipping invalid terminal recording: {:?}", entry.path()),
                }
            }
            recordings.sort_by_key(|recording| recording.summary.started_at);
            for recording in recordings {
                completed.push_back(recording);
                while completed.len() > capacity {
                    completed.pop_front();
                }
            }
        }

        Ok(Self {
            inner: Arc::new(Mutex::new(RecordingInner {
                active: HashMap::new(),
                completed,
                path,
                capacity,
            })),
        })
    }

    pub async fn start(
        &self,
        session_id: String,
        host: String,
        username: String,
    ) -> Result<TerminalRecordingSummary> {
        let mut inner = self.inner.lock().await;
        if inner.active.contains_key(&session_id) {
            return Err(Error::Ssh("Terminal recording already active".into()));
        }

        let id = uuid::Uuid::new_v4().to_string();
        let summary = TerminalRecordingSummary {
            id,
            session_id: session_id.clone(),
            host,
            username,
            started_at: Utc::now().timestamp_millis(),
            ended_at: None,
            duration_ms: 0,
            bytes: 0,
            frame_count: 0,
            status: RecordingStatus::Active,
        };

        inner.active.insert(
            session_id,
            ActiveRecording {
                recording: TerminalRecording {
                    summary: summary.clone(),
                    frames: Vec::new(),
                },
                started: Instant::now(),
            },
        );

        Ok(summary)
    }

    pub async fn append_output(&self, session_id: &str, data: &str) {
        let mut inner = self.inner.lock().await;
        if let Some(active) = inner.active.get_mut(session_id) {
            active.recording.summary.duration_ms = active.started.elapsed().as_millis() as u64;
            active.recording.summary.bytes += data.as_bytes().len() as u64;
            active.recording.summary.frame_count += 1;
            active.recording.frames.push(RecordingFrame {
                offset_ms: active.recording.summary.duration_ms,
                stream: "output".to_string(),
                data: data.to_string(),
            });
        }
    }

    pub async fn stop(&self, session_id: &str) -> Result<TerminalRecording> {
        let mut inner = self.inner.lock().await;
        let mut active = inner
            .active
            .remove(session_id)
            .ok_or_else(|| Error::Ssh("Terminal recording is not active".into()))?;

        active.recording.summary.duration_ms = active.started.elapsed().as_millis() as u64;
        active.recording.summary.ended_at = Some(Utc::now().timestamp_millis());
        active.recording.summary.status = RecordingStatus::Completed;

        if let Some(path) = &inner.path {
            persist_recording(path, &active.recording)?;
        }

        inner.completed.push_back(active.recording.clone());
        while inner.completed.len() > inner.capacity {
            inner.completed.pop_front();
        }

        Ok(active.recording)
    }

    pub async fn list(&self) -> Vec<TerminalRecordingSummary> {
        let inner = self.inner.lock().await;
        let mut summaries: Vec<TerminalRecordingSummary> = inner
            .completed
            .iter()
            .rev()
            .map(|recording| recording.summary.clone())
            .collect();

        summaries.extend(
            inner
                .active
                .values()
                .map(|active| {
                    let mut summary = active.recording.summary.clone();
                    summary.duration_ms = active.started.elapsed().as_millis() as u64;
                    summary
                })
                .collect::<Vec<_>>(),
        );

        summaries.sort_by(|a, b| b.started_at.cmp(&a.started_at));
        summaries
    }

    pub async fn get(&self, recording_id: &str) -> Result<TerminalRecording> {
        let inner = self.inner.lock().await;

        if let Some(recording) = inner
            .active
            .values()
            .find(|active| active.recording.summary.id == recording_id)
            .map(|active| active.recording.clone())
        {
            return Ok(recording);
        }

        if let Some(recording) = inner
            .completed
            .iter()
            .find(|recording| recording.summary.id == recording_id)
            .cloned()
        {
            return Ok(recording);
        }

        if let Some(path) = &inner.path {
            let file = File::open(path.join(format!("{}.json", recording_id)))?;
            return serde_json::from_reader(file).map_err(Error::from);
        }

        Err(Error::Ssh(format!("Recording not found: {}", recording_id)))
    }

    pub async fn delete(&self, recording_id: &str) -> Result<()> {
        let mut inner = self.inner.lock().await;

        if inner
            .active
            .values()
            .any(|active| active.recording.summary.id == recording_id)
        {
            return Err(Error::Ssh("Cannot delete an active terminal recording".into()));
        }

        let before = inner.completed.len();
        inner
            .completed
            .retain(|recording| recording.summary.id != recording_id);
        let removed_from_memory = inner.completed.len() != before;

        let mut removed_from_disk = false;
        if let Some(path) = &inner.path {
            let file_path = path.join(format!("{}.json", recording_id));
            if file_path.exists() {
                fs::remove_file(file_path)?;
                removed_from_disk = true;
            }
        }

        if removed_from_memory || removed_from_disk {
            Ok(())
        } else {
            Err(Error::Ssh(format!("Recording not found: {}", recording_id)))
        }
    }

    pub async fn export_asciicast(
        &self,
        recording_id: &str,
        width: u16,
        height: u16,
    ) -> Result<String> {
        self.get(recording_id).await?.to_asciicast(width, height)
    }

    pub async fn is_active(&self, session_id: &str) -> bool {
        self.inner.lock().await.active.contains_key(session_id)
    }
}

fn default_path() -> Result<PathBuf> {
    let dir = dirs::data_local_dir()
        .ok_or_else(|| Error::Config("No data dir".into()))?
        .join("sshlicco")
        .join("recordings");
    Ok(dir)
}

fn persist_recording(path: &PathBuf, recording: &TerminalRecording) -> Result<()> {
    fs::create_dir_all(path)?;
    let file = File::create(path.join(format!("{}.json", recording.summary.id)))?;
    serde_json::to_writer_pretty(file, recording)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn records_output_frames_until_stopped() {
        let store = RecordingStore::memory_only(10);
        let summary = store
            .start("s1".into(), "prod.example.com".into(), "deploy".into())
            .await
            .unwrap();

        store.append_output("s1", "hello").await;
        store.append_output("s1", "\nworld").await;
        let recording = store.stop("s1").await.unwrap();

        assert_eq!(recording.summary.id, summary.id);
        assert_eq!(recording.summary.bytes, 11);
        assert_eq!(recording.summary.frame_count, 2);
        assert_eq!(recording.frames[0].stream, "output");
    }

    #[test]
    fn exports_asciicast_v2() {
        let recording = TerminalRecording {
            summary: TerminalRecordingSummary {
                id: "r1".into(),
                session_id: "s1".into(),
                host: "prod.example.com".into(),
                username: "deploy".into(),
                started_at: 1_700_000_000_000,
                ended_at: Some(1_700_000_001_000),
                duration_ms: 1000,
                bytes: 11,
                frame_count: 2,
                status: RecordingStatus::Completed,
            },
            frames: vec![
                RecordingFrame {
                    offset_ms: 0,
                    stream: "output".into(),
                    data: "hello".into(),
                },
                RecordingFrame {
                    offset_ms: 500,
                    stream: "output".into(),
                    data: "\nworld".into(),
                },
            ],
        };

        let cast = recording.to_asciicast(100, 30).unwrap();
        let lines: Vec<&str> = cast.lines().collect();

        assert_eq!(lines.len(), 3);
        assert!(lines[0].contains("\"version\":2"));
        assert!(lines[0].contains("\"width\":100"));
        assert_eq!(lines[1], "[0.0,\"o\",\"hello\"]");
        assert_eq!(lines[2], "[0.5,\"o\",\"\\nworld\"]");
    }

    #[tokio::test]
    async fn deletes_completed_recording() {
        let store = RecordingStore::memory_only(10);
        let summary = store
            .start("s1".into(), "prod.example.com".into(), "deploy".into())
            .await
            .unwrap();
        store.append_output("s1", "hello").await;
        store.stop("s1").await.unwrap();

        store.delete(&summary.id).await.unwrap();

        assert!(store.get(&summary.id).await.is_err());
        assert!(store.list().await.is_empty());
    }
}
