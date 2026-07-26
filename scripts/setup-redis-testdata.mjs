#!/usr/bin/env node
/**
 * 在 VM 130 上灌入 Redis 测试数据
 *
 * 数据布局：
 * - string:   user:1001 = "lidong"
 * - hash:     user:1001:profile = {name, age, role}
 * - list:     task:queue = [task1, task2, task3]
 * - set:      tags:tech = {rust, redis, mongodb}
 * - zset:     leaderboard = {player1:100, player2:200, player3:150}
 */
import { Client } from 'ssh2';

const HOST = process.argv[2] ?? '192.168.58.130';
const USER = process.argv[3] ?? 'licco';
const PASS = process.argv[4] ?? 'licco123';

const conn = new Client();
conn.on('ready', () => {
  const cmds = [
    'redis-cli FLUSHDB',
    'redis-cli SET user:1001 lidong',
    'redis-cli HSET user:1001:profile name lidong age 35 role admin',
    'redis-cli LPUSH task:queue task1 task2 task3',
    'redis-cli SADD tags:tech rust redis mongodb',
    'redis-cli ZADD leaderboard 100 player1 200 player2 150 player3',
    'redis-cli DBSIZE',
    'redis-cli KEYS *',
  ];
  const script = cmds.join(' && ') + ' && echo "ALL_DONE"';
  conn.exec(script, (err, s) => {
    if (err) { console.error('exec error:', err); process.exit(1); }
    let out = '';
    s.on('data', d => out += d).stderr.on('data', d => out += d);
    s.on('close', code => {
      console.log(out);
      console.log(code === 0 ? '✓ Redis 测试数据灌入完成' : `✗ 退出码 ${code}`);
      conn.end();
    });
  });
}).connect({ host: HOST, username: USER, password: PASS });
