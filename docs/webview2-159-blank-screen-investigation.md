# SSH ECHO WebView2 白屏排查报告（2026-12-27）

> 结论先行：窗口白屏**不是** SSH ECHO 代码缺陷、**不是** WebView2 159 运行时故障，也**不需要**升级 Tauri/wry 或长期使用 `--no-sandbox`。
> 真实原因是 **WorkBuddy 工作台沙箱会话向 WebView2 注入 `tsbx.dll`**，与 WebView2 159 强化的 AppContainer 渲染器沙箱签名级别限制冲突，导致渲染进程根本未被创建。从桌面正常启动的 v1.2.0 在完整默认沙箱下渲染与功能均正常。
> 工作台侧的配置级修复尝试（`white_process` 加入 `msedgewebview2.exe`）经 14:44 真正重启验证**无效**（`RULE_RELOADED: true` 但仍注入），已按备份回滚，两份规则恢复原始 8 条白名单。
> 后续复核确认无效原因**不是**白名单机制不覆盖 WebView2：同一会话内启动 `msedge.exe`（白名单已有条目）其全部子进程均不加载 `tsbx.dll`，证明机制生效；而 `tsbx_rules.json` 在 5.13.2 中并不被运行时读取（无任何二进制/脚本引用、`builtin_rules_version` 改前改后一致），真实白名单来自 `sandbox-center` 内置封存规则。因此配置层不改动该文件、也无可用的用户级进程白名单入口，根治仍只能靠上游修复或提供进程排除能力。

---

## 1. 环境与版本基线

| 项目 | 值 |
|---|---|
| 操作系统 | Windows，OS build `26300` |
| WebView2 Runtime | Evergreen `159.0.4402.78`（2026-12-26 22:37 安装，本机及微软官方均为最新） |
| SSH ECHO | 已安装 `E:\download\SSH ECHO\ssh-echo.exe`，v1.2.0（GitHub 最新 Release）；debug 构建同为 v1.2.0 |
| 应用 UDF | `%LOCALAPPDATA%\io.github.echoqili.ssh-echo\EBWebView` |
| Rust 锁版本 | `tauri 2.11.2` / `tauri-runtime-wry 2.11.2` / `wry 0.55.1` / `webview2-com 0.38.2` |
| 本机安全软件 | 火绒 `HipsDaemon.exe` / `HipsTray.exe`；Defender 关闭 |
| 会话特征 | LiteSandbox / SandboxCenter（`LSBOX_*`、`SANDBOX_CENTER_IPC_ADDRESS`）、本地组 `CodexSandboxUsers` |

---

## 2. 现象与排查时间线

| 阶段 | 操作与观察 | 当时的判断 |
|---|---|---|
| ① 现象确认 | 已安装 v1.2.0 启动后窗口空白；备份的 v1.1.6 同样白屏 | 排除 v1.2.0 回归 |
| ② 启动参数排除 | 普通方式重启、仅 `--disable-gpu` 均白屏 | 排除 GPU 加速因素 |
| ③ CDP 探测 | WebView2 只有 browser / gpu / network / storage 进程，**无 `--type=renderer`**；Browser/Target 级 CDP 可用，但 `Runtime.evaluate`、`Page.enable` 全部超时（Playwright `connectOverCDP` 握手失败）；`chrome_debug.log` 无创建渲染进程的尝试 | 渲染进程未启动，而非崩溃 |
| ④ 绕过参数搜索 | 附加 `--no-sandbox` 后渲染进程正常创建并加载 `http://tauri.localhost/` | 渲染进程沙箱启动失败 |
| ⑤ 验收闭环 | 用内置 debug CDP 通道 + `--no-sandbox` 对 debug 与已安装 release v1.2.0 各跑一遍 20/20 真实交互验收 | 前后端功能正常 |
| ⑥ 收窄绕过参数 | 7 组细粒度 feature 开关全部超时，仅 `--no-sandbox` 有效 | `--no-sandbox` 为当时最小可靠绕过 |
| ⑦ 版本核对 | SSH ECHO 与 WebView2 均已是最新，无更新可装 | 排除「升级到最新版」 |
| ⑧ 固定版本 + ACL | 下载官方固定版本 `159.0.4402.78` CAB，按 v159 要求授予 `*S-1-15-2-2` / `*S-1-15-2-1` ACL；`WEBVIEW2_BROWSER_EXECUTABLE_FOLDER` 被 Tauri/wry 加载器忽略，单独补 UDF ACL 也无效 | 修正：不是运行时整体损坏 |
| ⑨ 跨应用对比 | 同机 SearchHost、GameViewer、Muse.Root、Microsoft Rewards 在同一 159.0.4402.78 上均有正常沙箱渲染进程 | 问题特定于本会话的启动环境 |
| ⑩ Tauri/wry 评估 | 源码级对比新旧版本，确认 WebView2 环境创建逻辑无变化 | 升级不能修复白屏 |
| ⑪ 只读事件排查 | CodeIntegrity 3033 / Security-Mitigations 12 共 29 条指向 `tsbx.dll` 注入被拒 | **根因定位** |
| ⑫ 非沙箱上下文复核 | 通过桌面 `explorer.exe` 启动已安装 v1.2.0：渲染进程正常、5 个 WebView2 进程全部 `NoSandbox=False`、无 3033 事件 | **彻底闭环** |

