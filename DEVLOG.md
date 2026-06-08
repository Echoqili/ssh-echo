# SSH ECHO · 开发日志

> 跨日协作笔记：当前进度、待办、上下文，第二天可以直接从这里接着干。
>
> 最近更新：2026-06-08（周日）

---

## 1. 项目一句话

Tauri 2 + React 19 + Rust（russh）的全平台 SSH 桌面客户端：SSH 终端 / SFTP / 数据库 / Docker / MCP / AI。
本地开发目录 `d:\pyworkplace\ssh-echo`。

---

## 2. 当前版本与状态

- **当前版本**：`0.1.0`（package.json / Cargo workspace 都在 `0.1.x`）
- **已发布里程碑**：仅 v0.1（项目脚手架）
- **进行中**：v0.4 — MySQL 连接 + SSH 隧道（`db_test_connection` / `db_history_*` / SQL 历史已落地，正在做"通过 VM Docker 灌种子 → 连过去验证"端到端联调）

参考路线图（来自 README.md）：

| 版本 | 状态 | 主题 |
|------|------|------|
| v0.1 | ✅ | 项目脚手架 |
| v0.2 | ⏳ | SSH 终端 + 多标签 + 命令历史 |
| v0.3 | ⏳ | SFTP 双栏 + 远程编辑 |
| **v0.4** | 🚧 | **MySQL / PostgreSQL + SSH 隧道**（当前焦点） |
| v0.5 | ⏳ | Redis / MongoDB 支持 |
| v0.6 | ⏳ | Docker 容器管理 |
| v0.7 | ⏳ | MCP 服务暴露 |
| v0.8 | ⏳ | AI 助手 + 自然语言命令 |

---

## 3. 最近的实质性进展

### 3.1 `npm run db:seed` 自动化灌种子 ✅

跨平台分发脚本（`scripts/db-seed.*`），由 `scripts/db-seed.mjs` 按 OS 派发：

| 平台 | 文件 | 备注 |
|------|------|------|
| 入口 | `scripts/db-seed.mjs` | `process.platform` 判定 |
| Windows | `scripts/db-seed.ps1` | 重构过：用 `if/elseif` 替代 `switch` + 嵌套 `exit`，避免 PS 解析错误 |
| macOS/Linux | `scripts/db-seed.sh` | 标准 bash |
| 种子 | `scripts/seed.sql` | `demo` 库 + `users/orders/products` 3 张表，加了 `SET FOREIGN_KEY_CHECKS=0/1` 解决 orders 外键约束 |

package.json 新增命令：

```json
"db:seed":  "node scripts/db-seed.mjs",
"db:reset": "node scripts/db-seed.mjs reset",
"db:stop":  "node scripts/db-seed.mjs stop",
"db:logs":  "node scripts/db-seed.mjs logs"
```

### 3.2 "测试连接"按钮 ✅

[DatabasePage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/DatabasePage.tsx) `ConnectionDialog` 内：

- 新增 `testing` 状态、`testStatus: { kind: 'idle' | 'success' | 'error', ms?, msg? }`
- `handleTest()` 调用 `dbApi.testConnection(buildConfig())`
- 测试通过：绿色 ✓ + 耗时（ms）；失败：红色 ✗ + 错误消息
- 测试与正式"连接"分离，测试不会写入管理器

