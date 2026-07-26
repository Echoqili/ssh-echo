#!/usr/bin/env node
/**
 * 检查 MongoDB 认证配置，必要时创建测试用户
 */
import { Client } from 'ssh2';

const HOST = '192.168.58.130';
const USER = 'licco';
const PASS = 'licco123';

const conn = new Client();
conn.on('ready', () => {
  const cmd = [
    'echo "=== mongod 配置 ==="',
    'cat /etc/mongod.conf 2>&1 | grep -E "security|authorization|bindIp" -A 2',
    'echo "=== 尝试无认证连接 ==="',
    'mongosh --quiet --eval "db.runCommand({connectionStatus:1})" 2>&1 | head -5',
    'echo "=== 尝试创建管理员（localhost exception） ==="',
    `mongosh --quiet --eval '
db = db.getSiblingDB("admin");
try {
  db.createUser({
    user: "sshecho",
    pwd: "sshecho123",
    roles: [{role: "root", db: "admin"}]
  });
  print("USER_CREATED");
} catch(e) {
  print("ERROR: " + e.message);
}
' 2>&1`,
    'echo "=== 尝试用新用户认证 ==="',
    `mongosh --quiet -u sshecho -p sshecho123 --authenticationDatabase admin --eval '
db = db.getSiblingDB("admin");
print("auth ok: " + db.runCommand({connectionStatus:1}).authInfo.authenticatedUsers.length);
db.adminCommand({listDatabases:1}).databases.forEach(d => print("db: " + d.name));
' 2>&1`,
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
