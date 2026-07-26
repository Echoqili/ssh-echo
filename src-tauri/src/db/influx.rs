//! InfluxDB 1.x/2.x 客户端 - 基于 HTTP API（reqwest）
//!
//! 设计要点：
//! - 不引入 influxdb crate，复用项目已有 reqwest，减小体积
//! - 1.x：`GET /query` + InfluxQL，返回 JSON（series 格式）
//! - 2.x：`POST /api/v2/query` + Flux，返回 CSV（暂不支持，留 TODO）
//! - 元数据通过 SHOW 语句获取，无需额外接口

use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::{Error, Result};

/// InfluxDB 连接配置（从 DbConnectionConfig 派生）
#[derive(Clone, Debug)]
pub struct InfluxConfig {
    pub base_url: String,
    pub username: Option<String>,
    pub password: Option<String>,
    /// InfluxDB 1.x 数据库名；2.x 用 bucket
    pub database: Option<String>,
    /// InfluxDB 2.x token（如设置则启用 2.x 协议）
    pub token: Option<String>,
    /// InfluxDB 2.x organization
    pub org: Option<String>,
    /// InfluxDB 2.x bucket（与 database 互斥，优先使用）
    pub bucket: Option<String>,
    /// HTTP 超时
    pub timeout: Duration,
}

/// InfluxDB 客户端
#[derive(Clone)]
pub struct InfluxClient {
    config: InfluxConfig,
    http: reqwest::Client,
}

impl InfluxClient {
    pub fn new(config: InfluxConfig) -> Result<Self> {
        let http = reqwest::Client::builder()
            .timeout(config.timeout)
            .build()
            .map_err(|e| Error::Database(format!("HTTP client build failed: {}", e)))?;
        Ok(Self { config, http })
    }

    pub fn config(&self) -> &InfluxConfig {
        &self.config
    }

    /// 执行 InfluxQL 查询，返回 series 格式结果
    ///
    /// 1.x：`GET /query?db=...&q=...&u=...&p=...`
    /// 2.x：暂不支持 InfluxQL，需用 Flux（参见 run_flux）
    pub async fn run_influxql(&self, query: &str) -> Result<Vec<InfluxSeries>> {
        let mut req = self.http.get(format!("{}/query", self.config.base_url.trim_end_matches('/')));
        if let Some(u) = &self.config.username {
            req = req.query(&[("u", u)]);
            if let Some(p) = &self.config.password {
                req = req.query(&[("p", p)]);
            }
        }
        if let Some(db) = &self.config.database {
            req = req.query(&[("db", db)]);
        }
        req = req.query(&[("q", query)]);

        let resp = req
            .send()
            .await
            .map_err(|e| Error::Database(format!("InfluxDB request failed: {}", e)))?;

        let status = resp.status();
        let body = resp
            .text()
            .await
            .map_err(|e| Error::Database(format!("InfluxDB body read failed: {}", e)))?;

        if !status.is_success() {
            return Err(Error::Database(format!(
                "InfluxDB query failed ({}): {}",
                status, body
            )));
        }

        let parsed: InfluxResponse = serde_json::from_str(&body).map_err(|e| {
            Error::Database(format!("InfluxDB response parse failed: {} body={}", e, body))
        })?;

        if let Some(err) = parsed.results.iter().find_map(|r| r.error.clone()) {
            return Err(Error::Database(format!("InfluxDB error: {}", err)));
        }

        let mut all_series = Vec::new();
        for r in parsed.results {
            if let Some(s) = r.series {
                all_series.extend(s);
            }
        }
        Ok(all_series)
    }

