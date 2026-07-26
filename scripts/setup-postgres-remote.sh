#!/bin/bash
# 配置 PostgreSQL 允许远程访问并创建测试数据
# Usage: bash setup-postgres-remote.sh
set -e

echo "=== 1. 配置 postgresql.conf listen_addresses = '*' ==="
PGCONF=$(find /etc/postgresql -name 'postgresql.conf' | head -1)
echo "Found: $PGCONF"
if grep -q "^listen_addresses" "$PGCONF"; then
    sed -i "s/^listen_addresses.*/listen_addresses = '*'/" "$PGCONF"
elif grep -q "^#listen_addresses" "$PGCONF"; then
    sed -i "s/^#listen_addresses.*/listen_addresses = '*'/" "$PGCONF"
else
    echo "listen_addresses = '*'" >> "$PGCONF"
fi
grep "^listen_addresses" "$PGCONF"

echo "=== 2. 配置 pg_hba.conf 允许远程连接 ==="
PGHBA=$(find /etc/postgresql -name 'pg_hba.conf' | head -1)
echo "Found: $PGHBA"
# 在文件末尾追加允许规则（如果不存在）
if ! grep -q "host.*all.*all.*0.0.0.0/0.*md5" "$PGHBA"; then
    echo "host    all             all             0.0.0.0/0               md5" >> "$PGHBA"
    echo "Added remote access rule"
fi
tail -5 "$PGHBA"

echo "=== 3. 创建用户和数据库 ==="
sudo -u postgres psql -c "DROP DATABASE IF EXISTS sshecho;" || true
sudo -u postgres psql -c "DROP USER IF EXISTS sshecho;" || true
sudo -u postgres psql -c "CREATE USER sshecho WITH PASSWORD 'sshecho123';"
sudo -u postgres psql -c "CREATE DATABASE sshecho OWNER sshecho;"
sudo -u postgres psql -c "GRANT ALL PRIVILEGES ON DATABASE sshecho TO sshecho;"

echo "=== 4. 灌入测试数据 ==="
sudo -u postgres psql -d sshecho << 'SQL'
-- 创建表
CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(50) UNIQUE NOT NULL,
    email VARCHAR(100),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS products (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    price DECIMAL(10, 2) NOT NULL,
    stock INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS orders (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id),
    product_id INTEGER REFERENCES products(id),
    quantity INTEGER NOT NULL DEFAULT 1,
    total_price DECIMAL(10, 2),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 插入测试数据
INSERT INTO users (username, email) VALUES
    ('alice', 'alice@example.com'),
    ('bob', 'bob@example.com'),
    ('charlie', 'charlie@example.com'),
    ('david', 'david@example.com'),
    ('eve', 'eve@example.com');

INSERT INTO products (name, price, stock) VALUES
    ('Laptop', 999.99, 10),
    ('Mouse', 29.99, 100),
    ('Keyboard', 79.99, 50),
    ('Monitor', 299.99, 20),
    ('Headphone', 149.99, 30);

INSERT INTO orders (user_id, product_id, quantity, total_price) VALUES
    (1, 1, 1, 999.99),
    (1, 2, 2, 59.98),
    (2, 3, 1, 79.99),
    (3, 4, 2, 599.98),
    (4, 5, 1, 149.99),
    (5, 1, 1, 999.99),
    (2, 5, 3, 449.97),
    (3, 2, 5, 149.95),
    (4, 3, 2, 159.98);

-- 授权
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO sshecho;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO sshecho;

SELECT 'Test data loaded successfully!' as status;
SELECT 'users: ' || COUNT(*) || ' rows' as info FROM users;
SELECT 'products: ' || COUNT(*) || ' rows' as info FROM products;
SELECT 'orders: ' || COUNT(*) || ' rows' as info FROM orders;
SQL

echo "=== 5. 重启 PostgreSQL ==="
systemctl restart postgresql
systemctl status postgresql --no-pager | head -5

echo "=== 6. 验证监听端口 ==="
ss -tlnp | grep 5432 || netstat -tlnp 2>/dev/null | grep 5432

echo "=== 完成 ==="
