#!/usr/bin/env node
/**
 * SSH 集成测试脚本（跨平台）
 *
 * 用法：
 *   node scripts/test-ssh.mjs [host] [user] [password] [port]
 *
 * 测试项：
 *   1. TCP 端口可达性
 *   2. SSH 协议握手（banner 解析）
 *   3. 密码认证（使用 ssh2 库，跨平台）
 *   4. 命令执行（whoami / uname / df / uptime / 远程采集可执行命令）
 *   5. 主机指纹获取（SHA256）
 *   6. 数据库端口扫描（模拟 SSH 隧道场景）
 *   7. 自动补全数据采集（远程 compgen 或 ls /usr/bin）
 *   8. 系统监控脚本（CPU / 内存 / 磁盘 / 网络 / 负载）
 *
 * 依赖：ssh2（devDependency）
 */

import net from "node:net";
import { Client } from "ssh2";
import crypto from "node:crypto";

const HOST = process.argv[2] || process.env.SSH_TEST_HOST || "";
const PORT = Number(process.argv[5] || process.env.SSH_TEST_PORT || 22);
const USER = process.argv[3] || process.env.SSH_TEST_USER || "";
const PASSWORD = process.argv[4] || process.env.SSH_TEST_PASSWORD || "";
const TIMEOUT = 10_000;

if (!HOST || !USER || !PASSWORD) {
  console.error(
    "Usage: node scripts/test-ssh.mjs <host> <user> <password> [port]\n" +
      "Or set SSH_TEST_HOST, SSH_TEST_USER, SSH_TEST_PASSWORD (and optional SSH_TEST_PORT)."
  );
  process.exit(1);
}

const c = {
  reset: "\x1b[0m",
  green: "\x1b[32m",
  red: "\x1b[31m",
  yellow: "\x1b[33m",
  cyan: "\x1b[36m",
  gray: "\x1b[90m",
  bold: "\x1b[1m",
};

const ok = (m) => console.log(`  ${c.green}\u2713${c.reset} ${m}`);
const fail = (m) => console.log(`  ${c.red}\u2717${c.reset} ${m}`);
const info = (m) => console.log(`  ${c.cyan}\u2139${c.reset} ${m}`);
const section = (t) => console.log(`\n${c.bold}${c.cyan}\u2500\u2500 ${t} \u2500\u2500${c.reset}`);

const results = { passed: 0, failed: 0 };
const record = (pass, msg) => {
  if (pass) { results.passed++; ok(msg); }
  else { results.failed++; fail(msg); }
};

/** TCP 端口是否可达 */
function tcpReachable(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port, timeout: timeoutMs });
    sock.on("connect", () => { sock.end(); resolve(true); });
    sock.on("timeout", () => { sock.destroy(); resolve(false); });
    sock.on("error", () => resolve(false));
  });
}

/** TCP 端口可达性（记录结果） */
function tcpTest(port = PORT, name = "SSH") {
  return new Promise((resolve) => {
    const start = Date.now();
    tcpReachable(HOST, port, TIMEOUT).then((reachable) => {
      const ms = Date.now() - start;
      if (reachable) {
        record(true, `端口 ${port} (${name}) 可达 (${ms}ms)`);
      } else {
        record(false, `端口 ${port} (${name}) 不可达`);
      }
      resolve();
    });
  });
}

/** SSH banner 解析（不真正完成握手，仅读 banner） */
function sshBanner() {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host: HOST, port: PORT, timeout: TIMEOUT });
    let buf = "";
    sock.on("data", (d) => {
      buf += d.toString("utf8");
      const m = buf.match(/SSH-([\d.]+)-([^\r\n]+)/);
      if (m) {
        record(true, `服务器 banner: SSH-${m[1]} (${m[2].trim()})`);
        sock.end();
        resolve();
      }
    });
    sock.on("error", (e) => { record(false, `banner 解析失败: ${e.message}`); resolve(); });
    sock.on("timeout", () => { record(false, "banner 超时"); sock.destroy(); resolve(); });
  });
}