---

## 3. 假设与验证矩阵

| 假设 | 验证方式 | 结果 | 判定 |
|---|---|---|---|
| v1.2.0 引入回归 | 对比 v1.1.6 备份与 v1.2.0 debug/release | 均白屏 | ❌ 排除 |
| GPU 加速导致白屏 | 仅 `--disable-gpu` 启动 | 仍白屏 | ❌ 排除 |
| WebView2 159 运行时损坏 | 对比同机其他应用的 159 渲染进程；部署官方固定版本 CAB | 其他应用正常；固定版本被加载器忽略，补 ACL 无效 | ❌ 排除 |
| wry 默认浏览器参数冲突 | `.dbg/wry-args-probe.mjs` 分别只传 CDP 参数、只传 wry 默认 `--disable-features` | 均 TIMEOUT | ❌ 排除 |
| UDF 缺少 AppContainer ACL | 隔离临时 profile 授予 `*S-1-15-2-2` / `*S-1-15-2-1:(OI)(CI)(F)` | 无 `--no-sandbox` 仍 TIMEOUT | ❌ 排除（非充分条件） |
| 火绒 HIPS 拦截 | 只读解码 `hipsdaemon.log`、查 Defender 与 LessPrivilegedAppContainer 事件通道 | 无 ssh-echo / WebView2 命中；相关通道仅有 12/25 旧记录 | ❌ 无证据 |
| Tauri/wry 版本过旧 | 下载新旧 crate 源码逐行对比 `create_environment` 等 | 环境/沙箱参数完全一致 | ❌ 升级无效 |
| **工作台沙箱注入 DLL 冲突** | **CodeIntegrity 3033 / Security-Mitigations 12 事件 + 桌面 explorer 启动复核** | **29 条事件时间逐一对应测试；桌面启动无注入且全部沙箱完整** | ✅ **确认根因** |

---

## 4. 决定性证据

### 4.1 系统事件：注入 DLL 被拒绝

- `Microsoft-Windows-CodeIntegrity/Operational` ID `3033`：
  `msedgewebview2.exe 159.0.4402.78` 尝试加载 `...\WorkBuddy-2\versions\5.13.2\resources\app.asar.unpacked\cli\vendor\sandbox\5.13.15\tsbx.dll`，报 `did not meet the Microsoft signing level requirements`。
- `Microsoft-Windows-Security-Mitigations/KernelMode` ID `12`：同一批 PID 阻止 `msedgewebview2.exe` 加载上述非 Microsoft 签名二进制。
- 共 29 条，时间集中在 8:36、10:42、11:03–11:46，与本会话每次 ssh-echo 测试**逐一对应**；最后一次注入事件停在 `11:46:42`。
- `tsbx.dll` 自身 Authenticode 签名 `Valid`（腾讯签名），但**非 Microsoft 签名级别**；WebView2 159 强化 AppContainer 渲染器沙箱后此类注入会导致渲染进程启动失败。
- `Application` 日志无 WebView2 崩溃或 `Application Error` 事件——渲染进程是根本未被创建，与 DLL 注入导致启动失败一致。

### 4.1.1 注入链与配置级修复点（后续只读排查补充）

