//! 服务器监控（CPU / 内存 / 磁盘 / 网络）
//!
//! 设计参考：ESSH 的 htop 仪表盘、OmnySSH 的实时面板
//!
//! 采集策略：
//! - 优先从 /proc 读取（Linux 上无依赖）
//! - 兼容 macOS（vm_stat / sysctl）

use serde::{Deserialize, Serialize};
use std::time::Duration;
use tauri::{AppHandle, State};
use crate::{Error, Result};
use crate::ssh::SshState;

pub fn register_commands(_app: &AppHandle) -> Result<()> {
    log::info!("📊 Monitor module commands registered");
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemMetrics {
    pub timestamp: i64,
    pub cpu_percent: f32,
    pub memory_used: u64,
    pub memory_total: u64,
    pub disk_used: u64,
    pub disk_total: u64,
    pub network_rx: u64,
    pub network_tx: u64,
    pub load_avg: [f32; 3],
    pub uptime: u64,
    pub hostname: Option<String>,
}

/// 一次采集（CPU/MEM/DISK/NET），失败返回具体错误
#[tauri::command]
pub async fn monitor_collect_metrics(
    state: State<'_, SshState>,
    session_id: String,
) -> Result<SystemMetrics> {
    let session = state
        .sessions
        .get(&session_id)
        .await
        .ok_or_else(|| Error::SessionNotFound(session_id.clone()))?;

    let monitor = RemoteMonitor::new(session_id.clone());
    let script = monitor.collect_script();

    let result = session.execute(script).await
        .map_err(|e| Error::Monitor(format!("Execute monitor script: {}", e)))?;

    if result.exit_code != 0 {
        let err = if !result.stderr.is_empty() {
            result.stderr.trim().to_string()
        } else if !result.stdout.is_empty() {
            result.stdout.trim().to_string()
        } else {
            format!("monitor script exit code {}", result.exit_code)
        };
        return Err(Error::Monitor(err));
    }

    let stdout = result.stdout.trim();
    // python3 可能会打印一些杂项；只取最后一行 JSON
    let json_line = stdout.lines().last().unwrap_or("").trim();
    if json_line.is_empty() {
        return Err(Error::Monitor("monitor script produced no JSON output".into()));
    }

    // 兼容 parse 结果，并拿到 hostname
    #[derive(Deserialize)]
    struct Raw {
        cpu: f32,
        mem_total: u64,
        mem_used: u64,
        disk_total: u64,
        disk_used: u64,
        net_rx: u64,
        net_tx: u64,
        load: Vec<f32>,
        uptime: u64,
        host: Option<String>,
    }
    let raw: Raw = serde_json::from_str(json_line)
        .map_err(|e| Error::Monitor(format!("Parse metrics JSON: {}", e)))?;

    Ok(SystemMetrics {
        timestamp: chrono::Utc::now().timestamp(),
        cpu_percent: raw.cpu,
        memory_used: raw.mem_used,
        memory_total: raw.mem_total,
        disk_used: raw.disk_used,
        disk_total: raw.disk_total,
        network_rx: raw.net_rx,
        network_tx: raw.net_tx,
        load_avg: [
            *raw.load.first().unwrap_or(&0.0),
            *raw.load.get(1).unwrap_or(&0.0),
            *raw.load.get(2).unwrap_or(&0.0),
        ],
        uptime: raw.uptime,
        hostname: raw.host,
    })
}

/// 远程主机监控采集器
///
/// 通过 SSH 通道执行命令采集 /proc 数据
pub struct RemoteMonitor {
    _host: String,
}

impl RemoteMonitor {
    pub fn new(host: String) -> Self {
        Self { _host: host }
    }

    /// 采集一次系统指标
    ///
    /// 使用 Python 跨平台采集，避免 bash 32 位整数溢出问题
    /// （64 位 Linux 也常因 busybox bash/dash 限制出现此问题）
    pub fn collect_script(&self) -> &'static str {
        r#"python3 -c "
import json, os, time, socket

# CPU（基于 /proc/stat）
def cpu_pct():
    try:
        with open('/proc/stat') as f:
            line = f.readline()
        parts = list(map(int, line.split()[1:]))
        idle = parts[3] + (parts[4] if len(parts) > 4 else 0)
        total = sum(parts)
        return int((total - idle) * 100 / total) if total > 0 else 0
    except Exception:
        return 0

# 内存
def mem():
    info = {}
    with open('/proc/meminfo') as f:
        for line in f:
            k, v = line.split(':', 1)
            info[k] = int(v.strip().split()[0]) * 1024
    total = info.get('MemTotal', 0)
    avail = info.get('MemAvailable', total)
    return total, total - avail

# 磁盘（所有真实文件系统）
def disk():
    total, used = 0, 0
    with open('/proc/mounts') as f:
        for line in f:
            parts = line.split()
            fs, mount, fstype = parts[0], parts[1], parts[2]
            if fstype in ('tmpfs', 'devtmpfs', 'sysfs', 'proc', 'overlay'):
                continue
            try:
                st = os.statvfs(mount)
                t = st.f_blocks * st.f_frsize
                u = (st.f_blocks - st.f_bfree) * st.f_frsize
                total += t
                used += u
            except Exception:
                pass
    return total, used

# 网络
def net():
    rx, tx = 0, 0
    with open('/proc/net/dev') as f:
        for line in f.readlines()[2:]:
            if ':' not in line:
                continue
            iface, data = line.split(':', 1)
            if iface.strip() == 'lo':
                continue
            d = data.split()
            rx += int(d[0])
            tx += int(d[8])
    return rx, tx

# 负载（/proc/loadavg 实际有 5 个字段）
with open('/proc/loadavg') as f:
    lp = f.read().split()
    l1, l5, l15 = lp[0], lp[1], lp[2]

uptime = int(float(open('/proc/uptime').read().split()[0]))

cpu = cpu_pct()
mt, mu = mem()
dt, du = disk()
rx, tx = net()

print(json.dumps({
    'cpu': cpu,
    'mem_total': mt,
    'mem_used': mu,
    'disk_total': dt,
    'disk_used': du,
    'net_rx': rx,
    'net_tx': tx,
    'load': [float(l1), float(l5), float(l15)],
    'uptime': uptime,
    'host': socket.gethostname(),
}))
"
"#
    }

    /// 解析采集到的 JSON
    pub fn parse(&self, json: &str) -> std::result::Result<SystemMetrics, String> {
        #[derive(Deserialize)]
        struct Raw {
            cpu: f32,
            mem_total: u64,
            mem_used: u64,
            disk_total: u64,
            disk_used: u64,
            net_rx: u64,
            net_tx: u64,
            load: Vec<f32>,
            uptime: u64,
        }
        let raw: Raw = serde_json::from_str(json)
            .map_err(|e| format!("Parse metrics: {}", e))?;
        Ok(SystemMetrics {
            timestamp: chrono::Utc::now().timestamp(),
            cpu_percent: raw.cpu,
            memory_used: raw.mem_used,
            memory_total: raw.mem_total,
            disk_used: raw.disk_used,
            disk_total: raw.disk_total,
            network_rx: raw.net_rx,
            network_tx: raw.net_tx,
            load_avg: [
                *raw.load.first().unwrap_or(&0.0),
                *raw.load.get(1).unwrap_or(&0.0),
                *raw.load.get(2).unwrap_or(&0.0),
            ],
            uptime: raw.uptime,
            hostname: None,
        })
    }
}

/// 采集间隔建议
pub fn recommended_interval() -> Duration {
    Duration::from_secs(2)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_metrics() {
        let monitor = RemoteMonitor::new("test".into());
        let json = r#"{"cpu":23.5,"mem_total":4000000000,"mem_used":2000000000,"disk_total":50000000000,"disk_used":25000000000,"net_rx":1024,"net_tx":2048,"load":[0.5,0.4,0.3],"uptime":3600}"#;
        let m = monitor.parse(json).unwrap();
        assert_eq!(m.cpu_percent as i32, 23);
        assert_eq!(m.load_avg, [0.5, 0.4, 0.3]);
    }
}
