# 2026-10-15 系统收尾验证

执行跨越 2026-10-15 至 2026-10-16（Asia/Shanghai）。环境：Windows / WebView2 / Rust MSVC / Node 20；真实测试机 `192.168.58.130:22`。本轮起点 `4b953e2`，批准范围见系统收尾设计。本文不保存认证凭据。

## 已执行检查

| 层次 | 结果与边界 |
| --- | --- |
| 前端 | Vitest 130/130、ESLint、TypeScript/Vite 生产构建通过；新增传输执行器 13 项、终端生命周期 6 项、会话切换传输预检 2 项 |
| 浏览器 | Playwright 57/57；模拟 IPC，仅用于界面回归 |
| Rust | 77 项通过、1 项默认忽略；基础集成 4/4；原生 Windows 钥匙串忽略项另行显式运行通过 |
| 体积门禁 | Node 4/4，覆盖缺失文件、超限、非法配置及成功情况 |
| 真实 SSH | 密码认证、命令、PTY 输入/尺寸/输出事件、重连和独立断开通过 |
| 真实文件 | 空文件、Unicode 名称、16 MiB 二进制逐字节往返、已确认偏移续传、EOF、权限拒绝、缺失父目录失败和 UUID 沙箱清理通过 |
| 并发 | 4 条真实连接同时执行 SSH 命令和 SFTP 读取，合计 538 ms；单轮结果，不是压力容量上限 |
| 稳定性 | 禁用测试 keepalive 后空闲 300 秒，随后命令、重连、PTY 和断开清理通过；不代表长期浸泡验证 |
| 密钥认证 | 临时无口令与带口令 Ed25519 私钥，经真实 Rust 后端连接、执行和重连通过；脚本退出 0 |
| 代理跳转 | 本机真实 TCP/SSH 两跳、上游存活与关闭通过；远端 Agent/跳板仍待环境 |

## 实测发现并修复

1. SFTP chmod 使用 `FileAttributes::default()` 意外携带大小 0 和 root 属主。新回归先失败，再改为仅权限字段；真实普通用户 chmod、拒绝读取及恢复权限均通过。
2. keyring 默认配置没有启用原生持久化后端。现在按目标系统选择真实实现，UUID 测试在 Windows 验证重新打开后仍可读取，并最终删除。
3. 终端监听晚于 PTY 启动、异步监听清理、普通标签重建和隐藏尺寸失败均补充回归；审查补充旧会话上传/保存预检迟到的防护。
4. 两个 Tauri setup 回调覆盖导致 updater 初始化丢失，已合并到实际初始化回调；未配置签名的候选仍不能用于自动更新。

## 真实传输环境

远端根分区已满，默认 `/tmp` 真实写入返回 SFTP Failure。未删除用户文件或修改磁盘；后续测试在同机 `/dev/shm` 的唯一临时目录执行并清理。

16 MiB 有效载荷单次结果：上传 **3.36 MiB/s**，下载 **3.33 MiB/s**。包含真实 SSH/SFTP、分块通道和字节校验，但目标为 tmpfs，不能推断磁盘性能。另一轮 chmod 修复前曾测得 3.56/3.84 MiB/s，该轮整体失败，未作为验收通过记录。

认证测试仅追加 UUID 标识的临时公钥，结束时在文件锁下将本次行覆盖为等长注释并 fsync，不重写或截断整个 authorized_keys，不改变其他授权字节。临时私钥目录已清理。

## 复跑

凭据通过 `SSH_TEST_HOST/USER/PASSWORD` 提供，不写入报告。构建：`cargo test --manifest-path src-tauri/Cargo.toml --lib --test integration --test ssh_live --offline --no-run`。

运行 live 测试前设置 `SSH_TEST_REMOTE_DIR=/dev/shm`、`SSH_TEST_IDLE_SECS=300`；如需更长观察可设 1800。默认文件 16 MiB，`SSH_TEST_FILE_MIB` 可选 1–128。测试不会修改 SSH 服务或网络。