| 项 | 发现 |
|---|---|
| 注入服务链 | `sandbox-center.exe` / `sandbox-cli.exe`（`...\cli\vendor\sandbox\5.13.15\`）→ 会话子进程注入 `tsbx.dll`；会话环境变量 `LSBOX_*`、`SANDBOX_CENTER_IPC_ADDRESS`、`CODEBUDDY_SANDBOX_CENTER_START_MODE=connect-only` |
| 规则文件 | `...\sandbox\5.13.15\tsbx_rules.json`（两份 WorkBuddy 安装目录内容一致），含 `white_process` 白名单 |
| 白名单现状 | 仅列 `msedge.exe`、`chrome.exe`、`firefox.exe`、`brave.exe`、`opera.exe`、`360se.exe`、`QQBrowser.exe`、`SogouExplorer.exe`，**不含 `msedgewebview2.exe`** |
| 机制证据 | `tsbx.dll` 内含日志串 `[TSBX] white_process: skipping inject for child PID=%u` 与 `'white_process' must be an array`，证明命中白名单即跳过子进程注入 |
| 会话级排除规则 | `~/.workbuddy-2/workspace/sessions/<session-id>/exclusion_rules.json` 只含文件路径排除（`path`/`scope`），不控制进程注入 |

由此曾得到不禁用 AppContainer 沙箱的配置级修复方向：在 `white_process` 中增加 `**\msedgewebview2.exe`（与现有 `**\msedge.exe` 等条目保持一致的通配符风格），使工作台沙箱跳过对 WebView2 子进程的注入。该改动作用于 WorkBuddy 安装目录、影响全部会话，且需重启 WorkBuddy 应用才能重新加载规则；经用户确认后已应用并备份，**14:44 彻底重启后实测无效并回滚**——`sandbox-center` 重启（14:44:32）已晚于规则修改（13:39:35），但 14:45:32 仍出现 `msedgewebview2.exe` 加载 `tsbx.dll` 被拒、渲染进程仍不启动。原因经后续复核为 **`tsbx_rules.json` 并非运行时规则源**，见 4.1.2。

### 4.1.2 白名单为何未生效：`tsbx_rules.json` 不被运行时读取（复核更正）

| 验证项 | 方法与现象 | 判定 |
|---|---|---|
| 白名单机制本身是否生效（对照） | 同一会话内启动 `msedge.exe`（`white_process` 已有 `**\msedge.exe`）→ browser / crashpad / gpu / utility / renderer 共 16 个进程 `tsbx.dll` **全部未加载** | `white_process` 机制**生效**，并非不覆盖 WebView2 |
| WebView2 白名单是否进入运行时 | 重启带白名单规则的 `sandbox-center` 后运行 ssh-echo：browser / gpu / utility×2 共 4 个进程 `tsbx.dll` **全部被注入**（无 renderer） | 运行时规则没有 `msedgewebview2.exe` 条目 |
| 二进制引用检索 | `..\sandbox\5.13.15\` 下全部 exe/dll（`sandbox-center.exe`、`sandbox-cli.exe`、`tsbx.dll`、`tsbx_sdk.dll` 等）对 `tsbx_rules` 的 ASCII / UTF-16 检索均 **0 命中** | 无二进制按该文件名加载 |
| CLI 脚本引用检索 | `cli/dist/codebuddy-lite-wb.mjs` 中 `getTsbxRulesPath` 仅定义与导出、**无调用点**；`app.asar` 内仅文件清单出现 1 次（`unpacked: true`），主程序代码 0 引用；`white_process` 在 JS 中 0 命中 | 文件随包分发但未被读取 |
| 规则版本指纹 | 修改前（11:14 启动）与修改后（14:44 启动）`sandbox-center 加载完成: rules=348, builtin_rules_version=3251646888` 完全一致 | 规则集来自内置封存数据，未受文件修改影响 |
| 规则来源 | `sandbox-center.exe` 内含 `builtin_rules.rs` / `SEALED_MAC` 字符串，规则结构体含 `white_process` 字段；`tsbx_rules.json` 是随包模板/遗留物 | 真实白名单编译内置 |
| 是否有用户级覆盖入口 | 用户配置目录检索无 `white_process` 相关规则文件；会话 `exclusion_rules.json` 仅文件路径排除 | 无配置层入口 |

补充说明：曾尝试通过 `LSBOX_LOG_FILE` / `LSBOX_LOG_LEVEL=verbose` 让子进程环境输出 `tsbx.dll` 明细日志，未生成任何日志文件（该配置不在子进程环境生效），因此改用进程模块列表（`Get-Process -Module` 检查 `tsbx.dll`）与对照实验取得上述结论。相关脚本：`.dbg/tsbx-module-probe.mjs`、`.dbg/edge-whitelist-baseline.mjs`、`.dbg/tsbx-verbose-probe.mjs`。

**结论**：`tsbx_rules.json` 修改无效是因为**文件未被读取**，而不是白名单覆盖不到 WebView2 注入路径。工作台沙箱的进程白名单为内置封存规则，当前版本没有支持的配置覆盖入口；在沙箱会话内原生运行 WebView2 应用只能依赖上游调整。

### 4.2 ACL 对比

| 目录 | 观察 |
|---|---|
| Evergreen 运行时 `159.0.4402.78` | ACL 完整，含 `ALL APPLICATION PACKAGES` 与「所有受限制的应用程序包」，符合 v159 要求 |
| 应用 UDF `...\io.github.echoqili.ssh-echo` / `EBWebView` | 仅含 `CodexSandboxUsers:(RX)` / SYSTEM / Administrators / licco，无 AppContainer 条目 |

`CodexSandboxUsers` 组被继承到应用 UDF 与 Temp 目录，说明本工作台命令启动的子进程均处于沙箱注入链路中。

### 4.3 非沙箱上下文最终复核

通过桌面 `explorer.exe` 启动已安装 `E:\download\SSH ECHO\ssh-echo.exe`（v1.2.0），不加任何 `WEBVIEW2_*` 参数：

| 检查项 | 结果 |
|---|---|
| 渲染进程 | `RENDERER_FOUND: True` |
| 窗口标题 | `SSH ECHO` |
| WebView2 进程 | browser / gpu / utility×2 / renderer 共 5 个 |
| `--no-sandbox` | **全部为 False**（AppContainer 沙箱完整启用） |
| CodeIntegrity 3033 | 最新仍停在 11:46:42，本次启动无 `tsbx.dll` 注入 |

测试进程随后关闭，无残留。

---

## 5. 升级 Tauri/wry 方案评估（不作为白屏修复）

| 组件 | 当前 `Cargo.lock` | crates.io 最新稳定 |
|---|---|---|
| `tauri` | 2.11.2 | 2.13.1（另有 `3.0.0-alpha.7`） |
| `tauri-runtime-wry` | 2.11.2 | 2.14.0 |
| `wry` | 0.55.1 | 0.58.2 |
| `webview2-com` | 0.38.2 | 0.39.1 |

**源码级结论**：

- `wry` 0.55.1 → 0.58.2 的 `create_environment` 逐行一致：默认附加参数仍是 `--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection`，仍是 `CoreWebView2EnvironmentOptions::default()` + `CreateCoreWebView2EnvironmentWithOptions(PCWSTR::null(), ...)`，无 AppContainer / 沙箱相关改动。
- `tauri-runtime-wry` 2.11.2 → 2.14.0 Windows 侧主要新增 `profile_identifier` 多 profile 与 WindowsStore 生命周期重构。
- `webview2-com` 0.38.2 → 0.39.1 的 `options.rs` 逻辑相同（diff 仅 CRLF 换行），SDK 版本早于 v159 的 `1.0.4402.50`。

**升级成本与收益**：MSRV 需从 `1.78` 提到 `1.92`（本机 rustc 1.96、CI stable 满足，但需改 `Cargo.toml`）；wry 0.58 在 Linux 有 gtk 0.19 / webkit2gtk 3 / soup3 0.9 / edition 2024 破坏性变更；需完整编译、重出安装包、复跑验收。收益仅为常规 bugfix，**不含白屏修复**，因此不应作为「退出 `--no-sandbox`」的手段。

> 因果辨析：微软 v159 发行说明反对长期使用 `--no-sandbox`，并不推出「应升级 Tauri/wry」。正确顺序是先让 AppContainer 沙箱能正常启动渲染进程，再移除 `--no-sandbox`；本例中桌面启动本就不需要它。

---

## 6. 附带成果：v1.2.0 MCP 安全面板真实交互验收

白屏绕过期间，使用项目内置 debug CDP 通道（`SSH_ECHO_TEST_CDP_PORT` + `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=... --no-sandbox`）对**同一套 v1.2.0 前后端**完成真实 UI/IPC 验收，脚本 `.dbg/mcp-cdp-acceptance.mjs`：

| 目标 | 结果 |
|---|---|
| debug 构建 v1.2.0 | **20/20 通过**（`2026-12-27T03-25-28-761Z-result.json`） |
| 已安装 release v1.2.0（`SSH_ECHO_ACCEPTANCE_EXE`） | **20/20 通过**（`2026-12-27T03-28-08-562Z-result.json`） |

覆盖内容：

- **UI**：页面非白屏、侧栏真实点击进 MCP 页、4 个内置工具目录加载、安全级别切换保存即时生效、`forbidRmCommands` 二次确认（取消保持勾选 / 确认保存）、`rm_forbidden` 与 `sensitive_path_blocked` 结构化拦截卡片。
- **IPC 契约**：`mcp_get_security_config`、`mcp_update_security_config`、`mcp_evaluate_policy`（`{allowed, error}`）、`mcp_call_tool` 命中策略返回扁平 `Error::McpPolicy`（`type/code/message/hint/hardBlock`），并写 `mcp_policy_block` 审计。
- **7 个策略分支**：`ls -la` 放行；`rm -rf /tmp/probe` → `rm_forbidden`（硬拦截）；`mkfs.ext4 /dev/sda1` → `catastrophic_command_blocked`；`ls | head` → `shell_metachar_blocked`；`/etc/shadow` → `sensitive_path_blocked`；`..` 遍历 → `invalid_remote_path`；`/opt/app/data` → `path_out_of_bounds`。
- **附带观察**：`forbid_rm_commands=false` 后 `rm -rf /tmp/probe` 仍被 `catastrophic_command_blocked` 拦截（规则禁止任意 `rm -rf /<绝对路径>`），相对路径 `rm -rf cache` 放行，与 `policy.rs` 单测一致。
- 验收结束后已还原初始 `config.toml`。

---

## 7. 处置建议

1. **日常使用**：桌面正常启动已安装 v1.2.0，无需任何参数或脚本，AppContainer 沙箱完整。
2. **工作台内自动化验收**：如需在工作台沙箱会话内驱动 GUI 测试，才使用 `.dbg/launch-installed-nosandbox.ps1`（仅对当次进程设置 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--no-sandbox`，不改安装包、系统运行时或全局浏览器设置；支持 `-Wait` / `-CdpPort` / `-Profile`）。**不要**把它变成日常启动方式或写进应用代码。
3. **依赖维护**：Tauri/wry 升级可作为独立维护任务排期，与白屏问题解耦。
4. **环境侧（`white_process` 白名单方案：已回滚；配置层无可用入口）**：
   - **尝试**：在 `tsbx_rules.json` 的 `white_process` 中增加 `**\msedgewebview2.exe`，希望沙箱跳过对 WebView2 子进程的注入；两份文件已备份（`.dbg/tsbx-rules-backup-20261227/`，SHA-256 `ec8d4ed2...`），JSON 校验通过、仅新增 1 条。
   - **验证**：彻底重启 WorkBuddy（`sandbox-center` 14:44:32 启动，晚于规则修改 13:39:35，脚本 `RULE_RELOADED: true`）后，14:45:32 仍出现 `msedgewebview2.exe` 加载 `tsbx.dll` 被拒的 3033 事件，`RENDERER_FOUND: false`、`NO_SANDBOX_PROCS: 0`，复测 `FAIL`。
   - **原因（复核）**：同会话启动 `msedge.exe` 对照显示白名单机制有效（Edge 全部子进程不含 `tsbx.dll`）；而 `tsbx_rules.json` 在 5.13.2 不被任何二进制/脚本读取（`getTsbxRulesPath` 无调用点、`app.asar` 仅文件清单引用），重启前后 `rules=348 / builtin_rules_version=3251646888` 不变，实际白名单来自 `sandbox-center` 内置封存规则。故失败原因是**规则文件未生效**，而非白名单不覆盖 WebView2。
   - **回滚**：已用备份还原两份 `tsbx_rules.json`（SHA-256 恢复 `ec8d4ed2...`，`white_process` 回到 8 条，无 webview 条目）。
   - **剩余可行路径**：桌面正常启动（已确认完好）；工作台内自动化验收用 `.dbg/launch-installed-nosandbox.ps1`；如需工作台内原生运行 WebView2 应用，只能向工作台/WebView2 官方反馈此注入冲突（`tsbx.dll` 非 Microsoft 签名与 v159 AppContainer 沙箱限制），或等待上游修复/提供进程排除配置（可直接提交的反馈稿见第 8 节）。

