# Tasks: v1.0 生产就绪硬化

> 本表由 `/opsx:propose` 生成，编码阶段仅作为执行蓝图，**不得修改本文档内容**。

| ID | 优先级 | 依赖 | 任务描述 | 验收标准 | 估算 |
|----|--------|------|----------|----------|------|
| T1 | P0 | - | 审计并修复 S0 阻断缺陷 | 列出 3 个以上 S0 项并修复；`cargo clippy`、`pnpm lint` 全绿 | 4h |
| T2 | P0 | - | 敏感信息落盘/日志审计 | 全局搜索 `password`、`private_key`、`master_pw`，确认无硬编码/无打印到日志；新增 `security::secret` 敏感字段过滤 helper | 3h |
| T3 | P0 | - | 修复远程转发停止逻辑 | 替换 `sleep(MAX/4)` 占位任务；停止时调用 `cancel_tcpip_forward` 并 abort 任务；VM 验证端口释放 | 4h |
| T4 | P0 | T2 | 连接配置导出加密 JSON | 后端 `connection_export` + 前端 UI；导出的 JSON 解密后数据一致 | 4h |
| T5 | P0 | T2 | 连接配置导入加密 JSON | 后端 `connection_import` + 前端 UI；支持合并/覆盖；导入后 UI 刷新 | 4h |
| T6 | P0 | T2 | 主密码 Keychain 存取 | 后端 `keyring` 封装；前端“记住主密码”复选框；启动自动解锁 | 5h |
| T7 | P1 | T6 | 全局错误兜底与后端错误 toast | `AppErrorBoundary` 升级；新增 `ssh://error` 事件；所有 Tauri 命令错误 toast 提示 | 4h |
| T8 | P1 | - | Rust 集成测试补强 | `session` 生命周期 + `port_forward` 至少 2 个集成测试通过 | 5h |
| T9 | P1 | - | 前端关键模块单元测试 | `commandStore`、`connectionStore`、Terminal 历史导航至少各 1 个测试 | 4h |
| T10 | P1 | - | Playwright E2E smoke 扩展 | 覆盖首页 → 连接 → 终端执行命令 → 断开（可用 mock 或 VM） | 5h |
| T11 | P1 | - | Tauri 发布 CI（Windows） | `.github/workflows/release.yml`；push tag 时产出 `.msi`/`.exe` artifact | 5h |
| T12 | P2 | T11 | macOS/Linux CI 构建矩阵 | CI 中增加矩阵；失败标记 `continue-on-error` 不影响发布 | 3h |
| T13 | P2 | - | 本地日志落盘 | `tracing-appender` 配置；前端“查看日志”入口 | 3h |
| T14 | P0 | - | README / CHANGELOG / 安装说明更新 | README 含功能矩阵、下载链接、 build 说明；CHANGELOG v1.0 条目 | 3h |
| T15 | P0 | T1-T14 | 端到端 smoke 与 redline-check | 本地/VM 跑通完整 smoke；`/redline-check` 无阻断项 | 4h |

## 依赖图

```text
T1  T2
│   │
│   ├──> T4
│   ├──> T5
│   └──> T6 ──> T7
│
T3 ─────────────────────> T15
T8 ─────────────────────> T15
T9 ─────────────────────> T15
T10 ────────────────────> T15
T11 ──> T12 ────────────> T15
T13 ────────────────────> T15
T14 ────────────────────> T15
```
