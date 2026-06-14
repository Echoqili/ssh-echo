# GitHub Rust 开源项目调研报告

> 调研日期：2026-06-06
> 调研目标：GitHub 上与 SSH Echo 同类型的纯 SSH 终端类和数据库 + SSH 隧道类的 Rust 开源项目

---

## 目录

- [一、当前项目概况：SSH Echo](#一当前项目概况ssh-echo)
- [二、纯 SSH 终端类 Rust 项目](#二纯-ssh-终端类-rust-项目)
  - [1. Oryxis](#1-oryxis)
  - [2. Purple (purple-ssh)](#2-purple-purple-ssh)
  - [3. TmarTerminal](#3-tmarterminal)
  - [4. TermiRs](#4-termirs)
  - [5. OmnySSH](#5-omnyssh)
  - [6. ESSH](#6-essh)
  - [7. 其他 Rust SSH 项目](#7-其他-rust-ssh-项目)
- [三、数据库 + SSH 隧道类 Rust 项目](#三数据库--ssh-隧道类-rust-项目)
  - [1. BaseMaster](#1-basemaster)
  - [2. DataZen](#2-datazen)
  - [3. DBCrust](#3-dbcrust)
  - [4. QueryDen](#4-queryden)
  - [5. MQLens](#5-mqlens)
  - [6. VeloxDB](#6-veloxdb)
  - [7. DBView](#7-dbview)
- [四、综合对比矩阵](#四综合对比矩阵)
  - [4.1 纯 SSH 终端类](#41-纯-ssh-终端类)
  - [4.2 数据库 + SSH 隧道类](#42-数据库--ssh-隧道类)
- [五、关键发现与建议](#五关键发现与建议)

---

## 一、当前项目概况：SSH Echo

| 维度 | 详情 |
|------|------|
| **仓库** | [Echoqili/ssh-echo](https://github.com/Echoqili/ssh-echo) |
| **技术栈** | Tauri 2.x + Rust + React 19 + xterm.js |
| **SSH 库** | russh（纯 Rust，零 OpenSSL 依赖） |
| **定位** | 全平台一体化运维桌面客户端 |
| **核心功能** | 当前可用：SSH 终端、密码/公钥/SSH Agent 认证、覆盖 SSH/SFTP/数据库的结构化活动日志、手动终端录制/回放/删除/JSON 与 asciicast 导出、SFTP 浏览/上传下载/远程文本编辑、MySQL/MariaDB 数据库连接（可走 SSH 隧道，支持查询取消）、凭据加密、TOFU known_hosts 持久化；路线图：Docker/K8s、MCP、AI 助手、更多数据库类型 |
| **安装包大小** | 8-20 MB |
| **许可** | MIT |
| **当前状态** | 开发中（核心 SSH/数据库/SFTP 文件管理与文本编辑能力可用，SSH Agent 认证、结构化审计日志、终端录制回放/删除/asciicast 导出和 MySQL 查询取消已接入；容器/MCP/AI 仍在路线图中） |

**架构视图**：

```
ssh-echo/
├── src-tauri/          # Rust 后端（Tauri 2.x）
│   ├── ssh/            # russh SSH 核心
│   ├── sftp/           # SFTP 浏览与后端读写命令
│   ├── db/             # 数据库连接
│   ├── tunnel/         # SSH 隧道
│   ├── docker/         # 容器管理（进行中）
│   ├── mcp/            # MCP 服务（进行中）
│   └── crypto/         # 加密模块
├── src/                # React 前端
│   ├── Terminal/       # xterm.js 封装
│   ├── SftpPanel/      # SFTP 浏览/文本编辑界面
│   ├── DatabaseEditor/ # 数据库编辑器
│   └── ConnectionManager/
└── package.json
```

---

## 二、纯 SSH 终端类 Rust 项目

### 1. Oryxis

| 维度 | 详情 |
|------|------|
| **地址** | [wilsonglasser/oryxis](https://github.com/wilsonglasser/oryxis) |
| **Stars** | 高（社区活跃） |
| **技术栈** | Iced + wgpu（纯 Rust 原生 GUI） |
| **SSH 库** | russh |
| **安装包** | 约 30-40 MB（iced 较重） |
| **许可** | AGPL-3.0 |
| **平台** | Windows / macOS / Linux |

**核心功能**：

- 多标签 SSH 终端，全 SSH pipeline（SOCKS4/5、HTTP CONNECT、ProxyJump、Agent 转发）
- SFTP 双栏浏览器（拖拽上传、批量传输）
- AI 聊天助手（Anthropic / OpenAI / Gemini）
- MCP Server（暴露 SSH 主机给 AI 代理）
- P2P 加密同步（QUIC / mDNS）
- 加密凭据库（Argon2id + ChaCha20-Poly1305）
- 11 语言国际化，13 个主题
- AWS 云账户发现（EC2/ECS）
- 会话录制（加密保险库存储）
- 插件子系统（Ed25519 签名 + 按需下载）

**与 SSH Echo 对比**：

Oryxis 是目前功能最完善、最成熟的纯 Rust SSH 客户端，也是 SSH Echo 的灵感来源之一。

| 对比维度 | SSH Echo 优势 | Oryxis 优势 |
|----------|--------------|-------------|
| 功能覆盖 | 终端 + SFTP 文件管理/文本编辑 + 基础数据库一体化，容器/MCP/AI 在路线图中 | P2P 同步更成熟 |
| 许可 | MIT（更宽松） | AGPL |
| 安装包 | 8-20MB | 30-40MB |
| 云集成 | 无 | AWS EC2/ECS |
| 插件系统 | 无 | Ed25519 签名插件子系统 |
| 国际化 | 有 | 11 语言 + RTL |

---

### 2. Purple (purple-ssh)

| 维度 | 详情 |
|------|------|
| **地址** | [erickochen/purple](https://github.com/erickochen/purple) |
| **Stars** | 高（非常活跃，5000+ tests） |
| **技术栈** | Ratatui TUI |
| **SSH 库** | russh |
| **许可** | MIT |
| **平台** | macOS / Linux |

**核心功能**：

- 模糊搜索 + 频率排序搜索 SSH 主机
- 16 个云提供商同步（AWS、Azure、GCP、Hetzner、Proxmox 等）
- Docker/Podman 容器管理（通过 SSH，无需远程 agent）
- SFTP 双栏文件浏览器
- 多主机批量命令执行（带参数模板）
- 端口转发管理（Local / Remote / Dynamic）
- MCP 服务器（AI 代理集成）
- 密码自动检索（OS Keychain / 1Password / Bitwarden / Vault）
- SSH 短证书签名（HashiCorp Vault）
- 隧道实时监控（吞吐量、通道数）

**差异化**：

Purple 是终端 TUI 工具，不是桌面 GUI。它与 Echo 直接竞争的领域是容器管理 + MCP 集成。Purple 的云提供商同步（16 家）是行业最强，但对普通用户来说 macOS/Linux only 是局限。

---

### 3. TmarTerminal

| 维度 | 详情 |
|------|------|
| **地址** | [toggiho/TmarTerminal](https://github.com/toggiho/TmarTerminal) |
| **Stars** | 中等 |
| **技术栈** | Tauri 2.x + React + xterm.js（与 Echo 架构相同） |
| **SSH 库** | ssh2（依赖 OpenSSL） |
| **安装包** | 8-12 MB |
| **许可** | MIT |
| **平台** | Windows 为主 |

**核心功能**：

- 多标签 + 分屏终端
- SFTP 文件传输（与 SSH 同通道）
- ~/.ssh/config 导入
- 实时 RTT Ping（状态栏显示）
- 配置主题 + 快捷键
- 本地 PowerShell 进程

**与 SSH Echo 对比**：

TmarTerminal 是与 Echo 架构最接近的项目（Tauri + React + xterm.js），是极好的架构参考。但功能远不如 Echo 丰富——无数据库、无 Docker、无 AI、无 MCP。使用 ssh2 而非 russh 意味着有 OpenSSL 依赖。

---

### 4. TermiRs

| 维度 | 详情 |
|------|------|
| **地址** | [caelansar/termirs](https://github.com/caelansar/termirs) |
| **Stars** | 较低 |
| **技术栈** | Ratatui TUI |
| **SSH 库** | russh |
| **许可** | 开源 |
| **平台** | macOS / Linux / Windows |

**核心功能**：

- 异步 SSH 连接（russh）
- 支持密码/公钥/键盘交互认证
- ~/.ssh/config 导入（Ctrl+L）
- 加密密码存储（AES-256-GCM）
- 端口转发（Local/Remote）带自动状态跟踪
- SFTP 文件管理器（双栏，剪贴板复制/粘贴）
- 全 VT100 终端仿真（颜色、滚回）
- 连接搜索和过滤

**特点**：

代码结构清晰，使用 russh 的实现方式值得参考。功能处于基础阶段但完整度较好。

---

### 5. OmnySSH

| 维度 | 详情 |
|------|------|
| **地址** | [timhartmann7/omnyssh](https://github.com/timhartmann7/omnyssh) |
| **Stars** | 较低 |
| **技术栈** | Ratatui TUI |
| **SSH 库** | russh + portable-pty |
| **许可** | 开源 |
| **平台** | 跨平台 |

**核心功能**：

- 实时仪表盘（CPU / RAM / Disk 监控，颜色编码）
- 命令片段管理 + 广播执行
- 多标签 + 分屏视图
- 可视化 SFTP 管理器（进度条、多选）
- 服务器卡片（live 指标）

**特点**：

强调可视化监控面板，以 "dashboard" 为核心的 SSH 管理工具。

---

### 6. ESSH

| 维度 | 详情 |
|------|------|
| **地址** | crate: [essh](https://crates.io/crates/essh) |
| **Stars** | 较低 |
| **技术栈** | Ratatui TUI |
| **SSH 库** | russh |
| **许可** | 开源 |

**核心功能**：

- 并发 9 个 SSH 会话 + Alt+数字快速切换
- 实时远程监控（htop：CPU 折线图、内存条、磁盘、网络 I/O）
- 连接诊断（RTT/吞吐量/丢包/5 级质量评分）
- 舰队管理（标签分组、批量命令、并行 fan-out）
- 会话录制（asciicast v2 格式，可回放 0.25x-16x）
- 审计日志（结构化 JSON）
- 自动重连（指数退避 2s→30s）
- 跳板机/ProxyJump
- 端口转发
- 文件传输（Alt+f 双栏浏览器）
- 后台通知（正则匹配告警）

**特点**：

ESSH 是企业级功能最丰富的 TUI SSH 客户端，尤其是实时监控、诊断和审计日志体系值得 Echo 参考。

---

### 7. 其他 Rust SSH 项目

| 项目 | 地址 | 说明 |
|------|------|------|
| **sshx** | [ekzhang/sshx](https://github.com/ekzhang/sshx) | 基于 Web 的协作式终端共享，非传统 SSH 客户端，但 Rust 实现参考价值高 |
| **bssh** | [ozankasikci/bssh](https://github.com/ozankasikci/bssh) | SSH 文件浏览器 TUI，vim 风格导航，极简 |
| **putty (Rust)** | [ryankopf/putty](https://github.com/ryankopf/putty) | 极简 SSH 主机选择器 TUI，456 行代码 |
| **edgessh** | [ratazzi/edgessh](https://github.com/ratazzi/edgessh) | 基于 russh WASM + Cloudflare DO 的浏览器 SSH，创新方案 |
| **SSHUI** | [KodeurKubik/SSHUI](https://github.com/KodeurKubik/SSHUI) | 框架级：用 Ratatui 构建运行在 SSH 上的 TUI 应用 |

---

## 三、数据库 + SSH 隧道类 Rust 项目

### 1. BaseMaster

| 维度 | 详情 |
|------|------|
| **地址** | [wilsonglasser/basemaster](https://github.com/wilsonglasser/basemaster) |
| **作者** | 与 Oryxis 同一作者（Wilson Glasser） |
| **技术栈** | Tauri 2 + Rust |
| **数据库** | MySQL / MariaDB / PostgreSQL / SQLite（SQLCipher） |
| **SSH 隧道** | 内置，支持多跳跳板机 + TOFU 主机密钥验证 |
| **许可** | MIT |
| **安装包** | < 100MB（原生二进制） |
| **平台** | Windows / macOS / Linux |

**核心功能**：

- 多环境数据克隆（prod → local，含 FK 处理、DDL 翻译、并行传输）
- 动态 SQL 转储（选表、过滤、结构/数据分离、zip 压缩）
- 批量编辑网格（多单元格填充、CSV 粘贴、Ctrl+S 提交）
- CodeMirror 6 SQL 编辑器（schema 感知自动补全）
- Docker 自动发现（含 WSL 容器）
- EXPLAIN 可视化（网格/树/火焰图/JSON 原始数据）
- AI 助手 + MCP 服务器（12 个提供商）
- 连接导入（DBeaver / HeidiSQL / DataGrip / Navicat）
- 凭据加密（OS Keyring）+ 零遥测
- 安全的 SSH：多跳跳板机链、HTTP CONNECT 代理、TLS、TOFU known_hosts
- 查询取消（服务端 `KILL QUERY` / `pg_cancel_backend`）

**与 SSH Echo 对比**：

BaseMaster 是 Echo 在数据库管理部分的最直接竞品，且由 Oryxis 作者维护。

| 对比维度 | SSH Echo | BaseMaster |
|----------|----------|------------|
| 数据库功能深度 | 基础 | 深入（克隆、转储、EXPLAIN、导入） |
| 数据库类型 | PG/MySQL/Redis/MongoDB | PG/MySQL/MariaDB/SQLite |
| 容器管理 | Docker + K8s | 无 |
| SSH 终端 | 有 | 无 |
| 多跳 SSH | 计划中 | 已实现 |
| 连接导入 | 无 | DBeaver/Heidi/DataGrip/Navicat |
| 安装包 | 8-20MB | <100MB |

---

### 2. DataZen

| 维度 | 详情 |
|------|------|
| **地址** | [flyxl/datazen](https://github.com/flyxl/datazen) |
| **Stars** | 较低（早期项目 v0.0.3） |
| **技术栈** | Tauri 2 + React + CodeMirror 6（与 Echo 架构相同） |
| **数据库** | PostgreSQL / MySQL / SQLite / Redis |
| **SSH 隧道** | 内置（russh），无需本地 ssh 二进制 |
| **许可** | MIT |
| **安装包** | < 10 MB |
| **平台** | macOS / Windows / Linux |

**核心功能**：

- 多窗口工作流
- SQL 编辑器（CodeMirror 6，表/列自动补全）
- 大数据集虚拟滚动
- SQL/CSV/JSON 导入导出
- PG ↔ MySQL 异构数据同步
- Redis 键浏览器
- 凭据本地加密（AES-256-GCM）
- 深色主题 / 中英文 UI

**与 SSH Echo 对比**：

DataZen 架构与 Echo 高度一致（Tauri 2 + React + russh），是最佳的架构参考。虽然功能不及 Echo 全面，但数据库功能更深（异构同步、虚拟滚动、Redis 浏览器）。

---

### 3. DBCrust

| 维度 | 详情 |
|------|------|
| **地址** | [clement-tourriere/dbcrust](https://github.com/clement-tourriere/dbcrust) |
| **技术栈** | Rust CLI + Tauri GUI（前端 Bun/Vite） |
| **数据库** | PostgreSQL / MySQL / SQLite / ClickHouse / MongoDB / Elasticsearch / Parquet / CSV / JSON |
| **SSH 隧道** | 内置 |
| **许可** | MIT |

**核心功能**：

- 50+ 反斜杠命令的 REPL CLI
- Tauri 桌面 GUI（CodeMirror SQL 编辑器）
- HashiCorp Vault 动态凭据集成
- Docker 容器自动发现
- EXPLAIN 可视化（文本 + TUI）
- Django ORM 分析器 + N+1 检测
- Python API 绑定

**特点**：

Rust 核心 + Python 生态（Django 开发者目标用户），既是 CLI 又是 GUI。PIP 可安装。数据库类型支持最广。

---

### 4. QueryDen

| 维度 | 详情 |
|------|------|
| **地址** | [openidle-dev/queryden](https://github.com/openidle-dev/queryden) |
| **技术栈** | Rust 桌面应用 |
| **数据库** | PostgreSQL / MySQL / SQLite / CockroachDB / Supabase |
| **SSH 隧道** | 内置 |
| **许可** | 开源 |
| **平台** | 跨平台 |

**特点**：

多数据库桌面管理器，SSH 隧道内置，加密保险库 + 机器锁存储。2026 年 5 月创建的新项目。

---

### 5. MQLens

| 维度 | 详情 |
|------|------|
| **地址** | [mqlens/mqlens-mongodb](https://github.com/mqlens/mqlens-mongodb) |
| **Stars** | 较高 |
| **技术栈** | Tauri + Rust + React |
| **数据库** | MongoDB 专用 |
| **SSH 隧道** | 内置 + SOCKS5 代理 |
| **许可** | Apache-2.0 |
| **平台** | macOS / Windows / Linux |

**核心功能**：

- 所有 MongoDB 认证方式（SCRAM / X.509 / AWS IAM / GSSAPI / LDAP）
- SSH 隧道 + SOCKS5 代理
- 聚合管道 EXPLAIN 可视化
- GridFS 支持
- 嵌入式 mongosh
- 凭据加密（Argon2id + AES-256-GCM）
- 零遥测，AI 查询助手（BYO API Key）
- 分层连接错误（parse→DNS→connect→ping）

**参考价值**：

MQLens 的 SSH 隧道架构（特别是 SOCKS5 代理实现）值得 Echo 参考。凭据加密体系（Argon2id + AES-256-GCM）非常成熟。

---

### 6. VeloxDB

| 维度 | 详情 |
|------|------|
| **地址** | [abeni16/veloxdb](https://github.com/abeni16/veloxdb) |
| **技术栈** | Tauri + Rust |
| **数据库** | PostgreSQL 专用 |
| **SSH 隧道** | 内置 |
| **许可** | MIT |
| **安装包** | ~6 MB |
| **启动时间** | < 1 秒 |

**核心功能**：

- 视觉 ER 图设计器（拖拽建表、可视化 FK 关系、迁移生成）
- 智能 SQL 自动补全（schema 感知）
- 凭据加密（macOS Keychain）
- SSH 隧道 + SSL/TLS
- 零遥测
- 持久连接（不中断）

**特点**：

PostgreSQL 专用，安装包极小（6MB），启动极快（< 1s）。ER 图设计器是独特的卖点。

---

### 7. DBView

| 维度 | 详情 |
|------|------|
| **地址** | [dbview.io](https://www.dbview.io/) |
| **技术栈** | Tauri 2 + Rust |
| **数据库** | MySQL / PostgreSQL / SQLite |
| **SSH 隧道** | 内置（密码/密钥/口令：RSA/Ed25519/ECDSA） |
| **许可** | 免费（核心功能），部分功能闭源 |
| **平台** | macOS（Apple Silicon），Intel/Windows/Linux 计划中 |

**参考价值**：

虽然闭源，但作为 Tauri 2 数据库客户端，其支持 SSH 隧道 + 多种密钥格式的方案值得功能设计参考。

---

## 四、综合对比矩阵

### 4.1 纯 SSH 终端类

| 维度 | SSH Echo | Oryxis | Purple | TmarTerminal | TermiRs | ESSH | OmnySSH |
|------|----------|--------|--------|-------------|---------|------|---------|
| 架构 | Tauri + React | Iced + wgpu | TUI (Ratatui) | Tauri + React | TUI (Ratatui) | TUI (Ratatui) | TUI (Ratatui) |
| SSH 库 | **russh** | russh | russh | ssh2 | russh | russh | russh |
| 零 OpenSSL | **是** | 是 | 是 | 否 | 是 | 是 | 是 |
| GUI/TUI | **GUI** | GUI | TUI | GUI | TUI | TUI | TUI |
| 数据库管理 | **有** | 无 | 无 | 无 | 无 | 无 | 无 |
| 容器管理 | 进行中 | 无 | 有 | 无 | 无 | 无 | 无 |
| SFTP | 浏览、上传/下载、文本编辑可用 | 有 | 有 | 有 | 有 | 有 | 有 |
| MCP 集成 | 进行中 | 有 | 有 | 无 | 无 | 无 | 无 |
| AI 助手 | 路线图 | 有 | 无 | 无 | 无 | 无 | 无 |
| 云同步 | 计划中 | P2P (QUIC) | 16 云厂商 | 无 | 无 | 无 | 无 |
| 端口转发 | 有 | 有 | 有 | 无 | 有 | 有 | 无 |
| 跳板机 | 有 | 有 | 有 | 无 | 无 | 有 | 无 |
| 会话录制 | 无 | 有 | 无 | 无 | 无 | 有 (asciicast) | 无 |
| 远程监控 | 无 | 无 | 无 | 有 (Ping) | 无 | 有 (htop) | 有 |
| 插件系统 | 无 | 有 | 无 | 无 | 无 | 无 | 无 |
| 许可 | **MIT** | AGPL | MIT | MIT | 开源 | 开源 | 开源 |
| 安装包 | **8-20MB** | 30-40MB | 单二进制 | 8-12MB | 单二进制 | 单二进制 | 单二进制 |

### 4.2 数据库 + SSH 隧道类

| 维度 | SSH Echo | BaseMaster | DataZen | DBCrust | QueryDen | MQLens | VeloxDB |
|------|----------|-----------|---------|---------|----------|--------|---------|
| 架构 | **Tauri+React** | Tauri | Tauri+React | Tauri+CLI | Rust 桌面 | Tauri+React | Tauri |
| 数据库类型 | **MySQL/MariaDB 当前可用；PG/Redis/Mongo 在路线图中** | PG/MySQL/Maria/SQLite | PG/MySQL/SQLite/Redis | 6+种 + 文件 | 5种 | MongoDB | PostgreSQL |
| SSH 隧道 | **内置 (russh)** | 内置（多跳） | 内置 (russh) | 内置 | 内置 | 内置+SOCKS5 | 内置 |
| SSH 终端 | **有** | 无 | 无 | 无 | 无 | 无 | 无 |
| 容器管理 | 进行中（Docker/K8s 路线图） | 无 | 无 | Docker 发现 | 无 | 无 | 无 |
| MCP 集成 | 进行中 | 有 | 无 | 无 | 无 | 无 | 无 |
| SQL 编辑器 | **Monaco Editor** | CodeMirror 6 | CodeMirror 6 | CodeMirror 6 | - | - | - |
| EXPLAIN 可视化 | 无 | **有 (4种视图)** | 无 | 有 | 无 | 有 (聚合) | 无 |
| 数据导入导出 | 基础 | **完整** | CSV/JSON | CSV/JSON | 无 | - | - |
| 凭据加密 | **本地加密** | OS Keyring | AES-256-GCM | 加密存储 | 加密保险库 | Argon2id+AES | Keychain |
| 多跳 SSH | 计划中 | **有** | 无 | 无 | 无 | 无 | 无 |
| 许可 | **MIT** | MIT | MIT | MIT | 开源 | Apache-2.0 | MIT |
| 安装包 | **8-20MB** | <100MB | <10MB | 单二进制 | 未知 | 小 | ~6MB |

---

## 五、关键发现与建议

### 5.1 技术趋势

1. **russh 成为行业标准**：几乎所有新 Rust SSH 项目都选择 russh 而非 ssh2。russh 提供零 OpenSSL 依赖、纯 Rust 实现、async 支持。

2. **Tauri 2 生态成熟**：Oryxis 使用 Iced（纯 Rust GUI），但 Tauri 在安装包大小（8-20MB vs 30-40MB）和开发效率上有明显优势，已成为 2025-2026 年桌面 SSH/数据库工具的主流选择。

3. **MCP 协议成标配**：Oryxis、Purple、BaseMaster 已支持或正在围绕 MCP 设计扩展；SSH Echo 将 MCP 作为路线图能力，这是 2025-2026 年 SSH 工具生态的重要趋势。

4. **数据库 + SSH 一体化**：纯 SSH 终端工具和纯数据库工具的界限正在模糊。SSH Echo 和 BaseMaster 都试图覆盖这两个领域。

5. **AI 集成深化**：嵌入 AI 聊天助手和自然语言转 SQL/命令正成为标准功能。Oryxis 的 AI 聊天 + 终端执行是很好的参考。

### 5.2 SSH Echo 的竞争优势

| 优势 | 说明 |
|------|------|
| **一体化方向明确** | 当前已把 SSH 终端、SFTP 文件管理/文本编辑、数据库连接、可取消 SQL 执行和 SSH 隧道放在同一桌面客户端内；容器管理、MCP、AI 是后续路线图，而非当前完整能力 |
| **最小安装包** | 8-20MB，远小于 Oryxis（30-40MB）和 BaseMaster（<100MB） |
| **MIT 许可** | 比 Oryxis 的 AGPL 更宽松，更适合商业集成 |
| **架构轻量** | Tauri + russh 双零 OpenSSL 依赖 |
| **跨平台** | Windows / macOS / Linux 全平台支持（Purple 仅 macOS/Linux） |

### 5.3 SSH Echo 需要关注的差距

| 差距领域 | 参考项目 | 说明 |
|----------|---------|------|
| P2P 加密同步 | **Oryxis**（QUIC + mDNS + 中继回退） | Echo 路线图中，但 Oryxis 已有成熟方案 |
| 云提供商集成 | **Purple**（16 个）、**Oryxis**（AWS） | Echo 目前无云厂商同步能力 |
| 数据库功能深度 | **BaseMaster**（克隆/转储/EXPLAIN/导入） | Echo 的数据库功能仍较基础 |
| 插件子系统 | **Oryxis**（Ed25519 签名 + 按需下载 + 沙箱执行） | Echo 暂无插件体系 |
| 主机密钥验证 | **Oryxis/BaseMaster**（TOFU + known_hosts 持久化） | Echo 已实现 TOFU known_hosts 持久化；仍需补充主机密钥轮换、冲突提示和 UI 确认流程 |
| 会话录制 | **ESSH**（asciicast v2）、**Oryxis**（加密保险库） | Echo 已有手动终端录制/回放、删除、JSON/asciicast 导出；后续仍需加密保管、脱敏和更细权限控制 |
| 连接导入 | **BaseMaster**（DBeaver/Heidi/DataGrip/Navicat） | Echo 缺少从其他客户端迁移的能力 |
| 远程监控 | **ESSH**（实时 htop 仪表盘） | Echo 的 monitor 模块尚未完善 |
| 查询取消机制 | **BaseMaster**（服务端 KILL QUERY） | Echo 已支持 MySQL `KILL QUERY` 取消；PostgreSQL/Redis/MongoDB 仍待随多数据库支持一起补齐 |

### 5.4 建议优先级

基于调研结果，建议 SSH Echo 按以下优先级补强：

1. **高优先级**：完善 SSH 核心体验（主机密钥 UI、密钥轮换/冲突处理、多跳跳板机）— 这是基础体验
2. **高优先级**：深化数据库功能（EXPLAIN 可视化、连接导入、批量编辑）— 这是核心差异点
3. **中优先级**：MCP 集成完善（参考 Oryxis 和 Purple 的实现方式）
4. **中优先级**：远程监控仪表盘（参考 ESSH 的 htop 实现）
5. **低优先级**：P2P 同步、云提供商集成、会话录制、插件系统

---

## 附录：项目链接汇总

### SSH 终端类

| 项目 | GitHub |
|------|--------|
| Oryxis | <https://github.com/wilsonglasser/oryxis> |
| Purple (purple-ssh) | <https://github.com/erickochen/purple> |
| TmarTerminal | <https://github.com/toggiho/TmarTerminal> |
| TermiRs | <https://github.com/caelansar/termirs> |
| OmnySSH | <https://github.com/timhartmann7/omnyssh> |
| sshx | <https://github.com/ekzhang/sshx> |
| bssh | <https://github.com/ozankasikci/bssh> |
| edgessh | <https://github.com/ratazzi/edgessh> |
| SSHUI | <https://github.com/KodeurKubik/SSHUI> |

### 数据库 + SSH 隧道类

| 项目 | GitHub |
|------|--------|
| BaseMaster | <https://github.com/wilsonglasser/basemaster> |
| DataZen | <https://github.com/flyxl/datazen> |
| DBCrust | <https://github.com/clement-tourriere/dbcrust> |
| QueryDen | <https://github.com/openidle-dev/queryden> |
| MQLens | <https://github.com/mqlens/mqlens-mongodb> |
| VeloxDB | <https://github.com/abeni16/veloxdb> |