认证脚本：`node scripts/test-auth-live.mjs`，可设置 `SSH_TEST_BINARY` 指向构建后的 ssh_live 测试程序。

原生桌面：先 `pnpm build`、`cargo build --manifest-path src-tauri/Cargo.toml --bin ssh-echo --offline`，再设置 `SSH_TEST_REMOTE_DIR=/dev/shm`、`SSH_DESKTOP_FILE_UI=1` 并运行 `node scripts/test-desktop-live.mjs`。详见 [桌面测试](native-desktop-testing.md)。

## 未完成验收

- 真正磁盘上大文件/磁盘满恢复及更长负载、断网注入。
- 可用 Agent 与远端跳板组合；本机 Agent 服务处于 Disabled/Stopped，未改动系统设置。
- 分屏转换保持终端实例和滚动内容。
- Windows 干净安装/升级与 macOS/Linux 原生运行结果；本机现有安装未覆盖。
- 签名和自动更新公钥，正式发布。三平台流程保持手动，未触发正式发布。

## Windows 候选产物

最终 `pnpm tauri build --bundles nsis` 退出 0，包含审查后修复与最新前端资产。路径均位于 `src-tauri/target/x86_64-pc-windows-msvc/release/`：

| 产物 | 字节 | SHA-256 |
| --- | ---: | --- |
| `ssh-echo.exe` | 13212160 | `DCDF13FD7D362AF9EC672DC59DBE4B691235F2A40D30BD71C1BBAE339FF0AC73` |
| `bundle/nsis/SSH ECHO_1.1.6_x64-setup.exe` | 5031561 | `86464C2F2E0CE071B1F84939E066A521BE57919611B9348FE1ACBAFDBCEAFBEE` |

可执行文件低于 128 MiB 预算。使用独立临时 WebView2 目录启动 release exe，5 秒后仍运行，采样工作集 30,470,144 字节、句柄 324、线程 31；仅是单次主进程样本，不包含独立 WebView2 子进程，也不是稳定容量指标。随后仅关闭本次进程树。

本机现有 `E:\download\SSH ECHO` 安装未覆盖。构建和可执行文件启动通过，不等同于安装、升级或卸载通过。

## 完整原生桌面验收（2026-10-16）

最终 `SSH_DESKTOP_FILE_UI=1`、`SSH_TEST_REMOTE_DIR=/dev/shm` 脚本退出 **0**：实际表单连接、PTY 输入输出、双会话标签保持、真实 IPC 往返通过；8 MiB 中文文件实际上传、暂停/继续、取消保留部分文件、下载按钮 → Windows 保存对话框 → 本地文件逐字节比较全部通过。只清理本次 UUID 文件及临时目录。

独立 Save IPC 探针也验证返回路径确实指向本次临时目录，规范化 Windows 短路径后比较；没有把错误目标路径当作成功。早期失败轮次是测试驱动问题，最终修正后重跑完整路径。桌面保存助手不修改系统浏览器或全局文件权限。

代码审查提出并修复迟到文件预检和隐藏终端尺寸问题，复审未发现新的重要问题。最终前端 130 项、Rust 77 项加 4 项集成及独立钥匙串、浏览器 57 项通过。

## 提交与远端 CI

实现已以 `5ab379d` 推送至 `origin/main`。手动触发 [CI 38765805091](https://github.com/Echoqili/ssh-echo/actions/runs/38765805091)，校验该实现提交的三平台原生测试、构建和体积门禁，不触发发布。

2026-10-16 本轮最后检查时：工作流 `active`，运行状态 `queued`，任务列表为空，GitHub 未提供排队原因。不能将此状态记为 Windows 托管 runner、macOS 或 Linux 验证成功；本机 Windows 结果独立成立。执行结束后应追加实际 CI 结论。

保存探针的 IPC 等待调整为 30 秒，覆盖保存助手最长 20 秒及启动时间；其他普通 IPC 仍默认 15 秒。修改后独立保存探针和原生基本路径再跑退出 0，ESLint 与 Node 语法检查通过。
