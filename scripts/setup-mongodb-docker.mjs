#!/usr/bin/env node
/**
 * 在 VM 130 上用 Docker 启动无认证 MongoDB 测试实例（端口 27018）
 * 避免与系统 mongod（27017，已开启认证）冲突
 */
import { Client } from 'ssh2';

const HOST = '192.168.58.130';
const USER = 'licco';
const PASS = 'licco123';

const conn = new Client();
conn.on('ready', () => {
  const cmd = [
    // 清理旧容器
    'docker rm -f mongodb-test 2>/dev/null || true',
    // 启动新容器
    'docker run -d --name mongodb-test -p 27018:27017 mongo:7.0',
    'echo "等待 MongoDB 启动..."',
    'sleep 5',
    // 验证连接
    'docker exec mongodb-test mongosh --quiet --eval "db.runCommand({ping:1})" 2>&1',
    'echo "=== 容器状态 ==="',
    'docker ps --filter name=mongodb-test --format "{{.Names}} {{.Status}} {{.Ports}}"',
    'echo "=== DONE ==="',
  ].join(' && ');
  conn.exec(cmd, (err, s) => {
    if (err) { console.error('exec error:', err); process.exit(1); }
    let out = '';
    s.on('data', d => out += d).stderr.on('data', d => out += d);
    s.on('close', code => {
      console.log(out);
      console.log(code === 0 ? '✓ MongoDB 测试容器启动' : `✗ 退出码 ${code}`);
      conn.end();
    });
  });
}).connect({ host: HOST, username: USER, password: PASS });