/** 从 OpenSSH wire-format host key 解析算法名 */
function parseHostKeyType(key) {
  if (!Buffer.isBuffer(key) || key.length < 4) return undefined;
  const len = key.readUInt32BE(0);
  if (len > key.length - 4) return undefined;
  return key.slice(4, 4 + len).toString("utf8");
}

/** 异步包装：建立 ssh2 连接 */
function connect() {
  return new Promise((resolve, reject) => {
    const conn = new Client();
    let hostKeyInfo = null;
    // hostVerifier 在密钥验证阶段提供原始 host key（Buffer）
    const hostVerifier = (key, verify) => {
      hostKeyInfo = { serverHostKey: key, serverHostKeyType: parseHostKeyType(key) };
      if (verify) verify(true);
    };
    conn.on("ready", () => resolve({ conn, hostKey: hostKeyInfo }));
    conn.on("error", (err) => reject(Object.assign(err, { hostKey: hostKeyInfo })));
    conn.connect({
      host: HOST, port: PORT, username: USER, password: PASSWORD,
      readyTimeout: TIMEOUT,
      hostVerifier,
    });
  });
}

/** 异步包装：执行命令 */
function exec(conn, cmd, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    conn.exec(cmd, { pty: false }, (err, stream) => {
      if (err) return reject(err);
      let out = "", errOut = "";
      const timer = setTimeout(() => {
        stream.close();
        reject(new Error(`执行超时 (${timeoutMs}ms): ${cmd}`));
      }, timeoutMs);
      stream.on("data", (d) => { out += d.toString("utf8"); });
      stream.stderr.on("data", (d) => { errOut += d.toString("utf8"); });
      stream.on("close", (code) => {
        clearTimeout(timer);
        if (code === 0) resolve(out.trim());
        else reject(new Error(`exit=${code} stderr=${errOut.trim().slice(0, 200)}`));
      });
    });
  });
}

/** 测试：远程命令执行 */
async function runCommands(conn) {
  section("3. 远程命令执行（ssh2 通道）");
  const tests = [
    { cmd: "whoami", expect: USER, desc: "用户身份" },
    { cmd: "uname -srm", desc: "内核信息" },
    { cmd: "uptime", desc: "运行时长" },
    { cmd: "df -h / | tail -1", desc: "磁盘使用" },
    { cmd: "cat /etc/os-release | head -3", desc: "发行版" },
  ];
  for (const t of tests) {
    try {
      const out = await exec(conn, t.cmd);
      const ok = t.expect ? out === t.expect : out.length > 0;
      record(ok, `${t.cmd} \u2192 ${out.split("\n")[0].slice(0, 60)}`);
    } catch (e) {
      record(false, `${t.cmd} 失败: ${e.message.slice(0, 100)}`);
    }
  }
}

/** 测试：主机指纹 */
async function hostFingerprint(hostKey) {
  section("4. 主机指纹");
  if (!hostKey) { record(false, "无法获取 host key"); return; }
  // 兼容不同 ssh2 版本字段命名
  const hk = hostKey.serverHostKey || hostKey.hostKey || hostKey.publicKey || hostKey.key;
  const type = hostKey.serverHostKeyType || hostKey.hostKeyType || hostKey.type || hostKey.keyType;
  if (!hk) {
    // 降级：把 handshake 对象打印出来帮助诊断
    info(`handshake 字段: ${Object.keys(hostKey).join(", ")}`);
    record(false, "handshake 事件中无 host key");
    return;
  }
  const keyBuffer = Buffer.isBuffer(hk) ? hk : Buffer.from(hk, "base64");
  const fp = crypto.createHash("sha256").update(keyBuffer).digest("base64")
    .replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  record(true, `SSH host key type=${type || "unknown"} len=${keyBuffer.length}B sha256:${fp.slice(0, 24)}\u2026`);
  info(`完整指纹: SHA256:${fp}`);
}

