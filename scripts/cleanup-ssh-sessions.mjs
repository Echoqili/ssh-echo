#!/usr/bin/env node
/**
 * 清理 VM 上的 SSH 会话，解决 MaxSessions 限制
 * 用法: node scripts/cleanup-ssh-sessions.mjs [host] [user] [password]
 */
import { Client } from 'ssh2';

const host = process.argv[2] || '192.168.58.130';
const user = process.argv[3] || 'licco';
const password = process.argv[4] || 'licco123';

const conn = new Client();

conn.on('ready', () => {
  console.log(`✓ Connected to ${user}@${host}`);
  // 先查看会话数，再清理
  conn.exec('ps -u licco -o pid,comm | grep sshd | wc -l', (err, stream) => {
    if (err) { console.error(err); conn.end(); return; }
    let output = '';
    stream.on('close', () => {
      console.log(`会话数（清理前）: ${output.trim()}`);
      // 清理 sshd 会话
      conn.exec(`echo '${password}' | sudo -S -p '' pkill -u ${user} sshd 2>/dev/null; sleep 2; ps -u ${user} -o pid,comm | grep sshd | wc -l`, (err2, stream2) => {
        if (err2) { console.error(err2); conn.end(); return; }
        let output2 = '';
        stream2.on('close', () => {
          console.log(`会话数（清理后）: ${output2.trim()}`);
          console.log('✓ 清理完成');
          conn.end();
        });
        stream2.on('data', (d) => { output2 += d.toString(); });
        stream2.stderr.on('data', (d) => { /* ignore */ });
      });
    });
    stream.on('data', (d) => { output += d.toString(); });
    stream.stderr.on('data', (d) => { /* ignore */ });
  });
});

conn.on('error', (err) => {
  console.error(`✗ Connection error: ${err.message}`);
  process.exit(1);
});

conn.connect({
  host,
  port: 22,
  username: user,
  password,
  readyTimeout: 10000,
});
