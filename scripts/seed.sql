-- 演示数据库种子数据
-- 由 scripts/db-seed.{ps1,sh} 自动灌入

CREATE DATABASE IF NOT EXISTS demo CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE demo;

-- 用户表
CREATE TABLE IF NOT EXISTS users (
  id INT PRIMARY KEY AUTO_INCREMENT,
  username VARCHAR(50) NOT NULL UNIQUE,
  email VARCHAR(100),
  role VARCHAR(20) DEFAULT 'user',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- 订单表
CREATE TABLE IF NOT EXISTS orders (
  id INT PRIMARY KEY AUTO_INCREMENT,
  user_id INT,
  amount DECIMAL(10, 2),
  status VARCHAR(20),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 商品表（额外维度）
CREATE TABLE IF NOT EXISTS products (
  id INT PRIMARY KEY AUTO_INCREMENT,
  name VARCHAR(100) NOT NULL,
  price DECIMAL(10, 2) NOT NULL,
  stock INT DEFAULT 0
) ENGINE=InnoDB;

-- 清空旧数据（幂等），先关掉外键检查避免 orders 被 users 外键约束
SET FOREIGN_KEY_CHECKS=0;
TRUNCATE TABLE orders;
TRUNCATE TABLE users;
TRUNCATE TABLE products;
SET FOREIGN_KEY_CHECKS=1;

-- 插入用户
INSERT INTO users (username, email, role) VALUES
  ('alice', 'alice@example.com', 'admin'),
  ('bob',   'bob@example.com',   'user'),
  ('carol', 'carol@example.com', 'user'),
  ('david', 'david@example.com', 'guest'),
  ('eve',   'eve@example.com',   'admin');

-- 插入订单
INSERT INTO orders (user_id, amount, status) VALUES
  (1, 1299.00, 'paid'),
  (1, 89.50,   'paid'),
  (1, 459.00,  'pending'),
  (2, 1200.00, 'refunded'),
  (2, 19.99,   'paid'),
  (3, 250.00,  'paid'),
  (4, 1999.00, 'shipped'),
  (5, 799.00,  'paid'),
  (5, 39.90,   'cancelled');

-- 插入商品
INSERT INTO products (name, price, stock) VALUES
  ('机械键盘', 599.00, 50),
  ('无线鼠标', 199.00, 200),
  ('4K 显示器', 2599.00, 20),
  ('USB-C Hub', 299.00, 100),
  ('降噪耳机', 1299.00, 35);
