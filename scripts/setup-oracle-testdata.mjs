#!/usr/bin/env node
/**
 * 在 Oracle 数据库中创建测试用户和测试数据
 *
 * 测试用户: sshecho / sshecho123
 * 测试表: users, products, orders
 */
import { Client } from 'ssh2';

const HOST = '192.168.58.130';
const USER = 'licco';
const PASS = 'licco123';

const conn = new Client();
conn.on('ready', () => {
  console.log('✓ Connected to VM 130');
  console.log('初始化 Oracle 测试数据...');
  
  const sql = `
-- 创建测试用户
DROP USER sshecho CASCADE;
CREATE USER sshecho IDENTIFIED BY sshecho123 DEFAULT TABLESPACE users TEMPORARY TABLESPACE temp;
GRANT CONNECT, RESOURCE TO sshecho;
GRANT CREATE SESSION TO sshecho;
GRANT CREATE TABLE TO sshecho;
GRANT CREATE SEQUENCE TO sshecho;
GRANT UNLIMITED TABLESPACE TO sshecho;

-- 连接到 sshecho 用户
CONNECT sshecho/sshecho123@xe;

-- 创建 users 表
CREATE TABLE users (
    id NUMBER(10) PRIMARY KEY,
    username VARCHAR2(50) NOT NULL UNIQUE,
    email VARCHAR2(100) NOT NULL,
    password_hash VARCHAR2(255),
    created_at DATE DEFAULT SYSDATE
);

CREATE SEQUENCE users_seq START WITH 1 INCREMENT BY 1;

-- 创建 products 表
CREATE TABLE products (
    id NUMBER(10) PRIMARY KEY,
    name VARCHAR2(100) NOT NULL,
    description VARCHAR2(500),
    price NUMBER(10,2) NOT NULL,
    stock NUMBER(10) DEFAULT 0,
    created_at DATE DEFAULT SYSDATE
);

CREATE SEQUENCE products_seq START WITH 1 INCREMENT BY 1;

-- 创建 orders 表
CREATE TABLE orders (
    id NUMBER(10) PRIMARY KEY,
    user_id NUMBER(10) REFERENCES users(id),
    product_id NUMBER(10) REFERENCES products(id),
    quantity NUMBER(10) NOT NULL,
    total_price NUMBER(10,2) NOT NULL,
    status VARCHAR2(20) DEFAULT 'pending',
    created_at DATE DEFAULT SYSDATE
);

CREATE SEQUENCE orders_seq START WITH 1 INCREMENT BY 1;

-- 插入用户数据
INSERT INTO users (id, username, email, password_hash) VALUES (users_seq.NEXTVAL, 'alice', 'alice@example.com', 'hash123');
INSERT INTO users (id, username, email, password_hash) VALUES (users_seq.NEXTVAL, 'bob', 'bob@example.com', 'hash456');
INSERT INTO users (id, username, email, password_hash) VALUES (users_seq.NEXTVAL, 'charlie', 'charlie@example.com', 'hash789');
INSERT INTO users (id, username, email, password_hash) VALUES (users_seq.NEXTVAL, 'dave', 'dave@example.com', 'hashabc');
INSERT INTO users (id, username, email, password_hash) VALUES (users_seq.NEXTVAL, 'eve', 'eve@example.com', 'hashdef');

-- 插入产品数据
INSERT INTO products (id, name, description, price, stock) VALUES (products_seq.NEXTVAL, 'Laptop Pro', '高性能笔记本电脑', 5999.99, 50);
INSERT INTO products (id, name, description, price, stock) VALUES (products_seq.NEXTVAL, 'Wireless Mouse', '无线鼠标', 99.99, 200);
INSERT INTO products (id, name, description, price, stock) VALUES (products_seq.NEXTVAL, 'USB-C Hub', 'USB-C 扩展坞', 199.99, 100);
INSERT INTO products (id, name, description, price, stock) VALUES (products_seq.NEXTVAL, 'Mechanical Keyboard', '机械键盘', 399.99, 80);
INSERT INTO products (id, name, description, price, stock) VALUES (products_seq.NEXTVAL, 'Monitor 27"', '27寸显示器', 1999.99, 30);

-- 插入订单数据
INSERT INTO orders (id, user_id, product_id, quantity, total_price, status) VALUES (orders_seq.NEXTVAL, 1, 1, 1, 5999.99, 'completed');
INSERT INTO orders (id, user_id, product_id, quantity, total_price, status) VALUES (orders_seq.NEXTVAL, 1, 2, 2, 199.98, 'completed');
INSERT INTO orders (id, user_id, product_id, quantity, total_price, status) VALUES (orders_seq.NEXTVAL, 2, 3, 1, 199.99, 'shipped');
INSERT INTO orders (id, user_id, product_id, quantity, total_price, status) VALUES (orders_seq.NEXTVAL, 3, 4, 1, 399.99, 'pending');
INSERT INTO orders (id, user_id, product_id, quantity, total_price, status) VALUES (orders_seq.NEXTVAL, 4, 5, 2, 3999.98, 'processing');

COMMIT;

-- 验证数据
SELECT 'Users: ' || COUNT(*) FROM users;
SELECT 'Products: ' || COUNT(*) FROM products;
SELECT 'Orders: ' || COUNT(*) FROM orders;

EXIT;
`;

  // 将 SQL 写入临时文件，然后在容器内执行
  const cmd = `
cat > /tmp/oracle_testdata.sql << 'SQLEOF'
${sql}
SQLEOF

echo "SQL 文件已创建"
echo ""

echo "执行初始化 SQL..."
docker exec -i oracle-xe bash -c 'source /u01/app/oracle/product/11.2.0/xe/bin/oracle_env.sh && sqlplus -S system/oracle@xe' < /tmp/oracle_testdata.sql

echo ""
echo "=== 验证表数据 ==="
docker exec -i oracle-xe bash -c 'source /u01/app/oracle/product/11.2.0/xe/bin/oracle_env.sh && sqlplus -S sshecho/sshecho123@xe <<EOF
SELECT table_name FROM user_tables ORDER BY table_name;
SELECT COUNT(*) as user_count FROM users;
SELECT COUNT(*) as product_count FROM products;
SELECT COUNT(*) as order_count FROM orders;
EXIT;
EOF'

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
        console.log('✓ Oracle 测试数据初始化完成');
      } else {
        console.log(`✗ 初始化失败，退出码 ${code}`);
      }
      conn.end();
    });
  });
}).connect({ host: HOST, username: USER, password: PASS });