---

## 8. 上游反馈模板（可直接提交）

> 提交前请按需脱敏：下文路径中的 `Administrator` 为当前用户名，可替换为 `<user>`；附件可引用本报告与 `.dbg/` 下的脚本/证据。

### 8.1 腾讯 WorkBuddy 反馈（主渠道，中文）

**标题**：工作台沙箱向 `msedgewebview2.exe` 注入 `tsbx.dll`，导致 WebView2 159 应用在会话内白屏（CodeIntegrity 3033）

**环境**

- 产品版本：WorkBuddy-2 `5.13.2`（Windows），内置沙箱 `cli\vendor\sandbox\5.13.15`（`sandbox-center.exe` / `tsbx.dll`）
- 系统：Windows 11 专业工作站版 `10.0.26300`
- WebView2 Evergreen：`159.0.4402.78`（x64）

**现象**

在 WorkBuddy 会话中启动 WebView2 应用（示例：Tauri 2 应用 ssh-echo `v1.2.0`），窗口白屏，WebView2 渲染进程根本未被创建。从桌面 `explorer.exe` 启动同一个 exe（非沙箱上下文）完全正常，5 个 WebView2 进程且 `--no-sandbox` 全为 False。受影响的不只 ssh-echo，凡从会话内启动的 WebView2 / Tauri 2 应用均可能复现。

