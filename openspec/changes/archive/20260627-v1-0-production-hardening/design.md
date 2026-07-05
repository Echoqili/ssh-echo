# Design: v1.0 生产就绪硬化

## 1. 架构概览

本次变更横跨前端 UI、Tauri 后端命令、Rust 业务层、CI/CD 与文档。整体采用“**先审计 → 再补齐 → 后加固 → 最终发布工程**”的流水线：

```text
┌─────────────────────────────────────────────────────────────┐
│  前端 (React + Zustand)                                      │
│  ├── 连接管理页：导出/导入 JSON UI                           │
│  ├── 主密码弹窗：增加“记住密码”复选框                         │
│  └── App.tsx：ErrorBoundary + 后端错误事件监听               │
├─────────────────────────────────────────────────────────────┤
│  Tauri 命令层 (src-tauri/src/lib.rs / commands)              │
│  ├── connection_export / connection_import                   │
│  ├── keychain_set / keychain_get / keychain_delete           │
│  └── remote_forward_stop（完善 cancel 回调）                 │
├─────────────────────────────────────────────────────────────┤
│  Rust 业务层                                                 │
│  ├── ssh/port_forward.rs：用 notify 任务替换 sleep 占位       │
│  ├── connection/crypto.rs：导出/导入加密 JSON 封装            │
│  └── security/secret.rs：敏感字段审计 helper                  │
├─────────────────────────────────────────────────────────────┤
│  测试                                                        │
│  ├── Rust integration tests（session lifecycle / forward）   │
│  ├── 前端 store 单元测试                                      │
│  └── Playwright E2E smoke                                    │
├─────────────────────────────────────────────────────────────┤
│  CI/CD (.github/workflows/release.yml)                       │
│  ├── Tauri build matrix (Windows / macOS / Linux)            │
│  └── artifact upload + release draft                         │
└─────────────────────────────────────────────────────────────┘
```

## 2. 技术选型

| 层级 | 选型 | 理由 |
|------|------|------|
| Keychain | `keyring` crate | 跨平台（Windows Credential Manager / macOS Keychain / Linux Secret Service），API 简单 |
| 测试（Rust） | `tokio::test` + `tempfile` + `mockall` | 异步集成测试、临时目录、可 mock SSH client |
| 测试（前端） | Vitest + Testing Library + MSW | 已有基础设施，无需新依赖 |
| E2E | Playwright | 已接入，扩展 happy-path smoke |
| CI | GitHub Actions + `tauri-apps/tauri-action` | 官方维护，支持多平台构建与上传 |
| 日志 | `tracing` + `tracing-appender` | Rust 侧统一日志落盘，前端通过 Tauri 命令读取 |

## 3. 模块划分

| 模块 | 职责 | 关键接口/文件 |
|------|------|--------------|
| `connection::export` | 加密连接库导出为 JSON | `export_to_file(configs, path, master_pw)` |
| `connection::import` | 从加密 JSON 导入并合并/覆盖 | `import_from_file(path, master_pw, merge)` |
| `security::keychain` | 主密码钥匙串存取 | `set_master_password(pw)` / `get_master_password()` |
| `ssh::port_forward` | 远程转发生命周期修复 | `set_remote_cancel` + 取消时 abort + cancel_tcpip_forward |
| `frontend::error` | 全局错误处理 | `AppErrorBoundary` + `listen("ssh://error")` |
| `ci::release` | 构建与发布 | `.github/workflows/release.yml` |

## 4. 数据模型 / API 契约

### 4.1 连接配置导出 JSON 结构
```json
{
  "version": 1,
  "salt": "base64...",
  "nonce": "base64...",
  "ciphertext": "base64...",
  "kdf": "argon2id"
}
```
- `ciphertext` 解密后是 `SavedConnection[]` 的 JSON 字符串。
- 导出时强制要求用户输入主密码确认，防止误导出未加密数据。

### 4.2 Keychain 条目
- Service: `com.echoqili.ssh-echo`
- Account: `master-password`
- Value: 用户主密码明文（由系统钥匙串本身加密）。

### 4.3 后端错误事件
- 事件名：`ssh://error`
- Payload：`{ sessionId?: string, command?: string, message: string }`
- 前端监听后展示 `toast.error(message)`。

## 5. 错误处理与日志

- Rust 命令返回 `Result<T, String>`；对于用户可见错误，在命令内部转换后同时通过事件通道推送。
- 新增 `src-tauri/src/error.rs` 统一错误类型，包含 `UserFacing(String)` 变体。
- 日志目录：`%APPDATA%/ssh-echo/logs/ssh-echo.{YYYY-MM-DD}.log`（按天轮转，保留 7 天）。
- Sentry 已接入，崩溃自动上报；本阶段补充 source map 上传脚本。

## 6. 测试策略

- **单元测试**：命令历史 navigation、connectionStore import/export、crypto 加解密。
- **集成测试（Rust）**：
  - `session_connect_disconnect`：连接内存 mock server 后断开，断言资源释放；
  - `port_forward_local_and_remote`：监听本地端口，请求远程转发，停止后断言监听释放。
- **E2E smoke**：连接 VM → 终端执行 `echo ok` → SFTP 列出 `/tmp` → 添加本地转发 → 断开。

## 7. 风险与降级方案

| 风险 | 影响 | 应对措施 |
|------|------|----------|
| `keyring` 在某些 Linux 桌面不可用 | AC-2 无法实现 | 降级为“记住主密码到加密本地文件（可选）”，UI 提示安全级别降低 |
| CI Tauri 构建慢/失败 | 无法产出安装包 | 先在 Windows 跑通，macOS/Linux 标记为 `continue-on-error: true` |
| 代码签名证书缺失 | 安装包报未知发布者 | 文档说明；CI 使用自签名测试证书占位 |
| 远程转发 cancel 回调仍存 race | 端口偶发未释放 | 增加重试 + 超时，失败后 toast 提示用户手动检查 |