/** 测试：数据库端口扫描 */
async function dbPorts(conn) {
  section("5. 数据库端口扫描（直连 + SSH 隧道）");
  // 直连：只有 SSH 是必需的；Redis/数据库/HTTP 为可选，未安装时不记为失败
  const required = [{ port: 22, name: "SSH" }];
  const optional = [
    { port: 6379, name: "Redis" },
    { port: 80, name: "HTTP" },
    { port: 3306, name: "MySQL" },
    { port: 5432, name: "PostgreSQL" },
    { port: 27017, name: "MongoDB" },
  ];

  for (const p of required) {
    const reachable = await tcpReachable(HOST, p.port, 3000);
    record(reachable, `${p.name.padEnd(10)} :${String(p.port).padEnd(5)} ${reachable ? "可达" : "不可达"}`);
  }
  for (const p of optional) {
    const reachable = await tcpReachable(HOST, p.port, 3000);
    const icon = reachable ? "\u2713" : "\u2139";
    console.log(`  ${reachable ? c.green : c.yellow}${icon}${c.reset} ${p.name.padEnd(10)} :${String(p.port).padEnd(5)} ${reachable ? "可达" : "未监听（如未安装可忽略）"}`);
    if (reachable) results.passed++;
  }
  // 通过 SSH 隧道测试（模拟 App 内置端口转发）
  if (conn) {
    section("5b. SSH 隧道端口转发测试（验证内网数据库可访问）");
    const tunneled = [
      { port: 3306, name: "MySQL (内网)" },
      { port: 5432, name: "PostgreSQL (内网)" },
    ];
    for (const t of tunneled) {
      const ok = await new Promise((resolve) => {
        conn.forwardOut("127.0.0.1", 0, "127.0.0.1", t.port, (err, stream) => {
          if (err) return resolve(false);
          // 简单探测：建立连接后立刻关闭（不发送数据）
          stream.on("close", () => resolve(true));
          stream.on("error", () => resolve(false));
          // 设置超时
          setTimeout(() => { stream.close(); resolve(true); }, 1500);
        });
      });
      const icon = ok ? "\u2713" : "\u2139";
      console.log(`  ${ok ? c.green : c.yellow}${icon}${c.reset} ${t.name.padEnd(20)} 通过 SSH 隧道访问 ${ok ? "成功" : "未监听（如未安装可忽略）"}`);
      if (ok) results.passed++;
    }
  }
}

/** 测试：自动补全数据采集 */
async function autocomplete(conn) {
  section("6. 自动补全数据采集");
  try {
    // 优先 compgen（bash 内置），降级 ls /usr/bin
    let out;
    try {
      out = await exec(conn, "bash -lc 'compgen -c' 2>/dev/null");
    } catch {
      out = await exec(conn, "ls /usr/bin /usr/local/bin 2>/dev/null");
    }
    const cmds = out.split(/[\r\n]+/).filter(Boolean);
    const unique = [...new Set(cmds)];
    record(unique.length > 0, `采集到 ${unique.length} 个唯一命令（前 10: ${unique.slice(0, 10).join(", ")}）`);
    // 模拟自动补全查询
    const out2 = await exec(conn, "bash -lc 'compgen -abc -- ls' 2>/dev/null | head -10");
    const suggestions = out2.split("\n").filter(Boolean);
    record(suggestions.length > 0, `对 'ls' 的补全候选: ${suggestions.slice(0, 5).join(", ")}`);
  } catch (e) {
    record(false, `采集失败: ${e.message.slice(0, 100)}`);
  }
}