**关键证据**

1. 会话内启动后，`msedgewebview2.exe` 只有 browser / gpu / utility×2 共 4 个进程，**没有 `--type=renderer`**；4 个进程全部加载了 `tsbx.dll`。
2. 系统日志 `Microsoft-Windows-CodeIntegrity/Operational` ID `3033`（同刻 `Security-Mitigations/KernelMode` ID `12`）：
   ```
   Code Integrity determined that a process (\Device\HarddiskVolume3\Program Files (x86)\Microsoft\EdgeWebView\Application\159.0.4402.78\msedgewebview2.exe)
   attempted to load \Device\HarddiskVolume3\Users\Administrator\AppData\Local\Programs\WorkBuddy-2\versions\5.13.2\resources\app.asar.unpacked\cli\vendor\sandbox\5.13.15\tsbx.dll
   that did not meet the Microsoft signing level requirements.
   ```
   `tsbx.dll` 的 Authenticode 签名有效（腾讯签名），但不满足 Microsoft 签名级别。
3. 对照：同一会话内启动 `msedge.exe`（`white_process` 已内置 `**\msedge.exe`）时，browser / crashpad / gpu / utility / renderer 共 16 个子进程均**未加载** `tsbx.dll`，运行正常 —— 说明 `white_process` 机制本身生效，只是不覆盖 `msedgewebview2.exe`。
4. 配置层尝试：在 `...\sandbox\5.13.15\tsbx_rules.json` 的 `white_process` 新增 `**\msedgewebview2.exe` 并彻底重启 `sandbox-center`（确认新进程启动时间晚于规则修改时间）后，仍出现注入与 3033 事件。进一步核查：该文件不被 `sandbox-center.exe` / `sandbox-cli.exe` / CLI JS 读取，规则为内置封存数据（重启前后 `rules=348 / builtin_rules_version=3251646888` 不变），无用户级覆盖入口。
5. `Application` 日志无 WebView2 崩溃或 `Application Error` 事件，与「renderer 未被创建」一致。

