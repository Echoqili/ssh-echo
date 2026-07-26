#!/usr/bin/env node
/**
 * 检查 VM 130 上 MongoDB 状态，未运行则用 Docker 启动
 */
import { Client } from 'ssh2';

const HOST = process.argv[2] ?? '192.168.58.130';
const USER = process.argv[3] ?? 'licco';
const PASS = process.argv[4] ?? 'licco123';

const conn = new Client();
conn.on('ready', () => {
  const cmd = [
    'echo "=== mongod 状态 ==="',
    'systemctl status mongod --no-pager 2>&1 | head -8',
    'echo "=== 端口监听 ==="',
    'ss -tlnp 2>/dev/null | grep -E "27017|mongod" || echo "27017 未监听"',
    'echo "=== mongod 版本 ==="',
    'mongod --version 2>&1 | head -3',
    'echo "=== docker 容器 ==="',
    'docker ps -a --format "{{.Names}} {{.Status}} {{.Ports}}" 2>&1',
    'echo "=== DONE ==="',
  ].join(' && ');
  conn.exec(cmd, (err, s) => {
    if (err) { console.error('exec error:', err); process.exit(1); }
    let out = '';
    s.on('data', d => out += d).stderr.on('data', d => out += d);
    s.on('close', () => {
      console.log(out);
      conn.end();
    });
  });
}).connect({ host: HOST, username: USER, password: PASS });
