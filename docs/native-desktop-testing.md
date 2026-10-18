# Windows 原生桌面验证

该测试启动真实 Tauri 应用，通过 Windows WebView2 的 CDP 驱动页面，使用实际 IPC 与 Rust SSH/SFTP 后端通信。它与 `e2e/` 中替换 Tauri API 的浏览器回归测试分开运行。

## 运行

1. 安装 Windows WebView2 Runtime、项目依赖及 Rust 工具链。
2. `pnpm build`，然后 `cargo build --manifest-path src-tauri/Cargo.toml --offline`，确保嵌入最新前端。
3. 启动测试 SSH 服务器，执行 `node scripts/test-desktop-live.mjs`。

默认复用 `scripts/test-ssh.mjs` 的开发测试配置。可通过 `SSH_TEST_HOST`、`SSH_TEST_PORT`、`SSH_TEST_USER`、`SSH_TEST_PASSWORD` 覆盖，远端文件默认位于 `/tmp`；可设置 `SSH_TEST_REMOTE_DIR` 选择已授权可写目录。也可通过 `SSH_DESKTOP_EXE` 选择 debug 可执行文件。测试不会打印密码或把凭据写入连接库。

脚本为自己启动的进程设置 `SSH_ECHO_TEST_CDP_PORT`，并分配独立 WebView2 用户目录，结束时清理本次目录。Rust 端仅在 `debug_assertions` 下读取该测试变量，并校验有效端口、绑定 `127.0.0.1`；release 构建不包含此入口。未修改正式配置的调试端点或全局浏览器设置。运行过程中不要同时重建该可执行文件，Windows 会锁定运行中的 exe。

## 验证边界

- 从真实连接表单建立 SSH 连接并进入终端。
- 在真实 xterm 输入区键入命令，验证 Rust 后端通过真实 Tauri 事件返回执行结果。
- 从原生页面实际调用 SFTP 写入、读取和删除，仅处理 UUID 命名的远端 `/tmp/ssh-echo-desktop-*.bin` 文件，逐字节核对包含零字节、二进制和中文的数据。
- 使用真实 UI 创建第二个会话，通过命令面板和标签切换检查终端 DOM 保持、继续输入和返回输出。
- 最后断开仅本次测试建立的会话，终止仅本次启动的应用进程树。

WebGL 终端将文本绘制到 canvas，脚本断言真实输出事件，并保存 `test-results/desktop-live.png` 供视觉复核；不会把 canvas 的空 `innerText` 当作终端输出。终端组件的监听时序、异步清理、过期回调和回调更新由 `src/__tests__/components/Terminal.test.tsx` 的实际组件测试补充验证；其中仅外部 xterm/Tauri 库被模拟。

默认 SFTP 二进制往返属于真实前端 IPC 验证。设置 `SSH_DESKTOP_FILE_UI=1` 后还会操作实际文件管理页面：文件输入上传、暂停续传、取消、下载按钮、Windows 原生保存对话框和本地字节校验。保存助手只定位测试进程拥有的对话框，目标限制在本次临时目录，使用窗口消息输入文件名，不授予全局文件路径权限。

安装器安装过程仍需独立验收。`SSH_DESKTOP_SPLIT_UI=1` 验证分屏转换保留 DOM 和远端 PTY 变量；`SSH_DESKTOP_SAVE_PROBE=1` 可单独定位保存框；`SSH_DESKTOP_DOWNLOAD_ONLY=1` 跳过上传 UI、通过 IPC 准备下载数据，不应当作完整上传验收。`SSH_DESKTOP_FILE_MIB` 默认 8，允许 1–64。

## 2026-10-15 实测

真实 Windows WebView2 应用运行 `SSH_TEST_REMOTE_DIR=/dev/shm` 配置后，脚本退出码 **0**：

- 连接表单 → Rust SSH → 终端键盘输入 → 远端执行结果事件通过。
- 原生前端 IPC → Rust SFTP 二进制/中文文件逐字节往返与删除通过。
- 两个真实连接、命令面板选择会话、切换标签保持同一终端 DOM、切回后命令执行通过。
- 已检查 `test-results/desktop-live.png`：页面实际绘制出远端提示符和 `RETURN_` 执行结果。

该测试机磁盘根分区已满，默认 `/tmp` 写入实测返回 SFTP Failure；检查后确认远端 ENOSPC，未将其掩盖为测试通过。改用 `/dev/shm` 是验证协议与字节正确性，**不代表磁盘写入性能已验证**。磁盘释放后的磁盘传输需单独验证。

组件生命周期回归 **6 项通过**，覆盖监听先于 PTY、卸载后的迟到监听清理、旧实例输出/失败忽略、父回调更新不重建终端、输入订阅迁移、隐藏终端尺寸不可测时仍初始化。另有两个文件页面组件回归覆盖跨会话迟到上传预检和保存结果。

### 2026-10-16 完整文件页面验收

`SSH_TEST_REMOTE_DIR=/dev/shm`、`SSH_DESKTOP_FILE_UI=1` 运行最终脚本，退出码 **0**：8 MiB `binary-测试.bin` 实际文件输入上传、已提交偏移暂停和继续、逐块远端字节核对、取消保留部分文件、实际下载按钮、原生保存对话框、本地完整字节比较均通过。测试结束清理本次本地/远端临时目录、会话和应用进程树。

保存对话框调试曾出现选择器与可访问名称不一致、窗口消息未提交文件名及短路径比较误判，均保留失败行为后修正并复跑；未将这些失败轮次记为成功。截图 `test-results/desktop-file-ui.png` 是本机临时证据，不纳入代码提交。

### 2026-10-18 分屏验收

`SSH_DESKTOP_SPLIT_UI=1` 完整运行退出 0：原生表单连接、标签保持、IPC 往返后，设定远端 shell 变量，切换左右/上下分屏并返回单屏，原始 DOM 保持且变量值一致。详见 [后续测试报告](test-report-2026-10-18.md)。
