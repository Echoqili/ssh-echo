# 2026-10-18 剩余事项收尾

基线 `00b4367`，环境 Windows / WebView2 / Rust MSVC。沿用已批准的系统收尾设计，继续分屏生命周期、故障恢复、认证和稳定性验证。报告不包含凭据。

## 实现与本机验证

- 分屏使用同一组以会话 ID 为 key 的固定终端容器，仅改变位置、尺寸和可见性。横向、纵向、单屏、主副会话互换和分割线拖动不再重建 xterm 或重启 PTY。
- 分割线拖动结束、窗口失焦、页面卸载和再次拖动时回收窗口事件，恢复原来的全局鼠标/文本选择样式。
- 5 项页面组件回归：布局切换保持 DOM/内容、主副交换、拖动尺寸、只销毁关闭的副会话、拖动中卸载。布局和卸载缺陷均先复现失败，再修复。
- 新增真实浏览器 xterm 布局与输入测试（模拟 IPC）：检查横向/纵向实际坐标、4 px 分割线、比例拖动、DOM 身份、PTY 启动次数不变及后续输入。测试等待连接通知离开工具栏，避免被通知遮挡。
- 新增本机真实 TCP/SSH 故障测试：仅切断测试自建的一条 TCP 转发，确认该连接失效、另一连接继续执行命令，随后错误认证失败、正确认证重新连接并执行成功。不修改整机网络或停止远端服务。
- 原生脚本失败时保留错误消息，避免序列化 Playwright 附带的表单可访问性快照。

结果：前端 **135/135**、Rust **78 项通过 + 1 项默认忽略**、基础集成 **4/4**、浏览器 **58/58**、体积/Agent/安装文件校验 Node 测试 **13/13**；ESLint、TypeScript/Vite 构建和脚本语法检查通过。钥匙串忽略项前轮已独立通过，本轮无钥匙串实现变更。

## 真实桌面与认证

`SSH_TEST_REMOTE_DIR=/dev/shm SSH_DESKTOP_SPLIT_UI=1 node scripts/test-desktop-live.mjs` 退出 0。真实表单连接、PTY 输入/输出、独立标签保持、IPC 文件往返通过；分屏转换前在远端 PTY 设置变量，转换后返回的值一致，且两个终端原始 DOM 仍连接。证据：本机 `test-results/desktop-split-live.png`。