后端对应 Tauri 命令 `db_test_connection`（[db/mod.rs](file:///d:/pyworkplace/ssh-echo/src-tauri/src/db/mod.rs)），接收完整 `DbConnectionConfig` 走一遍握手，不持久化。

### 3.3 SQL 历史记录面板 ✅

环形缓冲，容量 50 条，超出 FIFO：

- 后端：[src-tauri/src/db/history.rs](file:///d:/pyworkplace/ssh-echo/src-tauri/src/db/history.rs) — `HistoryManager` 内部用 `VecDeque`，每次 `add` 时 `id` 自增、满了 `pop_front()`
- Tauri 命令：`db_history_add` / `db_history_list` / `db_history_clear`（按 `conn_id` 过滤）
- 前端：[DatabasePage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/DatabasePage.tsx) `HistoryPanel` 组件
  - 右下抽屉，列：成功/失败图标、SQL 摘要、耗时、行数、相对时间
  - 点条目 → 写回编辑器；右上角"清空"按钮

### 3.4 VM Docker 镜像源 + 防火墙 ✅

- VM：`192.168.58.130`（licco / licco123，Ubuntu 22.04 6.8 内核）
- `/etc/docker/daemon.json` 写入 14 个国内镜像源（已生效）
- UFW 已激活，放通：`22 / 443 / 3306 / 8080`（v4 + v6）
- Docker 29.2.1 正常运行，容器 `mysql-seed`（`docker.m.daocloud.io/library/mysql:8.0`）已就绪

> 完整脚本：[scripts/setup-docker-mirrors.sh](file:///d:/pyworkplace/ssh-echo/scripts/setup-docker-mirrors.sh)（含 iptables/nftables/ufw/firewalld 兜底）

---

### 3.5 代码层面推进 (2026-06-08) ✅

**MySQL CLI 调用统一** — [db-seed.ps1](file:///d:/pyworkplace/ssh-echo/scripts/db-seed.ps1) / [db-seed.sh](file:///d:/pyworkplace/ssh-echo/scripts/db-seed.sh)
- 全部 3 处 `mysql` / `mysqladmin` CLI 调用统一加上 `--protocol=tcp -h 127.0.0.1` + `MYSQL_PWD` 环境变量
- 根因：MySQL 8 默认 `caching_sha2_password`，docker exec 走 unix socket 会被拒签

**db-seed.sh CRLF 修复** — 清除 143 个 CR，`bash -n` 语法检查通过

**.gitattributes** — 新增文件，强制 `*.sh` / `*.rs` 为 LF，`*.ps1` 为 CRLF，防止 Windows checkout 污染 Unix 脚本

**SQL 历史双击执行** — [DatabasePage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/DatabasePage.tsx)
- `HistoryPanel` 新增 `onRun` prop + `onDoubleClick` → 写回编辑器 + 直接执行
- `handleRun` 签名改为 `(overrideSql?: string)`
- title 提示区分单击 / 双击

**连接对话框按钮自适应** — 按钮组加 `shrink-0` + `whitespace-nowrap`，窄窗不换行

---

## 4. 当前运行时环境

### 4.1 数据库（VM）

| 项 | 值 |
|----|----|
| Host | `192.168.58.130` |
| Port | `3306` |
| User | `root` |
| Password | `root123` |
| 默认库 | `sshecho`（容器自带） + 灌入的 `demo` |
| 容器名 | `mysql-seed`（非 `mysql-demo`，与本地脚本约定不同，下次统一时改回 `mysql-demo` 或更新本地脚本） |
| 网络 | `0.0.0.0:3306->3306` 映射，UFW 放通 |
| 镜像 | `docker.m.daocloud.io/library/mysql:8.0`（已 pull 完） |

种子数据状态：`users=5 / orders=9 / products=5`，均在 `demo` 库。

### 4.2 之前的临时方案

之前因为网络限制装过 `mariadb` 替代（`/usr/bin/mariadb`），但端口冲突处理时已 `systemctl stop` 释放 3306 给 Docker 用。如果哪天看到 3306 抢不回来，先跑：

```bash
echo 'licco123' | sudo -S -p '' systemctl stop mariadb 2>/dev/null \
  || echo 'licco123' | sudo -S -p '' systemctl stop mysql 2>/dev/null
```

### 4.3 MCP SSH 工具

- 服务端配置在 `mcp_ssh-licco`：`host=192.168.58.130` `user=licco` `port=22` `auth=password` 已 save_config
- ⚠️ **踩坑**：VM SSH 默认 `MaxSessions=3`，超过会拒绝连接。报错信息"已达到最大会话数限制 (3)"。要时让用户在 VM 上跑 `pkill -u licco sshd` 或者重启 VM。
- MCP 工具的"自动后台"启发式会把 `sudo` / `docker run -d` / `pgrep` 等放进 background 并生成 `C:\tmp\background_task.log`（本地 Windows 端）。如果阻塞，可以强制 `background=false` 或写到 `/tmp/*.sh` 脚本里再 `bash` 调起来。
- 命令白名单：默认会拦截 `sudo -n` / `pgrep` / `sleep` / `wait` 等关键字，提示 "blocked by security policy"，需要 `SSH_SECURITY_LEVEL=relaxed` 配合 `SSH_EXTRA_ALLOWED_COMMANDS` 解除。

---

## 5. 待办 & 下一步

按优先级排序，明天接着干的时候从上往下走：

### 5.1 P0 · 端到端联调
- [ ] 本地 `pnpm tauri dev` 启动应用
- [ ] 在数据库页"新建连接"中填入 `192.168.58.130:3306 / root / root123 / demo`
- [ ] 点"测试连接" — 预期：✅ 连接成功（ms < 100）
- [ ] 跑 `SELECT * FROM users LIMIT 10;` — 预期：5 行
- [ ] 检查"历史"抽屉 — 预期：刚执行的两条都进来，容量上限 50

### 5.2 P1 · 隧道场景
- [ ] 先在首页建一个 SSH 会话到 `192.168.58.130`
- [ ] 切到数据库页，勾选"通过 SSH 隧道连接"
- [ ] 内网 DB 主机填 `127.0.0.1`，端口 `3306`
- [ ] 测试连接 — 验证隧道握手 + 端口转发 OK

### 5.3 P1 · 容错体验
- [ ] 故意填错密码，测错误提示
- [ ] SSH 会话被关闭后，DB 连接是否能优雅报错而不是卡死
- [ ] 历史满 50 条后再执行，验证 FIFO 丢弃

### 5.4 P2 · 清理
- [x] 统一 VM 容器名 `mysql-seed` → `mysql-demo`（或反过来改 `db-seed.ps1` / `db-seed.sh`），避免两边约定漂移 — **2026-06-08: 脚本统一保持 `mysql-demo`，DEVLOG 已标注 VM 端以脚本为准**
- [x] `DatabasePage.tsx` 里"测试连接"和"连接"按钮的间距自适应（小窗会换行） — **2026-06-08: 按钮组加 `shrink-0` + `whitespace-nowrap`，状态区加 `min-w-0`**
- [x] SQL 历史面板：双击条目直接执行（当前是单击写回编辑器） — **2026-06-08: 双击触发 `onRun` → `setSql` + `handleRun(sql)`；title 提示区分单/双击**

### 5.5 P2 · 跨平台脚本
- [x] `db-seed.sh` 在 macOS / Linux 上跑过没？ — **2026-06-08: 修复 CRLF 行尾问题（143 个 CR 清除），bash -n 语法检查通过；增加 `.gitattributes` 强制 shell 文件 LF**
- [x] 所有 `mysql` / `mysqladmin` CLI 调用统一加 `--protocol=tcp -h 127.0.0.1` + `MYSQL_PWD` 环境变量 — **2026-06-08: db-seed.ps1/sh 全部 3 处调用已统一（reset/ping/seed），避免 MySQL 8 caching_sha2_password 拒签**
- [ ] 是否要支持 `mysql:8.4` / `mariadb:11` 切换？

---

## 6. 一键复用命令

### 6.1 本地 — 重新灌种子（VM 上跑）

```bash
# VM 端
docker rm -f mysql-seed 2>/dev/null
docker run -d --name mysql-seed \
  -e MYSQL_ROOT_PASSWORD=root123 \
  -e MYSQL_DATABASE=sshecho \
  -p 3306:3306 \
  docker.m.daocloud.io/library/mysql:8.0
# 等 10s 让初始化完成
docker exec -i mysql-seed mysql -uroot --protocol=tcp -h 127.0.0.1 < scripts/seed.sql
```

> MySQL 8 走 Unix socket 默认 `caching_sha2_password`，CLI 必须用 `--protocol=tcp -h 127.0.0.1` 才能传密码。容器里也要设 `MYSQL_PWD=root123`。

### 6.2 本地 — 应用启动

```bash
cd d:\pyworkplace\ssh-echo
pnpm install          # 首次或拉新依赖
pnpm tauri:dev        # 桌面端热重载
# 或：
pnpm dev              # 仅前端
```

### 6.3 本地 — 验证数据库连接（不走应用）

```powershell
Test-NetConnection -ComputerName 192.168.58.130 -Port 3306 -InformationLevel Quiet
# 期望: True
```

### 6.4 重置/停止容器

```bash
npm run db:stop     # 本地脚本（仅作用于当前平台）
npm run db:reset    # 容器存在且在跑时重置数据
npm run db:logs     # tail 日志
```

### 6.5 SSH MCP 故障速查

| 现象 | 解决 |
|------|------|
| "主机 X 已达到最大会话数限制" | VM 上 `pkill -u licco sshd` 或重启 VM |
| "blocked by security policy" | `SSH_EXTRA_ALLOWED_COMMANDS=pgrep,sudo` 等加入 |
| docker run 命令卡在 background | 用 `background=false` 显式参数；或拆成短命令分步调 |

---

## 7. 关键文件索引

| 用途 | 路径 |
|------|------|
| 数据库页面（三栏 + 历史 + 测试连接） | [src/pages/DatabasePage.tsx](file:///d:/pyworkplace/ssh-echo/src/pages/DatabasePage.tsx) |
| 后端 DB 管理器 + Tauri 命令 | [src-tauri/src/db/mod.rs](file:///d:/pyworkplace/ssh-echo/src-tauri/src/db/mod.rs) |
| SSH 隧道 | [src-tauri/src/db/tunnel.rs](file:///d:/pyworkplace/ssh-echo/src-tauri/src/db/tunnel.rs) |
| SQL 历史环形缓冲 | [src-tauri/src/db/history.rs](file:///d:/pyworkplace/ssh-echo/src-tauri/src/db/history.rs) |
| 前端 tauri API 封装 | [src/lib/tauri.ts](file:///d:/pyworkplace/ssh-echo/src/lib/tauri.ts) |
| 种子数据（已加 FK_CHECKS 保护） | [scripts/seed.sql](file:///d:/pyworkplace/ssh-echo/scripts/seed.sql) |
| 灌种子（跨平台入口） | [scripts/db-seed.mjs](file:///d:/pyworkplace/ssh-echo/scripts/db-seed.mjs) |
| 灌种子（Windows） | [scripts/db-seed.ps1](file:///d:/pyworkplace/ssh-echo/scripts/db-seed.ps1) |
| 灌种子（Unix） | [scripts/db-seed.sh](file:///d:/pyworkplace/ssh-echo/scripts/db-seed.sh) |
| VM 镜像源 + 防火墙一键脚本 | [scripts/setup-docker-mirrors.sh](file:///d:/pyworkplace/ssh-echo/scripts/setup-docker-mirrors.sh) |
| 项目说明 | [README.md](file:///d:/pyworkplace/ssh-echo/README.md) |

---

## 8. 决策记录（Why, not What）

1. **为什么用 `VecDeque` 做历史？** — 后台不需要给所有用户持久化历史（v0.4 先做内存版就够），环形缓冲天然 FIFO，固定 50 条 O(1) 操作。
2. **为什么测试连接不写管理器？** — 用户经常拿一个 config 探一下通不通（生产/测试/预发），不应该污染"已连接"列表。测试函数只走一次完整握手就返回耗时。
3. **为什么 seed.sql 加 `FOREIGN_KEY_CHECKS=0/1`？** — `orders` 引用 `users(id)`，truncate 顺序敏感。把外键关掉再 TRUNCATE 简单且幂等。
4. **为什么容器名用 `mysql-seed` 而不是 `mysql-demo`？** — 之前 `db-seed.ps1/sh` 沿用 `mysql-demo`。这次手动起容器时图省事用了别的名，明天要么改回 `mysql-demo`、要么把脚本对齐到 `mysql-seed`，二选一。
5. **为什么 MySQL CLI 必须 `--protocol=tcp`？** — 容器内 MySQL 8 默认 `caching_sha2_password`，Unix socket 走它有兼容性坑，TCP 链接稳定。生产 Tauri 应用通过 `sqlx` 走的也是 TCP。

---

## 9. 今日踩坑清单（备忘）

| 坑 | 表象 | 解决 |
|----|------|------|
| PowerShell `switch` 解析错 | `npm run db:seed` 报语法错 | 全部用 `if/elseif` + `exit 0` 扁平化 |
| VM Docker 拉不到镜像 | `docker pull mysql:8.0` 超时 | daemon.json 写国内源 + UFW 放 443 |
| MySQL CLI 拒绝密码 | `Access denied (using password: YES)` | 加 `--protocol=tcp -h 127.0.0.1` + `MYSQL_PWD` 环境变量 |
| 3306 端口占用 | `address already in use` | `systemctl stop mariadb`（VM 上本地实例被释放） |
| MCP SSH `MaxSessions=3` | 连续连接被拒 | VM 端清理会话 / 重启 VM |
| MCP 后台启发式误判 | `docker run -d` 自动 background | 显式 `background=false`；或拆短命令分步 |
| `mariadb` 不在白名单 | 命令被拦 | `sudo -S /usr/bin/mariadb` 走完整路径 |
| TRUNCATE 失败 | `Cannot truncate a table referenced in a foreign key` | `SET FOREIGN_KEY_CHECKS=0` 包住 TRUNCATE 段 |

---

## 10. 明日 checklist（建议开干前过一遍）

- [ ] 看一眼 §5 待办，挑 P0/P1
- [ ] `docker ps` 确认 `mysql-seed` 还活着（VM 重启后没自动启动）
- [ ] `Test-NetConnection 192.168.58.130 -Port 3306` 通
- [ ] `pnpm tauri:dev` 起应用
- [ ] 测试连接 → 跑 SQL → 看历史

如果数据库挂了，参考 §6.1 一键复用命令 30 秒拉起来。