    /// 执行 Flux 查询（InfluxDB 2.x）
    ///
    /// `POST /api/v2/query?org=...`，body 为 Flux 脚本，返回 CSV
    pub async fn run_flux(&self, flux: &str) -> Result<Vec<InfluxSeries>> {
        let token = self
            .config
            .token
            .as_deref()
            .ok_or_else(|| Error::Database("Flux query requires token (InfluxDB 2.x)".into()))?;

        let mut req = self
            .http
            .post(format!("{}/api/v2/query", self.config.base_url.trim_end_matches('/')));
        req = req.header("Authorization", format!("Token {}", token));
        req = req.header("Accept", "application/csv");
        if let Some(org) = &self.config.org {
            req = req.query(&[("org", org)]);
        }
        let body = serde_json::json!({
            "query": flux,
            "type": "flux",
        });
        req = req.json(&body);

        let resp = req
            .send()
            .await
            .map_err(|e| Error::Database(format!("InfluxDB request failed: {}", e)))?;
        let status = resp.status();
        let csv = resp
            .text()
            .await
            .map_err(|e| Error::Database(format!("InfluxDB body read failed: {}", e)))?;
        if !status.is_success() {
            return Err(Error::Database(format!(
                "InfluxDB flux failed ({}): {}",
                status, csv
            )));
        }

        parse_flux_csv(&csv)
    }

    /// PING 接口验证可用性
    pub async fn ping(&self) -> Result<()> {
        let resp = self
            .http
            .get(format!("{}/ping", self.config.base_url.trim_end_matches('/')))
            .send()
            .await
            .map_err(|e| Error::Database(format!("InfluxDB ping failed: {}", e)))?;
        if resp.status().is_success() {
            Ok(())
        } else {
            Err(Error::Database(format!(
                "InfluxDB ping failed: HTTP {}",
                resp.status()
            )))
        }
    }
}

/// InfluxDB 1.x 响应结构
#[derive(Debug, Deserialize)]
struct InfluxResponse {
    #[serde(default)]
    results: Vec<InfluxResult>,
}

#[derive(Debug, Deserialize)]
struct InfluxResult {
    #[serde(default)]
    #[allow(dead_code)]
    statement_id: u32,
    #[serde(default)]
    error: Option<String>,
    #[serde(default)]
    series: Option<Vec<InfluxSeries>>,
}

/// InfluxDB 1.x series 格式
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InfluxSeries {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub columns: Vec<String>,
    #[serde(default)]
    pub values: Vec<Vec<serde_json::Value>>,
    #[serde(default)]
    pub tags: Option<std::collections::HashMap<String, String>>,
}

/// 将 InfluxDB 1.x series 列表展平为单一表格
///
/// 多个 series 时拼接所有列，相同列名只保留一份
pub fn series_to_table(series: &[InfluxSeries]) -> (Vec<String>, Vec<Vec<serde_json::Value>>) {
    if series.is_empty() {
        return (vec!["result".to_string()], vec![]);
    }
    // 单 series：直接用其列
    if series.len() == 1 {
        return (series[0].columns.clone(), series[0].values.clone());
    }
    // 多 series：合并列名
    let mut columns: Vec<String> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    // 第一个列：series 名（区分来源）
    columns.push("series_name".to_string());
    seen.insert("series_name".to_string());
    for s in series {
        for c in &s.columns {
            if seen.insert(c.clone()) {
                columns.push(c.clone());
            }
        }
    }
    // 拼接行
    let col_index: std::collections::HashMap<String, usize> = columns
        .iter()
        .enumerate()
        .map(|(i, c)| (c.clone(), i))
        .collect();
    let mut rows: Vec<Vec<serde_json::Value>> = Vec::new();
    for s in series {
        for v in &s.values {
            let mut row = vec![serde_json::Value::Null; columns.len()];
            row[0] = serde_json::json!(s.name.clone().unwrap_or_default());
            for (i, val) in v.iter().enumerate() {
                if let Some(col) = s.columns.get(i) {
                    if let Some(idx) = col_index.get(col) {
                        row[*idx] = val.clone();
                    }
                }
            }
            rows.push(row);
        }
    }
    (columns, rows)
}

