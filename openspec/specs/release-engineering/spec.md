# Release Engineering Spec

## 1. 目标

定义 ssh-echo 从"开发可用"到"可发布安装包"的工程规范，包括构建、签名、更新、发布文档和质量门禁。

## 2. 构建流程

- 使用 Tauri CLI (`tauri build`) 产出平台安装包。
- CI 触发条件：
  - `push` 到 `main` 分支：产出 nightly artifact，不上传 Release；
  - 推送 `v*` tag：产出正式版安装包并创建 GitHub Release draft。

## 3. 平台矩阵

| 平台 | 优先级 | 产物 |
|------|--------|------|
| Windows 10/11 x64 | P0 | `.msi`, `.exe` |
| macOS Apple Silicon / Intel | P1 | `.dmg`, `.app` |
| Linux x64 (AppImage + deb) | P1 | `.AppImage`, `.deb` |

- P1 平台构建失败不阻塞发布，但需在 CHANGELOG 标注"实验性支持"。

## 4. 签名策略

- Windows：优先使用代码签名证书（EV/OV）；无证书时使用自签名测试证书，README 明确提示"Windows SmartScreen 可能拦截"。
- macOS：使用 Apple Developer ID 公证；开发阶段允许用户右键"打开"。
- Linux：AppImage 不强制签名，依赖包管理器校验。

## 5. 自动更新

- 使用 Tauri Updater（已内置），检查 `updates.json` 或 GitHub Release assets。
- v1.0 至少实现"检查到新版本时提示用户"，不要求静默自动更新。

## 6. 发布前 checklist

- [ ] `cargo test`、`pnpm test:unit`、`pnpm test:e2e` 全部通过
- [ ] `cargo clippy --all-targets -- -D warnings` 全绿
- [ ] `pnpm lint`、`pnpm type-check` 全绿
- [ ] secret-scan 无敏感信息泄露
- [ ] 手动 smoke：连接 → 终端 → SFTP → 端口转发 → 断开
- [ ] README / CHANGELOG 已更新
- [ ] 安装包可在干净 VM 中安装并启动
- [ ] Windows debug 构建完成 WebView2 CIG 提示自检（用法见 6.1），原生对话框、系统通知、持久告警条与 `webview_health_last_failure` 缓存一致；release 构建不含自检入口

### 6.1 WebView2 CIG 提示自检（仅 debug 构建）

当开发机已排除 `msedgewebview2.exe` 注入、无法复现真实 CodeIntegrity 3033 时，用受控开关验证 `ProcessFailed` 提示链路（与真实失败共用 `build_failure` / `record_failure`）：

```bash
pnpm build
cargo build --manifest-path src-tauri/Cargo.toml
SSH_ECHO_TEST_INTEGRITY_FAILURE=1 \
SSH_ECHO_TEST_FAILURE_MODULE='D:/probe/tsbx-unsigned.dll' \
./src-tauri/target/debug/ssh-echo.exe
```

- `SSH_ECHO_TEST_INTEGRITY_FAILURE=1`（或 `true`）才启用；`SSH_ECHO_TEST_FAILURE_MODULE` 可选，省略时使用默认 `tsbx.dll` 示例路径；启动约 1.5 秒后触发一次 `reason=integrityFailure(9)`、`exitCode=STATUS_INVALID_IMAGE_HASH` 的模拟失败。
- 验收点：原生对话框标题 `SSH ECHO - WebView2 被安全策略拦截`（正文含被拦截模块路径与排除 `msedgewebview2.exe` 建议、不使用 `--no-sandbox` 提示）、系统通知、`ssh://webview-process-failed` 事件与 `webview_health_last_failure` 缓存、前端 sticky 告警条四者信息一致。
- 该入口在 `#[cfg(debug_assertions)]` 下编译，release 安装包不包含；对应单测 `debug_self_test_is_opt_in`、`debug_self_test_reuses_integrity_notice_path` 需全绿。

## 7. 质量门禁

- CI 必须包含 lint、type-check、单元测试、Tauri build。
- Release CI 必须产出 artifact 并校验 checksum。
- 高风险变更（涉及安全/发布/数据迁移）需人工复核后才能打 tag。