**复现步骤**

1. 安装 WorkBuddy-2 `5.13.2` 与任意 WebView2 / Tauri 2 应用（示例 ssh-echo `v1.2.0`）。
2. 在 WorkBuddy 会话终端启动该应用（不附加任何 `WEBVIEW2_*` 环境变量）。
3. 观察到窗口白屏；任务管理器/命令行可见 `msedgewebview2.exe` 子进程无 `renderer`，且均加载 `tsbx.dll`。
4. 事件查看器「应用程序和服务日志 → Microsoft → Windows → CodeIntegrity/Operational」出现 ID 3033；桌面直接启动同一 exe 则正常。

**影响**

- 会话内所有 WebView2（含 Tauri 2 / wry）应用不可用；用户被迫加 `--no-sandbox` 绕过，会削弱 WebView2 的 AppContainer 沙箱安全性（微软 159 发行说明亦明确不建议长期使用）。

**建议**

1. 将 `msedgewebview2.exe` 加入内置 `white_process` 默认排除；或对 WebView2 的 AppContainer 子进程跳过 `tsbx.dll` 注入。
2. 提供用户级进程白名单/环境变量排除配置（并确保 `tsbx_rules.json` 真正被读取或提供等效配置入口）。
3. 短期如无法修复：在会话内检测到目标进程为 WebView2 时给出明确提示或日志，避免静默白屏。

