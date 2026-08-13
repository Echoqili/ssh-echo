//! 连接导入器：从其他 SSH/数据库客户端导入连接
//!
//! 支持的格式：
//! - OpenSSH `~/.ssh/config`（已实现于 config_parser）
//! - DBeaver `.dbeaver/data-sources.json`
//! - DataGrip `.idea/dataSources.xml`
//! - MobaXterm `MobaXterm.ini`（部分支持）
//! - WinSCP `WinSCP.ini`
//!
//! 设计参考：BaseMaster 的连接导入功能

use std::path::Path;
use serde::{Deserialize, Serialize};
use crate::ssh::HostConfig;
use crate::{Error, Result};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub source: ImportSource,
    pub hosts: Vec<HostConfig>,
    pub errors: Vec<String>,
    pub total_found: usize,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum ImportSource {
    SshConfig,
    DBeaver,
    DataGrip,
    MobaXterm,
    WinScp,
}

/// 自动检测并导入（按优先级）
pub fn auto_import() -> Vec<ImportResult> {
    let mut results = Vec::new();
    if let Some(r) = try_import_ssh_config() {
        results.push(r);
    }
    if let Some(r) = try_import_dbeaver() {
        results.push(r);
    }
    if let Some(r) = try_import_datagrip() {
        results.push(r);
    }
    if let Some(r) = try_import_mobaxterm() {
        results.push(r);
    }
    if let Some(r) = try_import_winscp() {
        results.push(r);
    }
    results
}

// ============ SSH Config ============

pub fn try_import_ssh_config() -> Option<ImportResult> {
    let home = dirs::home_dir()?;
    let path = home.join(".ssh").join("config");
    if !path.exists() {
        return None;
    }
    let config = crate::ssh::SshConfig::from_file(&path).ok()?;
    let total = config.hosts.len();
    Some(ImportResult {
        source: ImportSource::SshConfig,
        total_found: total,
        hosts: config.hosts,
        errors: vec![],
    })
}

// ============ DBeaver ============
//
// DBeaver 6+ 使用 JSON 格式
// 位置: ~/.dbeaver/General/.dbeaver/data-sources.json
// 旧版: ~/.dbeaver/General/.dbeaver/data-sources.xml

#[derive(Debug, Deserialize)]
struct DBeaverDataSources {
    #[serde(default)]
    sources: std::collections::HashMap<String, DBeaverSource>,
}

#[derive(Debug, Deserialize)]
struct DBeaverSource {
    #[serde(default)]
    host: String,
    #[serde(default)]
    port: Option<String>,
    #[serde(default)]
    user: String,
    #[serde(default)]
    password: Option<String>,
    #[serde(default)]
    configuration: DBeaverConfig,
}

#[derive(Debug, Default, Deserialize)]
struct DBeaverConfig {
    #[serde(default)]
    ssh_tunnel: Option<DBeaverSshTunnel>,
    #[serde(default, rename = "type")]
    _db_type: Option<String>,
}

#[derive(Debug, Deserialize)]
struct DBeaverSshTunnel {
    host: String,
    port: Option<String>,
    user: String,
    #[serde(default)]
    identity_file: Option<String>,
    #[serde(default)]
    password: Option<String>,
}

pub fn try_import_dbeaver() -> Option<ImportResult> {
    let home = dirs::home_dir()?;
    let path = home.join(".dbeaver").join("General").join(".dbeaver").join("data-sources.json");
    if !path.exists() {
        // 尝试旧版路径
        return try_import_dbeaver_xml(&home);
    }
    parse_dbeaver_json(&path).ok()
}

