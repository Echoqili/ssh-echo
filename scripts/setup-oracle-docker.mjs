#!/usr/bin/env node
/**
 * 在 VM 130 上用 Docker 启动 Oracle XE 21c（端口 1521）
 *
 * 默认账号：
 * - system / oracle
 * 服务名：
 * - XE
 *
 * 注意：Oracle 镜像较大（~4GB），首次启动需要 2-3 分钟初始化
 */
import { Client } from 'ssh2';

const HOST = '192.168.58.130';
const USER = 'licco';
const PASS = 'licco123';

const conn = new Client();
conn.on('ready', () => {
  const cmd = [
    'echo "[1] 检查本地 Oracle 镜像"',
    'docker images | grep -i oracle || echo "无 Oracle 镜像"',
    'echo "[2] 清理旧容器"',
    'docker rm -f oracle-xe 2>/dev/null || true',
    'echo "[3] 启动 Oracle XE 21c（后台运行）"',
    // gvenzl/oracle-xe 是社区维护的轻量 Oracle XE 镜像
    'docker run -d --name oracle-xe -p 1521:1521 ' +
      '-e ORACLE_PASSWORD=oracle ' +
      'gvenzl/oracle-xe:21-slim',
    'echo "[4] 等待 Oracle 启动（需要 2-3 分钟，后台等待）"',
    'echo "容器已启动，可用 docker logs oracle-xe 查看进度"',
    'echo "初始完成标志：日志出现 DATABASE IS READY TO USE"',
    'echo "=== DONE ==="',
  ].join(' && ');
  conn.exec(cmd, (err, s) => {
    if (err) { console.error('exec error:', err); process.exit(1); }
    let out = '';
    s.on('data', d => out += d).stderr.on('data', d => out += d);
    s.on('close', code => {
      console.log(out);
      console.log(code === 0 ? '✓ Oracle 容器启动指令已发出' : `✗ 退出码 ${code}`);
      conn.end();
    });
  });
}).connect({ host: HOST, username: USER, password: PASS });