**附件**：排查报告 `docs/webview2-159-blank-screen-investigation.md`、复现/验证脚本与截图（`.dbg/` 下 `verify-white-process-fix.mjs`、`tsbx-module-probe.mjs`、`edge-whitelist-baseline.mjs`、`mcp-cdp-evidence/`）。

### 8.2 WebView2Feedback（英文，Issue 讨论稿）

**Title**: WebView2 159 Evergreen: renderer is never created when a third-party non-Microsoft-signed DLL is injected into `msedgewebview2.exe` (CodeIntegrity 3033)

**Environment**

- Windows 11 Pro for Workstations `10.0.26300`
- WebView2 Evergreen `159.0.4402.78` (x64)
- Host: Tauri `2.11.2` / `wry 0.55.1` / `webview2-com 0.38.2`, app `ssh-echo 1.2.0`
- Launched as a child of a sandboxed shell (Tencent WorkBuddy `5.13.2`, sandbox `5.13.15`) which injects `tsbx.dll` (Authenticode valid, signed by Tencent, **not** Microsoft-signed) into child processes.

**Symptom**

The window opens blank. No `--type=renderer` process is ever created — only browser, gpu and two utility processes exist, all loading `tsbx.dll`. No Application Error or crash event is logged for `msedgewebview2.exe`.

**Events**

- `Microsoft-Windows-CodeIntegrity/Operational` ID 3033:
  `msedgewebview2.exe attempted to load ...\tsbx.dll that did not meet the Microsoft signing level requirements.`
- `Microsoft-Windows-Security-Mitigations/KernelMode` ID 12 at the same timestamps.

**Controls**

- Same machine, same 159 runtime, launching the identical exe from Explorer (outside the injecting session): renderer starts, page renders, and `--no-sandbox` is absent from all 5 WebView2 processes.
- Same session launching `msedge.exe` (excluded from injection by the sandbox): 16 processes, none loads `tsbx.dll`, works.
- Other 159-based apps (SearchHost, etc.) work normally.
- `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--no-sandbox` restores renderer creation, but Microsoft's 159 release notes advise against using it long-term.
- Granting AppContainer ACLs to the UDF, using a pinned 159 runtime via `WEBVIEW2_BROWSER_EXECUTABLE_FOLDER` (ignored by wry here), or upgrading Tauri/wry (no change to WebView2 options) made no difference.

**Questions**

1. Did 159 tighten signing-level/AppContainer enforcement for `msedgewebview2.exe` such that loading a non-Microsoft-signed injected DLL now aborts renderer creation entirely (instead of ignoring the DLL)?
2. Is there a supported way to exclude `msedgewebview2.exe` / WebView2 runtime processes from third-party injection, or to allow a specific signed module?
3. Could the failure be surfaced (diagnostic event/error) instead of silently producing no renderer?

We can provide a minimal repro and ETW/WER traces on request.

---

## 9. 附录：脚本与证据索引

以下文件均位于 `.dbg/`（已被 `.gitignore` 忽略，不属于发布产物）：

| 文件 | 用途 |
|---|---|
| `mcp-cdp-acceptance.mjs` | MCP 安全面板 20/20 真实交互验收脚本 |
| `mcp-cdp-evidence/*-result.json` | 各轮验收逐项结果（含两次 20/20） |
| `mcp-cdp-evidence/*.png` | 首页、MCP 面板、策略拦截卡片、已安装版渲染截图 |
| `launch-installed-nosandbox.ps1` | 工作台内临时启动绕过脚本 |
| `cdp-probe.mjs` / `cdp-diag.mjs` | CDP 命令支持与渲染进程诊断 |
| `sandbox-flag-probe.mjs` | 7 组细粒度沙箱参数探测 |
| `wry-args-probe.mjs` | wry 实际传给 WebView2 的命令行采集 |
| `installed-nosandbox-verify.mjs` / `wvfolder-check.mjs` | 已安装版渲染与固定版本运行时加载核查 |
| `plain-launch-check.mjs` / `acl-launch-check.mjs` | 普通启动与 ACL 授予后的沙箱渲染验证 |
| `verify-white-process-fix.mjs` | 重启会话后验证 `white_process` 白名单生效（无 `--no-sandbox` 且无注入） |
| `tsbx-module-probe.mjs` | 检查 WebView2 各子进程是否加载 `tsbx.dll` |
| `edge-whitelist-baseline.mjs` | 对照实验：已有 `**\msedge.exe` 白名单条目下 Edge 进程的 `tsbx.dll` 加载情况 |
| `tsbx-verbose-probe.mjs` | 尝试用 `LSBOX_LOG_FILE`/`LSBOX_LOG_LEVEL=verbose` 抓取注入明细日志（子进程环境无效） |
| `tsbx-rules-backup-20261227/` | 两份 `tsbx_rules.json` 的原始备份（用于回滚） |