fn parse_dbeaver_json(path: &Path) -> Result<ImportResult> {
    let content = std::fs::read_to_string(path)
        .map_err(|e| Error::Config(format!("Read DBeaver: {}", e)))?;
    let data: DBeaverDataSources = serde_json::from_str(&content)
        .map_err(|e| Error::Config(format!("Parse DBeaver: {}", e)))?;
    let mut hosts = Vec::new();
    let mut errors = Vec::new();

    for (name, src) in data.sources {
        // 优先使用 SSH tunnel 配置
        if let Some(tunnel) = src.configuration.ssh_tunnel {
            hosts.push(HostConfig {
                name: format!("{} (via DBeaver)", name),
                host: tunnel.host,
                port: tunnel.port.as_deref().and_then(|p| p.parse().ok()).unwrap_or(22),
                user: tunnel.user,
                auth_method: if tunnel.identity_file.is_some() {
                    "publickey".to_string()
                } else {
                    "password".to_string()
                },
                password: tunnel.password,
                identity_file: tunnel.identity_file,
                identity_passphrase: None,
                timeout: 30,
                proxy_jump: None,
                group: Some("DBeaver".to_string()),
                tags: vec!["imported".to_string(), "dbeaver".to_string()],
            });
        } else if !src.host.is_empty() {
            // 仅作为数据库连接（标记为可跳过的 SSH 主机）
            hosts.push(HostConfig {
                name: format!("{} (DBeaver DB)", name),
                host: src.host,
                port: src.port.as_deref().and_then(|p| p.parse().ok()).unwrap_or(22),
                user: src.user,
                auth_method: "password".to_string(),
                password: src.password,
                identity_file: None,
                identity_passphrase: None,
                timeout: 30,
                proxy_jump: None,
                group: Some("DBeaver-DB".to_string()),
                tags: vec!["imported".to_string(), "dbeaver".to_string()],
            });
        } else {
            errors.push(format!("Skipped {}: no SSH tunnel and no host", name));
        }
    }

    Ok(ImportResult {
        source: ImportSource::DBeaver,
        total_found: hosts.len() + errors.len(),
        hosts,
        errors,
    })
}

fn try_import_dbeaver_xml(home: &Path) -> Option<ImportResult> {
    // DBeaver 旧版 XML 解析（简化版）
    // 实际 XML 结构很复杂，完整解析需要 quick-xml
    // 这里只做轻量级字符串提取作为占位
    let path = home.join(".dbeaver").join("data-sources.xml");
    if !path.exists() {
        return None;
    }
    let _ = path; // 留作未来扩展
    Some(ImportResult {
        source: ImportSource::DBeaver,
        total_found: 0,
        hosts: vec![],
        errors: vec!["DBeaver XML format requires manual export to JSON".into()],
    })
}

// ============ DataGrip ============
//
// .idea/dataSources.xml / dataSources.local.xml

pub fn try_import_datagrip() -> Option<ImportResult> {
    let home = dirs::home_dir()?;
    // 搜索常见位置
    let candidates = [
        home.join(".IdeaIC").join("config").join("jdbc-drivers"),
        home.join(".IntelliJIdea").join("config").join("jdbc-drivers"),
        home.join(".DataGrip").join("config").join("jdbc-drivers"),
        home.join("AppData").join("Roaming").join("JetBrains").join("DataGrip"),
    ];

    for base in &candidates {
        if let Some(r) = scan_datagrip_dir(base) {
            return Some(r);
        }
    }
    None
}

fn scan_datagrip_dir(dir: &Path) -> Option<ImportResult> {
    use walkdir::WalkDir;
    if !dir.exists() {
        return None;
    }

    let mut hosts = Vec::new();
    let mut errors = Vec::new();

    for entry in WalkDir::new(dir)
        .max_depth(6)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        let name = entry.file_name().to_string_lossy();
        if name == "dataSources.xml" || name == "dataSources.local.xml" {
            if let Err(e) = parse_datagrip_xml(entry.path(), &mut hosts, &mut errors) {
                errors.push(format!("{}: {}", entry.path().display(), e));
            }
        }
    }

    if hosts.is_empty() && errors.is_empty() {
        return None;
    }
    Some(ImportResult {
        source: ImportSource::DataGrip,
        total_found: hosts.len() + errors.len(),
        hosts,
        errors,
    })
}

