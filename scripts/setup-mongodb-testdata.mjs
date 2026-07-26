#!/usr/bin/env node
/**
 * 在 VM 130 上灌入 MongoDB 测试数据
 *
 * 数据库：sshecho_test
 * 集合：
 * - users:       { _id, name, age, email, role, created_at }
 * - products:    { _id, name, price, stock, category }
 * - orders:      { _id, user_id, product_id, quantity, total, status, created_at }
 */
import { Client } from 'ssh2';

const HOST = process.argv[2] ?? '192.168.58.130';
const USER = process.argv[3] ?? 'licco';
const PASS = process.argv[4] ?? 'licco123';

// 使用 mongosh 的 --eval 选项执行 JS 脚本
const script = `
db = db.getSiblingDB('sshecho_test');
db.users.drop();
db.products.drop();
db.orders.drop();
db.users.insertMany([
  { _id: ObjectId(), name: 'lidong', age: 35, email: 'lidong@example.com', role: 'admin', created_at: new Date() },
  { _id: ObjectId(), name: 'zhangsan', age: 28, email: 'zhangsan@example.com', role: 'user', created_at: new Date() },
  { _id: ObjectId(), name: 'lisi', age: 42, email: 'lisi@example.com', role: 'user', created_at: new Date() }
]);
db.products.insertMany([
  { _id: ObjectId(), name: 'Rust Book', price: 89.5, stock: 100, category: 'book' },
  { _id: ObjectId(), name: 'Mechanical Keyboard', price: 599.0, stock: 50, category: 'electronics' },
  { _id: ObjectId(), name: 'Coffee Mug', price: 29.9, stock: 200, category: 'lifestyle' }
]);
db.orders.insertMany([
  { _id: ObjectId(), user_id: db.users.findOne({name:'lidong'})._id, product_id: db.products.findOne({name:'Rust Book'})._id, quantity: 2, total: 179.0, status: 'completed', created_at: new Date() },
  { _id: ObjectId(), user_id: db.users.findOne({name:'zhangsan'})._id, product_id: db.products.findOne({name:'Coffee Mug'})._id, quantity: 5, total: 149.5, status: 'pending', created_at: new Date() }
]);
print('=== 数据统计 ===');
print('users: ' + db.users.countDocuments());
print('products: ' + db.products.countDocuments());
print('orders: ' + db.orders.countDocuments());
print('=== 数据库列表 ===');
db.adminCommand({listDatabases:1}).databases.forEach(d => print(d.name));
print('=== 集合列表 ===');
db.getCollectionNames().forEach(c => print(c));
print('ALL_DONE');
`;

const conn = new Client();
conn.on('ready', () => {
  // 转义脚本用于 shell 传递
  const escaped = script.replace(/'/g, "'\\''");
  const cmd = `mongosh --quiet -u sshecho -p sshecho123 --authenticationDatabase admin --eval '${escaped}'`;
  conn.exec(cmd, (err, s) => {
    if (err) { console.error('exec error:', err); process.exit(1); }
    let out = '';
    s.on('data', d => out += d).stderr.on('data', d => out += d);
    s.on('close', code => {
      console.log(out);
      console.log(code === 0 ? '✓ MongoDB 测试数据灌入完成' : `✗ 退出码 ${code}`);
      conn.end();
    });
  });
}).connect({ host: HOST, username: USER, password: PASS });
