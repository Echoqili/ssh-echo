:global: openspec/specs/release-engineering/spec.md
:change: openspec/changes/20260627-v1-0-production-hardening

# Release Engineering Spec

## 1. 目标

定义 ssh-echo 从“开发可用”到“可发布安装包”的工程规范，包括构建、签名、更新、发布文档和质量门禁。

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

- P1 平台构建失败不阻塞发布，但需在 CHANGELOG 标注“实验性支持”。

## 4. 签名策略

- Windows：优先使用代码签名证书（EV/OV）；无证书时使用自签名测试证书，README 明确提示“Windows SmartScreen 可能拦截”。
- macOS：使用 Apple Developer ID 公证；开发阶段允许用户右键“打开”。
- Linux：AppImage 不强制签名，依赖包管理器校验。

## 5. 自动更新

- 使用 Tauri Updater（已内置），检查 `updates.json` 或 GitHub Release assets。
- v1.0 至少实现“检查到新版本时提示用户”，不要求静默自动更新。

## 6. 发布前 checklist

- [ ] `cargo test`、`pnpm test:unit`、`pnpm test:e2e` 全部通过
- [ ] `cargo clippy --all-targets -- -D warnings` 全绿
- [ ] `pnpm lint`、`pnpm type-check` 全绿
- [ ] secret-scan 无敏感信息泄露
- [ ] 手动 smoke：连接 → 终端 → SFTP → 端口转发 → 断开
- [ ] README / CHANGELOG 已更新
- [ ] 安装包可在干净 VM 中安装并启动

## 7. 质量门禁

- CI 必须包含 lint、type-check、单元测试、Tauri build。
- Release CI 必须产出 artifact 并校验 checksum。
- 高风险变更（涉及安全/发布/数据迁移）需人工复核后才能打 tag。