fn parse_datagrip_xml(
    path: &Path,
    hosts: &mut Vec<HostConfig>,
    errors: &mut Vec<String>,
) -> Result<()> {
    use std::io::BufRead;
    let file = std::fs::File::open(path)
        .map_err(|e| Error::Config(format!("Open {}: {}", path.display(), e)))?;
    let reader = std::io::BufReader::new(file);

    // 轻量级 XML 解析（基于行搜索）
    // DataGrip 格式:
    //   <data-source id="...">
    //     <database-info ...>
    //     <ssh-tunnel-settings host="..." port="22" user="..."/>
    //   </data-source>
    let mut current: Option<PartialDataGrip> = None;
    for line in reader.lines().map_while(|r| r.ok()) {
        let line = line.trim();
        if line.starts_with("<data-source ") || line.starts_with("<data-source>") {
            current = Some(PartialDataGrip::default());
        } else if let Some(ref mut cur) = current {
            // 提取属性
            if let Some(start) = line.find("host=\"") {
                if let Some(end) = line[start + 6..].find('"') {
                    cur.host = line[start + 6..start + 6 + end].to_string();
                }
            }
            if let Some(start) = line.find("port=\"") {
                if let Some(end) = line[start + 6..].find('"') {
                    cur.port = line[start + 6..start + 6 + end].parse().unwrap_or(22);
                }
            }
            if let Some(start) = line.find("user=\"") {
                if let Some(end) = line[start + 6..].find('"') {
                    cur.user = line[start + 6..start + 6 + end].to_string();
                }
            }
            if line.contains("</data-source>") {
                if !cur.host.is_empty() {
                    hosts.push(HostConfig {
                        name: format!(
                            "{}@{} (DataGrip)",
                            cur.user,
                            cur.host
                        ),
                        host: std::mem::take(&mut cur.host),
                        port: cur.port,
                        user: std::mem::take(&mut cur.user),
                        // DataGrip XML 不导出私钥路径，默认走密码认证；用户可在连接设置里改公钥。
                        auth_method: "password".to_string(),
                        password: None,
                        identity_file: None,
                        identity_passphrase: None,
                        timeout: 30,
                        proxy_jump: None,
                        group: Some("DataGrip".to_string()),
                        tags: vec!["imported".to_string(), "datagrip".to_string()],
                    });
                } else {
                    errors.push("Data source with no host".to_string());
                }
                current = None;
            }
        }
    }
    Ok(())
}

#[derive(Default)]
struct PartialDataGrip {
    host: String,
    port: u16,
    user: String,
}

// ============ MobaXterm ============
//
// MobaXterm 将其 SSH/SCP 会话存储于 MobaXterm.ini
// 位置(安装版): ~/Documents/MobaXterm/MobaXterm.ini
// 位置(便携版): <MobaXterm 安装目录>/MobaXterm.ini（此处探测 ~/MobaXterm.ini）
// 会话格式（节 [MobaSSH] / [Bookmarks]）:
//   1=ssh:user@host:22
//   2=ssh(user@host:2222)
//   3=scp:user@host:22,#109#0,0,1,-1,-1   （逗号后为 MobaXterm 内部结构，忽略）
// 说明：MobaXterm 的密码以专用编码存储于此文件的加密段，
//       此处不解码，统一留空由用户重输（符合最小权限与跨平台安全边界）。

pub fn try_import_mobaxterm() -> Option<ImportResult> {
    let home = dirs::home_dir()?;
    let candidates = [
        dirs::document_dir().map(|d| d.join("MobaXterm").join("MobaXterm.ini")),
        Some(home.join("MobaXterm.ini")),
        Some(home.join("Documents").join("MobaXterm").join("MobaXterm.ini")),
    ];
    for path in candidates.into_iter().flatten() {
        if path.exists() {
            if let Ok(r) = parse_mobaxterm_ini(&path) {
                if r.total_found > 0 {
                    return Some(r);
                }
            }
        }
    }
    None
}

fn parse_mobaxterm_ini(path: &Path) -> Result<ImportResult> {
    let content = std::fs::read_to_string(path)
        .map_err(|e| Error::Config(format!("Read MobaXterm: {}", e)))?;
    let mut hosts = Vec::new();
    let errors = Vec::new();
    // 仅扫描 [MobaSSH] / [Bookmarks] 两个会话节（其余如 [MobaXterm] 含加密密码，跳过）
    let mut in_session_section = false;

    for raw in content.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            let section = &line[1..line.len() - 1];
            in_session_section =
                section.eq_ignore_ascii_case("MobaSSH") || section.eq_ignore_ascii_case("Bookmarks");
            continue;
        }
        if !in_session_section {
            continue;
        }
        if let Some(eq) = line.find('=') {
            let value = &line[eq + 1..];
            if let Some(cfg) = extract_moba_session(value) {
                hosts.push(cfg);
            }
        }
    }

    Ok(ImportResult {
        source: ImportSource::MobaXterm,
        total_found: hosts.len() + errors.len(),
        hosts,
        errors,
    })
}