/// 解析 Flux CSV 输出（InfluxDB 2.x）
///
/// 简化解析：取最后一组 #group,false 列作为表头
/// 完整 CSV 解析参考 influxdb_client 的实现
fn parse_flux_csv(csv: &str) -> Result<Vec<InfluxSeries>> {
    use std::io::{BufRead, Cursor};
    let cursor = Cursor::new(csv.as_bytes());
    let mut lines = cursor.lines();

    let mut series = Vec::new();
    let mut columns: Vec<String> = Vec::new();
    let mut values: Vec<Vec<serde_json::Value>> = Vec::new();

    while let Some(Ok(line)) = lines.next() {
        if line.is_empty() {
            continue;
        }
        // 注释行：#group,#datatype,...
        if line.starts_with('#') {
            continue;
        }
        let fields: Vec<&str> = line.split(',').collect();
        if columns.is_empty() {
            columns = fields.iter().map(|s| s.to_string()).collect();
        } else {
            let row: Vec<serde_json::Value> = fields
                .iter()
                .map(|s| {
                    if s.is_empty() {
                        serde_json::Value::Null
                    } else if let Ok(n) = s.parse::<i64>() {
                        serde_json::json!(n)
                    } else if let Ok(f) = s.parse::<f64>() {
                        serde_json::json!(f)
                    } else {
                        serde_json::json!(s)
                    }
                })
                .collect();
            values.push(row);
        }
    }

    if !columns.is_empty() {
        series.push(InfluxSeries {
            name: Some("flux_result".to_string()),
            columns,
            values,
            tags: None,
        });
    }
    Ok(series)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parse_influx_response() {
        let json = r#"{
            "results": [{
                "statement_id": 0,
                "series": [{
                    "name": "cpu",
                    "columns": ["time", "value"],
                    "values": [["2024-01-01T00:00:00Z", 0.42]]
                }]
            }]
        }"#;
        let parsed: InfluxResponse = serde_json::from_str(json).unwrap();
        assert_eq!(parsed.results.len(), 1);
        let s = &parsed.results[0].series.as_ref().unwrap()[0];
        assert_eq!(s.columns, vec!["time", "value"]);
        assert_eq!(s.values.len(), 1);
    }

    #[test]
    fn series_to_table_single() {
        let series = vec![InfluxSeries {
            name: Some("cpu".into()),
            columns: vec!["time".into(), "value".into()],
            values: vec![vec![json!("t1"), json!(1.0)]],
            tags: None,
        }];
        let (cols, rows) = series_to_table(&series);
        assert_eq!(cols, vec!["time", "value"]);
        assert_eq!(rows.len(), 1);
    }

    #[test]
    fn series_to_table_multi_merges_columns() {
        let series = vec![
            InfluxSeries {
                name: Some("cpu".into()),
                columns: vec!["time".into(), "value".into()],
                values: vec![vec![json!("t1"), json!(1.0)]],
                tags: None,
            },
            InfluxSeries {
                name: Some("mem".into()),
                columns: vec!["time".into(), "percent".into()],
                values: vec![vec![json!("t2"), json!(2.0)]],
                tags: None,
            },
        ];
        let (cols, rows) = series_to_table(&series);
        assert_eq!(cols, vec!["series_name", "time", "value", "percent"]);
        assert_eq!(rows.len(), 2);
        // 第一行：cpu / t1 / 1.0 / null
        assert_eq!(rows[0][0], json!("cpu"));
        assert_eq!(rows[0][3], serde_json::Value::Null);
        // 第二行：mem / t2 / null / 2.0
        assert_eq!(rows[1][0], json!("mem"));
        assert_eq!(rows[1][2], serde_json::Value::Null);
    }

    #[test]
    fn parse_flux_csv_basic() {
        let csv = "#group,false,false,true\n#datatype,string,long,dateTime\nresult,_value,_time\n,42,2024-01-01T00:00:00Z\n";
        let series = parse_flux_csv(csv).unwrap();
        assert_eq!(series.len(), 1);
        assert_eq!(series[0].columns, vec!["result", "_value", "_time"]);
        assert_eq!(series[0].values.len(), 1);
        assert_eq!(series[0].values[0][1], json!(42));
    }
}