临时下载的固定版本 CAB 与解压目录（约 1.4 GB）、crate 源码（约 5.8 MB）、隔离 ACL 测试目录均已清理；工作区干净、无残留进程。

---

## 10. 宿主侧改进：WebView2 ProcessFailed 友好提示（2026-12-30）

微软 WebView2 团队确认白屏根因是渲染进程启用 Windows CIG，拦截非微软签名的注入 DLL（`tsbx.dll`），并建议宿主监听 `ProcessFailed`，依据 `COREWEBVIEW2_PROCESS_FAILED_REASON_INTEGRITY_FAILURE`（枚举值 9）与 `ICoreWebView2ProcessFailedEventArgs3::FailureSourceModulePath` 给出明确提示，而不是静默白屏。

已实现（`src-tauri/src/webview_health.rs`）：

- 在 Tauri `setup` 中通过 `with_webview` 取得 `ICoreWebView2Controller::CoreWebView2()`，注册 `ProcessFailedEventHandler`；Windows 专用依赖 `webview2-com 0.38.2`、`windows 0.61`，非 Windows 为空实现。
- 判定同时覆盖 `reason == 9`、`FailureSourceModulePath` 非空、`STATUS_INVALID_IMAGE_HASH (0xC0000428)` 退出码，以兼容 Runtime 150 之前统一上报 `UNEXPECTED(0)` 的旧行为。
- 三层提示：CIG 场景弹一次原生消息对话框（白屏时仍可见）+ 系统通知 + `ssh://webview-process-failed` 事件与 `webview_health_last_failure` 命令缓存；前端 `App.tsx` 用持久告警条显示被拦截模块路径与排除 `msedgewebview2.exe` 的建议（中英 i18n）。

验证：

- `cargo test --lib`：96 passed（新增 `webview_health` 5 项单测）；
- `vitest run`：154 passed（新增事件监听与缓存命令 2 项测试）；
- 真实链路：debug 版启动日志确认 `WebView2 ProcessFailed handler registered (token=20)`；通过 CDP `Page.crash` 触发真实 `ProcessFailed`，日志输出 `reason=crashed (3) kind=renderProcessExited`，重载页面后前端通过缓存事件自动显示持久告警条。CIG 专属分支（原生对话框 + `FailureSourceModulePath`）由单测与代码路径覆盖；本机注入排除规则已生效，故未再复现 3033。

### 10.1 Debug 构建受控自检开关

本机 WorkBuddy 升级到 5.14.2（sandbox 5.14.10）后，注入 DLL 已带有效腾讯 EV 签名并能加载进 WebView2，不再产生 CIG 3033，无法直接复现真实拦截。为仍能可视化验收「原生对话框 + 系统通知 + 持久告警条」三层提示，在 `#[cfg(debug_assertions)]` 下加入受控自检（release 构建完全不包含该代码）：

```bash
SSH_ECHO_TEST_INTEGRITY_FAILURE=1 \
SSH_ECHO_TEST_FAILURE_MODULE='D:/probe/tsbx-unsigned.dll' \
./src-tauri/target/debug/ssh-echo.exe
```

- `SSH_ECHO_TEST_INTEGRITY_FAILURE=1`（或 `true`）才会触发；未设置时无任何副作用。
- `SSH_ECHO_TEST_FAILURE_MODULE` 可选，省略时使用默认 `tsbx.dll` 示例路径。
- 延迟 1.5 秒后构造 `reason=integrityFailure(9)`、`exitCode=STATUS_INVALID_IMAGE_HASH` 的失败对象，复用同一 `build_failure` / `record_failure` 路径。

实测结果：原生对话框标题 `SSH ECHO - WebView2 被安全策略拦截`，正文含被拦截模块路径与排除 `msedgewebview2.exe` 建议；关闭弹框后前端 `sticky` 告警条显示同一模块路径与建议，`webview_health_last_failure` 返回完整结构化事件（`.dbg/self-test-dialog-1313670.png`、`.dbg/self-test-banner-final.png`）。