/// 从 `ssh:`/`scp:` 形式的值中解析出 user@host:port
fn extract_moba_session(value: &str) -> Option<HostConfig> {
    let v = value.trim();
    if v.is_empty() {
        return None;
    }
    let lower = v.to_ascii_lowercase();
    let markers = ["ssh(", "scp(", "ssh:", "scp:"];
    let mut found: Option<(usize, &str)> = None;
    for m in markers {
        if let Some(i) = lower.find(m) {
            if found.map_or(true, |(fi, _)| i < fi) {
                found = Some((i, m));
            }
        }
    }
    let (idx, m) = found?;
    let rest = &v[idx + m.len()..];
    // 括号形式取 (...) 内；冒号形式截到逗号/空白
    let inner = if m.ends_with('(') {
        rest.split(')').next().unwrap_or(rest)
    } else {
        rest.split([',', ' ', '\t']).next().unwrap_or(rest)
    }
    .trim();
    if inner.is_empty() {
        return None;
    }
    let (user, hostport) = inner.split_once('@')?;
    let user = user.trim();
    if user.is_empty() {
        return None;
    }
    let (host, port) = match hostport.trim().split_once(':') {
        Some((h, p)) => (h.trim().to_string(), p.trim().parse::<u16>().unwrap_or(22)),
        None => (hostport.trim().to_string(), 22),
    };
    if host.is_empty() {
        return None;
    }
    Some(HostConfig {
        name: format!("{}@{}", user, host),
        host,
        port,
        user: user.to_string(),
        auth_method: "password".to_string(),
        password: None,
        identity_file: None,
        identity_passphrase: None,
        timeout: 30,
        proxy_jump: None,
        group: Some("MobaXterm".to_string()),
        tags: vec!["imported".to_string(), "mobaxterm".to_string()],
    })
}

// ============ WinSCP ============
//
// WinSCP 会话存于 WinSCP.ini（ini 格式）
// 位置: %APPDATA%/WinSCP.ini 或 ~/AppData/Roaming/WinSCP.ini
// 每个会话一个节 [Sessions\名称]，关键键:
//   HostName=example.com
//   UserName=admin
//   PortNumber=22
//   FSProtocol=0   （0=SFTP, 1=SCP, 2=SFTP(旧), 3=FTP, 4/5=WebDAV, 6/7=S3）
// 仅导入 SSH 类(SFTP/SCP)会话，跳过 FTP/WebDAV/S3。

pub fn try_import_winscp() -> Option<ImportResult> {
    let candidates = [
        dirs::config_dir().map(|d| d.join("WinSCP.ini")),
        dirs::home_dir()
            .map(|h| h.join("AppData").join("Roaming").join("WinSCP.ini")),
    ];
    for path in candidates.into_iter().flatten() {
        if path.exists() {
            if let Ok(r) = parse_winscp_ini(&path) {
                if r.total_found > 0 {
                    return Some(r);
                }
            }
        }
    }
    None
}

#[derive(Default)]
struct PendingWinScp {
    host: Option<String>,
    user: Option<String>,
    port: Option<u16>,
    fsproto: Option<i64>,
}

fn parse_winscp_ini(path: &Path) -> Result<ImportResult> {
    let content = std::fs::read_to_string(path)
        .map_err(|e| Error::Config(format!("Read WinSCP: {}", e)))?;
    let mut hosts = Vec::new();
    let errors = Vec::new();
    let mut section: Option<String> = None;
    let mut pending = PendingWinScp::default();

    for raw in content.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            if let Some(h) = flush_winscp(&section, &pending) {
                hosts.push(h);
            }
            pending = PendingWinScp::default();
            section = Some(line[1..line.len() - 1].to_string());
            continue;
        }
        if let Some(eq) = line.find('=') {
            let key = line[..eq].trim();
            let val = line[eq + 1..].trim();
            if section.as_deref().map(|s| s.starts_with("Sessions\\")).unwrap_or(false) {
                match key.to_ascii_lowercase().as_str() {
                    "hostname" => pending.host = Some(val.to_string()),
                    "username" => pending.user = Some(val.to_string()),
                    "portnumber" => pending.port = val.parse::<u16>().ok(),
                    "fsprotocol" => pending.fsproto = val.parse::<i64>().ok(),
                    _ => {}
                }
            }
        }
    }
    if let Some(h) = flush_winscp(&section, &pending) {
        hosts.push(h);
    }

    Ok(ImportResult {
        source: ImportSource::WinScp,
        total_found: hosts.len() + errors.len(),
        hosts,
        errors,
    })
}