`SSH_TEST_AGENT=1` 运行认证脚本，真实 Rust 后端的普通 Ed25519 私钥、带口令私钥、Agent 及 ProxyJump 连接和重连全部通过，并撤销本次临时授权。Agent 使用随机命名的本地管道/Unix socket，只提供内存中的临时 Ed25519 密钥，退出即关闭，不启用系统 ssh-agent 服务。它不支持导入、转发或任意密钥签名。线格式参考 [IETF SSH Agent 协议草案 3.5/3.6](https://www.ietf.org/archive/id/draft-ietf-sshm-ssh-agent-02.html#section-3.5)，属于测试夹具，不是生产 Agent 实现。

远端 ProxyJump 本轮使用同一测试机兼任跳板和目标，验证真实转发通道及每次连接/重连的 Agent 签名；**不覆盖独立多机拓扑**。本机两跳协议测试仍通过。Windows 自带 OpenSSH Agent 服务保持 Disabled/Stopped。

## 磁盘与稳定性

测试机启动期间，先后出现端口超时、TCP 接通但 SSH 握手前断开；Rust 与 ssh2 独立客户端均复现。记录失败后待服务恢复再跑，未修改信任记录或降级校验。

真实 `/tmp` 64 MiB 验收尝试在创建 UUID 目录时失败。随后在已验证主机密钥的连接中只读查询 `df -B1 / /dev/shm`：根分区 42,616,500,224 字节，已用 42,202,144,768 字节，可用 **0**，使用率 **100%**。未删除用户文件。磁盘传输和磁盘满恢复继续待验收。

恢复后的 `/dev/shm` 16 MiB 往返为单次上传 **4.05 MiB/s**、下载 **4.05 MiB/s**，四会话并发命令和读取合计 **424 ms**。tmpfs 结果不代表磁盘吞吐量或容量上限。

新增可配置 `SSH_TEST_SOAK_SECS`：四条真实会话每轮并发执行命令并各写入/读取校验 16 KiB，轮次之间等待 5 秒，只用 UUID 沙箱。Windows 包装脚本每 10 秒采样本次测试进程的工作集、私有字节、句柄、线程和 CPU；检查非零退出码与实际完成时长，不把仅认证或短时退出误报为长测成功。

复跑：先构建 `cargo test --manifest-path src-tauri/Cargo.toml --test ssh_live --offline --locked --no-run`，再运行 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/test-stability-live.ps1 -DurationSeconds 1800 -RemoteRoot /dev/shm`。过程记录位于本机 `.dbg/stability-0c709529-4698-488c-b49b-97a30ebdb43f/`。完整长测结果在结束后追加。

## Windows 候选修订

重新构建 `1.1.6` 未签名 NSIS 候选，包含本轮分屏和拖动清理修复。沿用候选版本号，覆盖本机旧候选文件；前轮报告中的校验和仅对应历史构建。最终路径为 `src-tauri/target/x86_64-pc-windows-msvc/release/`：

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| `ssh-echo.exe` | 13212160 | `4D7F7AF2CEDB30CA168B2B4EDEAEB996973C3FA945AE90723C32873DEE8AAE38` |
| `bundle/nsis/SSH ECHO_1.1.6_x64-setup.exe` | 5029362 | `B6916922985E8AEC59E18196ACFCA565D924552251EC44B2CDCF4C2D0D6B17C2` |

低于 128 MiB 可执行文件门禁；独立临时 WebView2 目录启动 release 程序，5 秒观察通过，主进程样本工作集 30,593,024 字节、323 个句柄，随后仅结束本次进程树。

### 已授权的现有安装升级

用户明确允许升级后，对 `E:\download\SSH ECHO` 执行 NSIS 静默升级，安装器退出 **0**。升级前的 `1.1.5` 可执行文件、卸载器及安装注册信息已备份并核对 SHA-256，本机备份目录为 `.dbg/installed-1.1.5-backup-2168fa5a-5c10-4ff1-8026-1675bc009d92/`，仍保留供回退。

- HKCU 卸载注册项的版本为 **1.1.6**、安装目录正确，卸载器存在。
- 安装后可执行文件产品版本 **1.1.6**，大小 **13,212,160** 字节；SHA-256 为 `02D6B56DE661551C5A0556B31CA6F2D47C2315941566619754CA968640DD3F4C`。
- 使用独立临时 WebView2 目录启动安装后的程序，8 秒观察后仍存活，窗口标题 `SSH ECHO`、主窗口句柄非零；该样本工作集 **31,444,992** 字节、**326** 个句柄。只结束本次启动的进程树，保留升级安装。

安装版与未打包 exe 的哈希不同：仅三个字节由 `__TAURI_BUNDLE_TYPE_VAR_UNK` 变为 `__TAURI_BUNDLE_TYPE_VAR_NSS`，是 Tauri 写入的包类型；映射见 [Tauri 源码](https://github.com/tauri-apps/tauri/blob/dev/crates/tauri-utils/src/platform.rs)。新增 `scripts/check-installed-binary.mjs`，仅接受完全相同的非空文件，或唯一上述标记发生此精确替换且其余全部字节相同。实际安装文件通过该检查。测试覆盖额外字节变动、意外标签、截断、缺失/歧义标记的拒绝，纳入两条工作流。该检查不等同于代码签名。

本轮完成现有安装 **1.1.5 → 1.1.6 升级与启动**。没有隔离 Windows 环境，干净安装及卸载仍未验收；未卸载用户现有安装。

## 远端 CI

初次查询遇 CLI/Git 401、匿名 API 限流以及连接器无访问权限。恢复认证后，旧运行 `38765805091` 查询仍为 queued、任务列表为空，取消接口却称已完成，服务端响应不一致。对已推送实现 `fd77e0a` 触发的新运行 [39093614627](https://github.com/Echoqili/ssh-echo/actions/runs/39093614627) 同样 queued 且无任务。没有原生 runner 成功结果，不能把排队状态视为跨平台通过。未触发正式发布。
