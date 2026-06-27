//! SQL 执行历史
//!
//! 环形缓冲（FIFO）：保留最近 N 条
//! - 内存级（应用重启清空，简化 v0.4）
//! - v0.5 可扩展为持久化（SQLite / JSON）

use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::sync::Arc;
use tokio::sync::Mutex;

/// 单条历史
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    /// 唯一 ID（递增）
    pub id: u64,
    /// 所属 conn_id
    pub conn_id: String,
    /// SQL 原文
    pub sql: String,
    /// SQL 摘要（首行截断 60 字符）
    pub summary: String,
    /// 执行时间（毫秒）
    pub execution_time_ms: u64,
    /// 执行时刻（Unix 毫秒）
    pub executed_at: i64,
    /// 是否查询语句
    pub is_query: bool,
    /// 是否成功
    pub success: bool,
    /// 错误信息（失败时填充）
    pub error: Option<String>,
    /// 影响行数 / 返回行数
    pub row_count: u64,
}

/// 环形缓冲历史管理器
#[derive(Clone)]
pub struct HistoryManager {
    inner: Arc<Mutex<HistoryInner>>,
}

struct HistoryInner {
    /// 环形队列
    entries: VecDeque<HistoryEntry>,
    /// ID 自增
    next_id: u64,
    /// 最大容量
    capacity: usize,
}

impl HistoryManager {
    pub fn new(capacity: usize) -> Self {
        Self {
            inner: Arc::new(Mutex::new(HistoryInner {
                entries: VecDeque::with_capacity(capacity),
                next_id: 1,
                capacity,
            })),
        }
    }

    /// 追加一条
    ///
    /// 容量满时弹出最旧；返回新条目的 ID
    pub async fn add(&self, mut entry: HistoryEntry) -> u64 {
        let mut g = self.inner.lock().await;
        entry.id = g.next_id;
        g.next_id += 1;

        if g.entries.len() >= g.capacity {
            g.entries.pop_front();
        }
        g.entries.push_back(entry.clone());
        entry.id
    }

    /// 列出所有（按时间倒序）
    pub async fn list(&self, conn_id: Option<&str>) -> Vec<HistoryEntry> {
        let g = self.inner.lock().await;
        let mut out: Vec<HistoryEntry> = g
            .entries
            .iter()
            .filter(|e| conn_id.map_or(true, |c| e.conn_id == c))
            .cloned()
            .collect();
        out.reverse();
        out
    }

    /// 清空
    pub async fn clear(&self) {
        let mut g = self.inner.lock().await;
        g.entries.clear();
    }

    /// 当前条数
    pub async fn len(&self) -> usize {
        self.inner.lock().await.entries.len()
    }

    /// 是否为空
    pub async fn is_empty(&self) -> bool {
        self.len().await == 0
    }
}

impl Default for HistoryManager {
    fn default() -> Self {
        Self::new(50)
    }
}

/// 生成 SQL 摘要：取首行，去首尾空白，截断 60 字符
pub fn summarize_sql(sql: &str) -> String {
    let first_line = sql.lines().next().unwrap_or("").trim();
    if first_line.chars().count() <= 60 {
        first_line.to_string()
    } else {
        let truncated: String = first_line.chars().take(57).collect();
        format!("{}...", truncated)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_summarize() {
        assert_eq!(summarize_sql("SELECT 1"), "SELECT 1");
        assert_eq!(summarize_sql("  SELECT * FROM t  "), "SELECT * FROM t");
        let long = "SELECT a, b, c, d, e, f, g, h, i, j, k, l, m, n, o, p, q FROM very_long_name";
        let s = summarize_sql(long);
        assert!(s.ends_with("..."));
        assert!(s.chars().count() <= 60);
    }

    #[tokio::test]
    async fn test_ring_buffer() {
        let m = HistoryManager::new(3);
        for i in 0..5 {
            m.add(HistoryEntry {
                id: 0,
                conn_id: "c".into(),
                sql: format!("Q{}", i),
                summary: format!("Q{}", i),
                execution_time_ms: 0,
                executed_at: 0,
                is_query: true,
                success: true,
                error: None,
                row_count: 0,
            })
            .await;
        }
        let list = m.list(None).await;
        assert_eq!(list.len(), 3);
        // 应该是 Q4 Q3 Q2（倒序）
        assert_eq!(list[0].sql, "Q4");
        assert_eq!(list[1].sql, "Q3");
        assert_eq!(list[2].sql, "Q2");
    }
}
