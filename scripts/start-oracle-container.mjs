#!/usr/bin/env node
/**
 * 启动 Oracle Docker 容器并初始化测试数据
 *
 * 支持两种镜像：
 * 1. oracleinanutshell/oracle-xe-11g (11g 版本)
 *    - 默认端口: 1521
 *    - 默认 SID: xe
 *    - 默认密码: oracle
 * 2. gvenzl/oracle-xe:21-slim (21c 版本)
 *    - 默认端口: 1521
 *    - 默认服务名: XE
 *    - 默认密码: oracle
 */
import { Client } from 'ssh2';

const HOST = '192.168.58.130';
const USER = 'licco';
const PASS = 'licco123';

const conn = new Client();
conn.on('ready', () => {
  console.log('✓ Connected to VM 130');
  
  const cmd = `
echo "[1] 检查可用的 Oracle 镜像"
ORACLE_IMAGE=""
if docker images | grep -q "oracleinanutshell/oracle-xe-11g"; then
  ORACLE_IMAGE="oracleinanutshell/oracle-xe-11g"
  echo "  找到: oracleinanutshell/oracle-xe-11g"
elif docker images | grep -q "gvenzl/oracle-xe"; then
  ORACLE_IMAGE="gvenzl/oracle-xe:21-slim"
  echo "  找到: gvenzl/oracle-xe:21-slim"
else
  echo "  ✗ 未找到 Oracle 镜像，请先拉取"
  exit 1
fi

echo ""
echo "[2] 清理旧容器"
docker rm -f oracle-xe 2>/dev/null || true

echo ""
echo "[3] 启动 Oracle 容器"
if [ "\$ORACLE_IMAGE" = "oracleinanutshell/oracle-xe-11g" ]; then
  docker run -d --name oracle-xe \
    -p 1521:1521 \
    -e ORACLE_ALLOW_REMOTE=true \
    -e ORACLE_DISABLE_ASYNCH_IO=true \
    \$ORACLE_IMAGE
else
  docker run -d --name oracle-xe \
    -p 1521:1521 \
    -e ORACLE_PASSWORD=oracle \
    \$ORACLE_IMAGE
fi

echo ""
echo "[4] 等待 Oracle 启动（首次启动需要 2-5 分钟）"
echo "   可用 docker logs oracle-xe 查看进度"
echo "   启动完成标志: 日志出现 DATABASE IS READY TO USE 或类似信息"
echo ""
echo "=== DONE ==="
`;
  conn.exec(cmd, (err, stream) => {
    if (err) { console.error('exec error:', err); process.exit(1); }
    let out = '';
    stream.on('data', d => { process.stdout.write(d); out += d; });
    stream.stderr.on('data', d => { process.stderr.write(d); out += d; });
    stream.on('close', (code) => {
      console.log('');
      if (code === 0) {
        console.log('✓ Oracle 容器启动指令已发出');
      } else {
        console.log(`✗ 失败，退出码 ${code}`);
      }
      conn.end();
    });
  });
}).connect({ host: HOST, username: USER, password: PASS });