/// 仅在处于 [Sessions\名称] 且为 SSH 类会话时产出一条 HostConfig
fn flush_winscp(section: &Option<String>, pending: &PendingWinScp) -> Option<HostConfig> {
    let sec = section.as_ref()?;
    if !sec.starts_with("Sessions\\") {
        return None;
    }
    let host = pending.host.as_ref()?;
    let is_ssh = match pending.fsproto {
        Some(p) => matches!(p, 0 | 1 | 2),
        None => true,
    };
    if !is_ssh {
        return None;
    }
    let name = sec.trim_start_matches("Sessions\\").to_string();
    let port = pending.port.unwrap_or(22);
    Some(HostConfig {
        name: format!("{} ({})", name, host),
        host: host.clone(),
        port,
        user: pending.user.clone().unwrap_or_default(),
        auth_method: "password".to_string(),
        password: None,
        identity_file: None,
        identity_passphrase: None,
        timeout: 30,
        proxy_jump: None,
        group: Some("WinSCP".to_string()),
        tags: vec!["imported".to_string(), "winscp".to_string()],
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_dbeaver() {
        let json = r#"{
            "sources": {
                "test-pg": {
                    "host": "db.example.com",
                    "port": "5432",
                    "user": "app",
                    "configuration": {
                        "ssh_tunnel": {
                            "host": "jump.example.com",
                            "port": "22",
                            "user": "ubuntu"
                        }
                    }
                }
            }
        }"#;
        let data: DBeaverDataSources = serde_json::from_str(json).unwrap();
        assert_eq!(data.sources.len(), 1);
        let src = data.sources.get("test-pg").unwrap();
        let tunnel = src.configuration.ssh_tunnel.as_ref().unwrap();
        assert_eq!(tunnel.host, "jump.example.com");
    }

    #[test]
    fn test_parse_mobaxterm() {
        let p = std::env::temp_dir().join("ssh_echo_mobax_test.ini");
        let ini = "\
[MobaSSH]
1=ssh:root@192.168.1.10:22
2=ssh(admin@example.com:2222)
3=scp:user@host:22,#109#0,0,1,-1,-1
4=not-a-session
[Bookmarks]
5=ssh:ghost@10.0.0.1:2200
[MobaXterm]
Passwords1=encrypted-blob-should-be-ignored
";
        std::fs::write(&p, ini).unwrap();
        let r = parse_mobaxterm_ini(&p).unwrap();
        std::fs::remove_file(&p).ok();
        assert_eq!(r.source, ImportSource::MobaXterm);
        // 1,2,3,5 命中；4 无 ssh 标记、MobaXterm 节被跳过 → 共 4 条
        assert_eq!(r.hosts.len(), 4);
        let root = r.hosts.iter().find(|h| h.user == "root").unwrap();
        assert_eq!(root.host, "192.168.1.10");
        assert_eq!(root.port, 22);
        let admin = r.hosts.iter().find(|h| h.user == "admin").unwrap();
        assert_eq!(admin.host, "example.com");
        assert_eq!(admin.port, 2222);
        let scp = r.hosts.iter().find(|h| h.user == "user").unwrap();
        assert_eq!(scp.port, 22);
        let ghost = r.hosts.iter().find(|h| h.user == "ghost").unwrap();
        assert_eq!(ghost.host, "10.0.0.1");
        assert_eq!(ghost.port, 2200);
        assert!(r.hosts.iter().all(|h| h.group.as_deref() == Some("MobaXterm")));
        assert!(r.hosts.iter().all(|h| h.password.is_none()));
    }

    #[test]
    fn test_parse_winscp() {
        let p = std::env::temp_dir().join("ssh_echo_winscp_test.ini");
        let ini = "\
[Configuration]
Version=5
[Sessions\\prod-db]
HostName=db.example.com
UserName=ops
PortNumber=2222
FSProtocol=0
[Sessions\\legacy-ftp]
HostName=ftp.example.com
FSProtocol=3
[Sessions]
HostName=should-be-ignored
[Sessions\\jump]
HostName=jump.host
UserName=ec2-user
Protocol=2
";
        std::fs::write(&p, ini).unwrap();
        let r = parse_winscp_ini(&p).unwrap();
        std::fs::remove_file(&p).ok();
        assert_eq!(r.source, ImportSource::WinScp);
        // 仅 prod-db(SFTP,0) 与 jump(无 FSProtocol→默认 SSH) 命中；
        // legacy-ftp(3) 跳过，[Sessions] 基节跳过 → 共 2 条
        assert_eq!(r.hosts.len(), 2);
        let prod = r.hosts.iter().find(|h| h.host == "db.example.com").unwrap();
        assert_eq!(prod.port, 2222);
        assert_eq!(prod.user, "ops");
        assert!(r.hosts.iter().all(|h| h.group.as_deref() == Some("WinSCP")));
        assert!(r
            .hosts
            .iter()
            .all(|h| h.tags.contains(&"winscp".to_string())));
    }
}
