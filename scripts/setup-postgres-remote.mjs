#!/usr/bin/env node
/**
 * 配置 PostgreSQL 远程访问并创建测试数据
 * 用法: node scripts/setup-postgres-remote.mjs
 */
import { Client } from 'ssh2';

const host = '192.168.58.130';
const user = 'licco';
const password = 'licco123';

const SETUP_SCRIPT = `echo "=== 1. 配置 postgresql.conf ==="
PGCONF=$(find /etc/postgresql -name 'postgresql.conf' | head -1)
echo "Found: $PGCONF"
echo '${password}' | sudo -S -p '' sed -i "s/^#listen_addresses.*/listen_addresses = '*'/" "$PGCONF" 2>/dev/null
echo '${password}' | sudo -S -p '' sed -i "s/^listen_addresses.*/listen_addresses = '*'/" "$PGCONF" 2>/dev/null
echo '${password}' | sudo -S -p '' grep -n "^listen_addresses" "$PGCONF"

echo "=== 2. 配置 pg_hba.conf ==="
PGHBA=$(find /etc/postgresql -name 'pg_hba.conf' | head -1)
echo "Found: $PGHBA"
echo '${password}' | sudo -S -p '' bash -c "grep -q 'host.*all.*all.*0.0.0.0/0.*md5' '$PGHBA' || echo 'host    all             all             0.0.0.0/0               md5' >> '$PGHBA'"
echo '${password}' | sudo -S -p '' tail -5 "$PGHBA"

echo "=== 3. 创建用户和数据库 ==="
echo '${password}' | sudo -S -p '' sudo -u postgres psql -c "DROP DATABASE IF EXISTS sshecho;" 2>&1 || true
echo '${password}' | sudo -S -p '' sudo -u postgres psql -c "DROP USER IF EXISTS sshecho;" 2>&1 || true
echo '${password}' | sudo -S -p '' sudo -u postgres psql -c "CREATE USER sshecho WITH PASSWORD 'sshecho123';"
echo '${password}' | sudo -S -p '' sudo -u postgres psql -c "CREATE DATABASE sshecho OWNER sshecho;"
echo '${password}' | sudo -S -p '' sudo -u postgres psql -c "GRANT ALL PRIVILEGES ON DATABASE sshecho TO sshecho;"

echo "=== 4. 灌入测试数据 ==="
echo '${password}' | sudo -S -p '' sudo -u postgres psql -d sshecho << 'SQL'
CREATE TABLE IF NOT EXISTS users (id SERIAL PRIMARY KEY, username VARCHAR(50) UNIQUE NOT NULL, email VARCHAR(100), created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS products (id SERIAL PRIMARY KEY, name VARCHAR(100) NOT NULL, price DECIMAL(10, 2) NOT NULL, stock INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS orders (id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id), product_id INTEGER REFERENCES products(id), quantity INTEGER NOT NULL DEFAULT 1, total_price DECIMAL(10, 2), created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
INSERT INTO users (username, email) VALUES ('alice', 'alice@example.com'), ('bob', 'bob@example.com'), ('charlie', 'charlie@example.com'), ('david', 'david@example.com'), ('eve', 'eve@example.com');
INSERT INTO products (name, price, stock) VALUES ('Laptop', 999.99, 10), ('Mouse', 29.99, 100), ('Keyboard', 79.99, 50), ('Monitor', 299.99, 20), ('Headphone', 149.99, 30);
INSERT INTO orders (user_id, product_id, quantity, total_price) VALUES (1, 1, 1, 999.99), (1, 2, 2, 59.98), (2, 3, 1, 79.99), (3, 4, 2, 599.98), (4, 5, 1, 149.99), (5, 1, 1, 999.99), (2, 5, 3, 449.97), (3, 2, 5, 149.95), (4, 3, 2, 159.98);
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO sshecho;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO sshecho;
SELECT 'Test data loaded successfully!' as status;
SELECT 'users: ' || COUNT(*) || ' rows' as info FROM users;
SELECT 'products: ' || COUNT(*) || ' rows' as info FROM products;
SELECT 'orders: ' || COUNT(*) || ' rows' as info FROM orders;
SQL

echo "=== 5. 重启 PostgreSQL ==="
echo '${password}' | sudo -S -p '' systemctl restart postgresql
systemctl status postgresql --no-pager | head -3

echo "=== 6. 验证监听端口 ==="
echo '${password}' | sudo -S -p '' ss -tlnp | grep 5432 || echo "5432 not listening"

echo "=== 完成 ==="
`;

const conn = new Client();

conn.on('ready', () => {
  console.log(`✓ Connected to ${user}@${host}`);
  conn.exec(SETUP_SCRIPT, (err, stream) => {
    if (err) { console.error(err); conn.end(); return; }
    stream.on('close', (code) => {
      console.log(`\n退出码: ${code}`);
      conn.end();
    });
    stream.on('data', (d) => { process.stdout.write(d); });
    stream.stderr.on('data', (d) => { process.stderr.write(d); });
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
  readyTimeout: 15000,
});
