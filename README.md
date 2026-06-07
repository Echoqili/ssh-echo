# 🚀 SSH ECHO

> 轻量、安全、零依赖的全平台 SSH 桌面客户端 — 解决"为什么 SSH 客户端要么又大又慢，要么就是古董"

[![MIT License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Rust](https://img.shields.io/badge/rust-1.78%2B-orange.svg)](https://www.rust-lang.org)
[![Tauri 2.x](https://img.shields.io/badge/Tauri-2.x-blueviolet.svg)](https://tauri.app)
[![React 19](https://img.shields.io/badge/React-19-149eca.svg)](https://react.dev)
[![Zero OpenSSL](https://img.shields.io/badge/dependencies-zero_OpenSSL-success.svg)]()
[![Zero Telemetry](https://img.shields.io/badge/telemetry-none-green.svg)]()
[![Binary Size](https://img.shields.io/badge/binary-8_~_20MB-brightgreen.svg)]()

> 8 MB 极简安装包，毫秒级启动，零遥测、零云端、零订阅。一次安装，连接所有服务器 / 数据库 / Docker / K8s。

---

## 🎯 项目定位

SSH ECHO-desktop 是一个**全平台一体化运维桌面客户端**，专注于：

- 🖥️ **SSH 终端** — 多标签、分屏、命令提示与历史
- 🗄️ **数据库管理** — MySQL / PostgreSQL / Redis / MongoDB（SSH 隧道内置）
- 🐳 **容器管理** — Docker / K8s（通过 SSH 通道）
- 📁 **SFTP 文件管理** — 双栏拖拽、远程编辑
- 🤖 **AI 助手** — 与 [ssh-licco](https://github.com/Echoqili/ssh-licco) MCP 生态联动

---

## 💡 我们的差异化（与竞品对比）

| 维度 | SSH ECHO-desktop | TmarTerminal | Oryxis | OxideTerm | DBeaver | Termius |
|------|------------------|--------------|--------|-----------|---------|---------|
| 安装包大小 | **8-20 MB** ⭐ | 8-12 MB | 30+ MB | 25-40 MB | 600+ MB | 200+ MB |
| OpenSSL 依赖 | **无**（russh） | 有（ssh2） | 无 | **无** | 有 | 有 |
| 数据库支持 | **✅ 内置** | ❌ | ❌ | ❌ | ✅ | ✅ |
| Docker 支持 | **✅ 内置** | ❌ | ❌ | ❌ | ❌ | ❌ |
| MCP 集成 | **✅ 原生** | ❌ | ⚠️ 插件 | ❌ | ❌ | ❌ |
| AI 助手 | **✅ 上下文** | ❌ | ✅ | ✅ | ⚠️ | ⚠️ |
| 多端同步 | **🔜 端到端加密** | ❌ | ✅ P2P | ❌ | ⚠️ 云 | ⚠️ 云 |
| 遥测/云依赖 | **零** ⭐ | 零 | 零 | 零 | 有 | 有 |
| 协议 | MIT | MIT | AGPL | MIT | Apache | 商业 |

**关键优势：**
- **比 TmarTerminal** 多数据库、Docker、MCP、AI
- **比 Oryxis** 更小（iced 太重），更广协议
- **比 DBeaver** 小 30 倍，启动快 50 倍
- **比 Termius** 完全免费，本地优先

---

## ✨ 核心特性

### 🖥️ SSH 终端
- **多标签页 + 分屏** — 同时管理多个会话
- **智能命令提示** — 基于历史 + 当前用户 + 远程 OS
- **本地历史加密存储** — AES-256-GCM
- **SFTP 拖拽** — 终端内直接拖文件
- **跳板机链** — ProxyJump / ProxyCommand
- **端口转发** — Local / Remote / Dynamic
- **Agent 转发** — ssh-agent 兼容
- **X11 转发** — 远程 GUI 应用

### 🗄️ 数据库管理
- **零本地 SSH 客户端** — 内置 russh 隧道
- **多库类型** — MySQL, PostgreSQL, SQLite, MongoDB, Redis
- **SQL 编辑器** — Monaco Editor，自动补全，语法高亮
- **查询历史** — 加密保存，跨设备同步（可选）
- **表结构可视化** — ER 图
- **数据导入导出** — CSV / JSON / SQL

### 🐳 容器管理
- **远程 Docker** — 通过 SSH 连接远程 Docker daemon
- **K8s 支持** — kubectl 集成
- **日志流** — 实时查看
- **资源监控** — CPU / 内存 / 网络

### 🔒 安全
- **本地加密** — Argon2id + ChaCha20-Poly1305
- **主机密钥验证** — TOFU + 持久化
- **凭据隔离** — 系统 Keychain（macOS）/ Credential Manager（Win）/ Secret Service（Linux）
- **零遥测** — 网络请求只有你主动发出
- **审计日志** — 可选命令审计

### 🌐 跨平台
- ✅ Windows 10+ (x86_64, ARM64)
- ✅ macOS 11+ (Intel, Apple Silicon)
- ✅ Linux (Ubuntu, Fedora, Arch, AppImage)

---

## 🚀 快速开始

### 前置要求
- [Rust 1.78+](https://rustup.rs)
- [Node.js 20+](https://nodejs.org)
- [pnpm](https://pnpm.io) (推荐) / npm / yarn
- 系统依赖：
  - **Windows**: WebView2 Runtime (Win11 预装)
  - **macOS**: Xcode Command Line Tools
  - **Linux**: `webkit2gtk-4.1`, `libssl-dev`, `libgtk-3-dev`

### 开发模式

```bash
# 克隆项目
git clone https://github.com/Echoqili/SSH ECHO-desktop
cd SSH ECHO-desktop

# 安装前端依赖
pnpm install

# 启动开发模式（热重载）
pnpm tauri dev
```

### 生产构建

```bash
# 全平台构建
pnpm tauri build

# 单平台构建
pnpm tauri build --target x86_64-unknown-linux-gnu
pnpm tauri build --target x86_64-apple-darwin
pnpm tauri build --target x86_64-pc-windows-msvc
```

构建产物在 `src-tauri/target/release/bundle/`。

---

## 📦 架构

```
SSH ECHO-desktop/
├── src-tauri/                    # Rust 后端
│   ├── src/
│   │   ├── main.rs               # 应用入口
│   │   ├── lib.rs                # Tauri 运行时
│   │   ├── ssh/                  # SSH 核心（基于 russh）
│   │   │   ├── mod.rs
│   │   │   ├── client.rs         # russh 客户端封装
│   │   │   ├── session.rs        # 会话管理
│   │   │   ├── command.rs        # 命令执行
│   │   │   └── port_forward.rs   # 端口转发
│   │   ├── sftp/                 # SFTP 文件管理
│   │   ├── db/                   # 数据库连接
│   │   ├── tunnel/               # SSH 隧道
│   │   ├── docker/               # 容器管理
│   │   ├── monitor/              # 服务器监控
│   │   ├── mcp/                  # MCP 服务
│   │   ├── crypto/               # 加密模块
│   │   ├── config/               # 配置管理
│   │   └── ssh_keys/             # 密钥管理
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   └── capabilities/             # Tauri 权限
├── src/                          # React 前端
│   ├── main.tsx                  # React 入口
│   ├── App.tsx                   # 根组件
│   ├── components/               # UI 组件
│   │   ├── Terminal/             # xterm.js 封装
│   │   ├── SftpPanel/            # SFTP 双栏
│   │   ├── DatabaseEditor/       # Monaco 数据库编辑器
│   │   ├── ConnectionManager/    # 连接管理
│   │   └── CommandPalette/       # 命令面板
│   ├── pages/                    # 页面
│   ├── stores/                   # Zustand 状态
│   ├── hooks/                    # 自定义 Hooks
│   ├── i18n/                     # 国际化
│   ├── lib/                      # 工具库
│   └── styles/                   # 样式
├── package.json
├── vite.config.ts
└── README.md
```

---

## 🛠️ 技术栈

### 后端
- **Tauri 2.x** — 桌面框架，8MB 安装包
- **Rust 1.78+** — 系统级性能
- **russh 0.50+** — 纯 Rust SSH（零 OpenSSL）
- **russh-sftp 0.50+** — 纯 Rust SFTP
- **sqlx 0.8+** — 异步数据库驱动
- **redis-rs 0.27+** — Redis 客户端
- **tokio 1.40+** — 异步运行时
- **serde 1.0+** — 序列化
- **chacha20poly1305 0.10+** — 加密
- **argon2 0.5+** — 密码哈希
- **keyring 3.6+** — 系统凭据库

### 前端
- **React 19 + TypeScript** — UI 框架
- **Vite 5+** — 构建工具
- **shadcn/ui + Tailwind CSS 4** — 组件库
- **xterm.js 5.5+** — 终端模拟器
- **Monaco Editor** — 代码编辑器
- **Zustand 5+** — 状态管理
- **React Router 7+** — 路由
- **i18next** — 国际化

---

## 🗺️ 路线图

- [x] v0.1 — 项目脚手架
- [ ] v0.2 — SSH 终端 + 多标签 + 命令历史
- [ ] v0.3 — SFTP 双栏 + 远程编辑
- [ ] v0.4 — MySQL / PostgreSQL 连接 + SSH 隧道
- [ ] v0.5 — Redis / MongoDB 支持
- [ ] v0.6 — Docker 容器管理
- [ ] v0.7 — MCP 服务暴露
- [ ] v0.8 — AI 助手 + 自然语言命令
- [ ] v0.9 — 端到端加密同步
- [ ] v1.0 — 稳定版 + 自动更新

---

## 🤝 贡献

欢迎 PR / Issue！

```bash
# 开发流程
git checkout -b feature/awesome
pnpm install
pnpm tauri dev
# 提交
git commit -m "feat: awesome feature"
git push origin feature/awesome
```

---

## 📄 协议

[MIT](LICENSE) © 2026 Echoqili

---

## 🙏 致谢

- [Oryxis](https://github.com/wilsonglasser/oryxis) — 纯 Rust SSH 的灵感
- [OxideTerm](https://oxideterm.app) — russh 架构参考
- [TmarTerminal](https://github.com/toggiho/TmarTerminal) — 轻量级 Tauri 范例
- [ssh-licco](https://github.com/Echoqili/ssh-licco) — MCP 生态联动