/** 测试：监控脚本 */
async function monitor(conn) {
  section("7. 系统监控脚本（Python 实现）");
  const script = `
import json, os, socket
def cpu_pct():
    try:
        with open('/proc/stat') as f: line = f.readline()
        parts = list(map(int, line.split()[1:]))
        idle = parts[3] + (parts[4] if len(parts) > 4 else 0)
        total = sum(parts)
        return int((total - idle) * 100 / total) if total > 0 else 0
    except: return 0
def mem():
    info = {}
    with open('/proc/meminfo') as f:
        for line in f:
            k, v = line.split(':', 1)
            info[k] = int(v.strip().split()[0]) * 1024
    t = info.get('MemTotal', 0)
    return t, t - info.get('MemAvailable', t)
def net():
    rx, tx = 0, 0
    try:
        with open('/proc/net/dev') as f:
            for line in f.readlines()[2:]:
                if ':' not in line: continue
                iface, data = line.split(':', 1)
                if iface.strip() == 'lo': continue
                d = data.split()
                rx += int(d[0]); tx += int(d[8])
    except: pass
    return rx, tx
with open('/proc/loadavg') as f:
    lp = f.read().split()
    l1, l5, l15 = lp[0], lp[1], lp[2]
uptime = int(float(open('/proc/uptime').read().split()[0]))
mt, mu = mem()
rx, tx = net()
print(json.dumps({
    'cpu': cpu_pct(), 'mem_total': mt, 'mem_used': mu,
    'net_rx': rx, 'net_tx': tx,
    'load': [float(l1), float(l5), float(l15)],
    'uptime': uptime, 'host': socket.gethostname()
}))
`.trim();
  try {
    const cmd = `python3 -c '${script.replace(/'/g, "'\\''")}'`;
    const out = await exec(conn, cmd, 12_000);
    const m = JSON.parse(out);
    record(true, `主机: ${m.host}  CPU: ${m.cpu}%  内存: ${(m.mem_used / 1024 / 1024 / 1024).toFixed(2)}/${(m.mem_total / 1024 / 1024 / 1024).toFixed(2)} GB  负载: ${m.load.join("/")}  运行时长: ${Math.floor(m.uptime / 3600)}h${Math.floor(m.uptime / 60) % 60}m`);
  } catch (e) {
    record(false, `监控脚本失败: ${e.message.slice(0, 150)}`);
  }
}

async function main() {
  console.log(`${c.bold}${c.cyan}\uD83D\uDE80 SSH ECHO 集成测试（跨平台）${c.reset}`);
  console.log(`${c.gray}目标: ${USER}@${HOST}:${PORT}${c.reset}`);
  console.log(`${c.gray}时间: ${new Date().toLocaleString()}${c.reset}`);

  section("1. TCP 端口 + SSH banner");
  await tcpTest(22, "SSH");
  await sshBanner();

  section("2. ssh2 认证 + 主机指纹");
  let conn, hostKey;
  try {
    ({ conn, hostKey } = await connect());
    record(true, "ssh2 密码认证成功");
  } catch (e) {
    record(false, `ssh2 认证失败: ${e.message}`);
    if (e.hostKey) await hostFingerprint(e.hostKey);
    return finalize();
  }

  try {
    await hostFingerprint(hostKey);
    await runCommands(conn);
    await autocomplete(conn);
    await monitor(conn);
  } finally {
    // 不立即关闭，dbPorts 还需要用
  }

  await dbPorts(conn);
  conn.end();
  finalize();
}

function finalize() {
  console.log(`\n${c.bold}\u2501\u2501\u2501 测试结果 \u2501\u2501\u2501${c.reset}`);
  console.log(`  ${c.green}通过: ${results.passed}${c.reset}`);
  console.log(`  ${c.red}失败: ${results.failed}${c.reset}`);
  console.log(`  ${c.yellow}总计: ${results.passed + results.failed}${c.reset}\n`);
  process.exit(results.failed > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(`\n${c.red}测试异常: ${e.message}${c.reset}`);
  process.exit(2);
});
