#!/usr/bin/env node
/**
 * 临时关闭系统 mongod 认证 → 创建管理员用户 → 重新开启认证
 *
 * 步骤：
 * 1. 备份 /etc/mongod.conf
 * 2. 注释掉 authorization: enabled
 * 3. 重启 mongod
 * 4. 创建 sshecho/sshecho123 管理员用户
 * 5. 恢复 authorization: enabled
 * 6. 重启 mongod
 * 7. 验证认证
 */
import { Client } from 'ssh2';

const HOST = '192.168.58.130';
const USER = 'licco';
const PASS = 'licco123';
const SUDO = PASS; // sudo 密码同 licco123

const conn = new Client();
conn.on('ready', () => {
  const cmd = [
    // 1. 备份配置
    'echo "[1] 备份 mongod.conf"',
    `echo '${SUDO}' | sudo -S cp /etc/mongod.conf /etc/mongod.conf.bak 2>&1`,
    // 2. 关闭认证（用 sed 替换）
    'echo "[2] 关闭 authorization"',
    `echo '${SUDO}' | sudo -S sed -i 's/authorization: enabled/authorization: disabled/' /etc/mongod.conf 2>&1`,
    `echo '${SUDO}' | sudo -S grep authorization /etc/mongod.conf 2>&1`,
    // 3. 重启 mongod
    'echo "[3] 重启 mongod"',
    `echo '${SUDO}' | sudo -S systemctl restart mongod 2>&1`,
    'sleep 3',
    `echo '${SUDO}' | sudo -S systemctl status mongod --no-pager 2>&1 | head -5`,
    // 4. 创建用户（localhost exception 应该生效）
    'echo "[4] 创建 sshecho 管理员用户"',
    `mongosh --quiet --eval '
db = db.getSiblingDB("admin");
// 先检查是否已存在
const existing = db.getUser("sshecho");
if (existing) {
  print("USER_EXISTS");
} else {
  db.createUser({
    user: "sshecho",
    pwd: "sshecho123",
    roles: [{role: "root", db: "admin"}]
  });
  print("USER_CREATED");
}
' 2>&1`,
    // 5. 恢复认证
    'echo "[5] 恢复 authorization: enabled"',
    `echo '${SUDO}' | sudo -S sed -i 's/authorization: disabled/authorization: enabled/' /etc/mongod.conf 2>&1`,
    `echo '${SUDO}' | sudo -S grep authorization /etc/mongod.conf 2>&1`,
    // 6. 重启 mongod
    'echo "[6] 重启 mongod（带认证）"',
    `echo '${SUDO}' | sudo -S systemctl restart mongod 2>&1`,
    'sleep 3',
    // 7. 验证认证
    'echo "[7] 验证 sshecho 用户认证"',
    `mongosh --quiet -u sshecho -p sshecho123 --authenticationDatabase admin --eval '
db = db.getSiblingDB("admin");
const status = db.runCommand({connectionStatus:1});
print("authUsers: " + status.authInfo.authenticatedUsers.length);
db.adminCommand({listDatabases:1}).databases.forEach(d => print("db: " + d.name));
' 2>&1`,
    'echo "=== DONE ==="',
  ].join(' && ');
  conn.exec(cmd, (err, s) => {
    if (err) { console.error('exec error:', err); process.exit(1); }
    let out = '';
    s.on('data', d => out += d).stderr.on('data', d => out += d);
    s.on('close', code => {
      console.log(out);
      console.log(code === 0 ? '✓ MongoDB 用户配置完成' : `✗ 退出码 ${code}`);
      conn.end();
    });
  });
}).connect({ host: HOST, username: USER, password: PASS });
