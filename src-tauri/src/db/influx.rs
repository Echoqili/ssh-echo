//! InfluxDB 1.x/2.x 客户端 - 基于 HTTP API（reqwest）
//!
//! 设计要点：
//! - 不引入 influxdb crate，复用项目已有 reqwest，减小体积
//! - 1.x：`GET /query` + InfluxQL，返回 JSON（series 格式）
//! - 2.x：`POST /api/v2/query` + Flux，返回 CSV；元数据通过 bucket/measurement API 获取
//! - 元数据：1.x 走 `SHOW` 语句，2.x 走 `/api/v2/buckets` 与 `/api/v2/measurements`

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
    /// 2.x：InfluxDB 2.x 默认不启用 InfluxQL，请使用 Flux（参见 run_flux）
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

    /// 执行 Flux 查询（InfluxDB 2.x），返回解析后的 series
    ///
    /// `POST /api/v2/query?org=...`，body 为 Flux 脚本，返回 CSV
    pub async fn run_flux(&self, flux: &str) -> Result<Vec<InfluxSeries>> {
        let csv = self.run_flux_csv(flux).await?;
        parse_flux_csv(&csv)
    }

    /// 执行 Flux 查询并返回原始 CSV 文本（供元数据类接口二次解析）
    pub async fn run_flux_csv(&self, flux: &str) -> Result<String> {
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
        Ok(csv)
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

    /// 是否 2.x 协议：设置了 token 即视为 InfluxDB 2.x
    pub fn is_v2(&self) -> bool {
        self.config.token.is_some()
    }

    /// 列出 2.x 的 bucket（存储桶）
    ///
    /// `GET /api/v2/buckets`，需 `Authorization: Token <token>`
    pub async fn list_buckets(&self) -> Result<Vec<String>> {
        let token = self
            .config
            .token
            .as_deref()
            .ok_or_else(|| Error::Database("list_buckets requires an InfluxDB 2.x token".into()))?;
        let mut req = self
            .http
            .get(format!("{}/api/v2/buckets", self.config.base_url.trim_end_matches('/')));
        req = req.header("Authorization", format!("Token {}", token));
        if let Some(org) = &self.config.org {
            req = req.query(&[("org", org)]);
        }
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
                "InfluxDB list buckets failed ({}): {}",
                status, body
            )));
        }
        parse_buckets_response(&body)
    }

    /// 列出 2.x bucket 下的 measurement
    ///
    /// `GET /api/v2/measurements?bucket=<bucket>`
    pub async fn list_measurements(&self, bucket: &str) -> Result<Vec<String>> {
        let token = self
            .config
            .token
            .as_deref()
            .ok_or_else(|| Error::Database("list_measurements requires an InfluxDB 2.x token".into()))?;
        let mut req = self
            .http
            .get(format!("{}/api/v2/measurements", self.config.base_url.trim_end_matches('/')));
        req = req.header("Authorization", format!("Token {}", token));
        req = req.query(&[("bucket", bucket)]);
        if let Some(org) = &self.config.org {
            req = req.query(&[("org", org)]);
        }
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
                "InfluxDB list measurements failed ({}): {}",
                status, body
            )));
        }
        parse_measurements_response(&body)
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
/// RFC4180 风格 CSV 单行切分，正确处理引号包裹字段与 `""` 转义。
/// 例如 `"a,b",c` → `["a,b", "c"]`，避免字段内逗号导致解析错位。
fn split_csv_line(line: &str) -> Vec<String> {
    let mut fields = Vec::new();
    let mut cur = String::new();
    let mut in_quotes = false;
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '"' => {
                if in_quotes {
                    if chars.peek() == Some(&'"') {
                        chars.next();
                        cur.push('"');
                    } else {
                        in_quotes = false;
                    }
                } else {
                    in_quotes = true;
                }
            }
            ',' if !in_quotes => {
                fields.push(std::mem::take(&mut cur));
            }
            _ => cur.push(c),
        }
    }
    fields.push(cur);
    fields
}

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
        let fields: Vec<String> = split_csv_line(&line);
        if columns.is_empty() {
            columns = fields;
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

/// 解析 2.x buckets 列表接口响应 `GET /api/v2/buckets`
///
/// 返回各 bucket 的 `name`
pub fn parse_buckets_response(body: &str) -> Result<Vec<String>> {
    #[derive(Deserialize)]
    struct Bucket {
        name: String,
    }
    #[derive(Deserialize)]
    struct BucketsResponse {
        #[serde(default)]
        buckets: Vec<Bucket>,
    }
    let parsed: BucketsResponse = serde_json::from_str(body).map_err(|e| {
        Error::Database(format!("InfluxDB buckets parse failed: {} body={}", e, body))
    })?;
    Ok(parsed.buckets.into_iter().map(|b| b.name).collect())
}

/// 解析 2.x measurements 接口响应 `GET /api/v2/measurements`
///
/// 返回 measurement 名数组
pub fn parse_measurements_response(body: &str) -> Result<Vec<String>> {
    #[derive(Deserialize)]
    struct MeasurementsResponse {
        #[serde(default)]
        values: Vec<String>,
    }
    let parsed: MeasurementsResponse = serde_json::from_str(body).map_err(|e| {
        Error::Database(format!(
            "InfluxDB measurements parse failed: {} body={}",
            e, body
        ))
    })?;
    Ok(parsed.values)
}

/// 解析 `schema.fieldKeys` / `schema.tagKeys` 的 Flux CSV 输出
///
/// 兼容 Flux 注释行（#group/#datatype/#default）与包裹的 `,result,table` 表头行：
/// 定位 `fieldKey` / `tagKey` 表头行后，其后的数据行即为结果。
///
/// 返回 `(字段名, 字段类型)` 列表与标签名列表。
pub fn parse_schema_keys_csv(csv: &str) -> Result<(Vec<(String, String)>, Vec<String>)> {
    use std::io::BufRead;
    let cursor = std::io::Cursor::new(csv.as_bytes());
    let mut fields: Vec<(String, String)> = Vec::new();
    let mut tags: Vec<String> = Vec::new();
    let mut mode: Option<&str> = None;
    for line in cursor.lines().map_while(|l| l.ok()) {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let cols: Vec<String> = split_csv_line(&line);
        let first = cols.first().map(|s| s.as_str()).unwrap_or("");
        if first == "fieldKey" {
            mode = Some("field");
            continue;
        }
        if first == "tagKey" {
            mode = Some("tag");
            continue;
        }
        if let Some(kind) = mode {
            if kind == "field" {
                let name = cols.first().map(|s| s.as_str()).unwrap_or("").to_string();
                let ty = cols.get(1).map(|s| s.as_str()).unwrap_or("string").to_string();
                if !name.is_empty() {
                    fields.push((name, ty));
                }
            } else if kind == "tag" {
                let name = cols.first().map(|s| s.as_str()).unwrap_or("").to_string();
                if !name.is_empty() {
                    tags.push(name);
                }
            }
        }
    }
    Ok((fields, tags))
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

    #[test]
    fn parse_buckets_response_basic() {
        let body = r#"{
            "links": {"self": "http://localhost:8086/api/v2/buckets"},
            "buckets": [
                {"id": "01", "name": "metrics", "orgID": "org1"},
                {"id": "02", "name": "_monitoring", "orgID": "org1"}
            ],
            "next": null
        }"#;
        let names = parse_buckets_response(body).unwrap();
        assert_eq!(names, vec!["metrics", "_monitoring"]);
    }

    #[test]
    fn parse_buckets_response_empty() {
        let names = parse_buckets_response(r#"{"buckets": []}"#).unwrap();
        assert!(names.is_empty());
    }

    #[test]
    fn parse_measurements_response_basic() {
        let body = r#"{"values": ["cpu", "mem", "disk"]}"#;
        let names = parse_measurements_response(body).unwrap();
        assert_eq!(names, vec!["cpu", "mem", "disk"]);
    }

    #[test]
    fn parse_measurements_response_empty() {
        let names = parse_measurements_response(r#"{"values": []}"#).unwrap();
        assert!(names.is_empty());
    }

    #[test]
    fn parse_schema_keys_csv_field_and_tag() {
        let csv = "\
#group,false,false
#datatype,string,string
#default,_result,
,result,table
fieldKey,fieldType
cpu,float
mem,integer
tagKey
host
region
";
        let (fields, tags) = parse_schema_keys_csv(csv).unwrap();
        assert_eq!(fields, vec![("cpu".into(), "float".into()), ("mem".into(), "integer".into())]);
        assert_eq!(tags, vec!["host", "region"]);
    }

    #[test]
    fn parse_schema_keys_csv_only_fields() {
        let csv = "\
#group,false,false
#datatype,string,string
#default,_result,
,result,table
fieldKey,fieldType
usage,float
";
        let (fields, tags) = parse_schema_keys_csv(csv).unwrap();
        assert_eq!(fields, vec![("usage".into(), "float".into())]);
        assert!(tags.is_empty());
    }
}
