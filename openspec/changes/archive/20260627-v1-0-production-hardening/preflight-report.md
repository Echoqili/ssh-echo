:change: openspec/changes/20260627-v1-0-production-hardening

# Pre-flight Report

- gate_mode: auto-review
- risk_level: medium
- verdict: pass
- confidence: 0.85
- tools:
  - name: spec-consistency-check
    cmd: LLM context audit
    exit_code: 0
- findings: []
- awaiting_human_opt_in: true

## 审核结论

本 change 为跨领域生产就绪硬化，未新增大型业务功能，主要涉及：
- 现有缺陷修复（远程转发停止、敏感信息审计）
- 用户体验补齐（连接库导出/导入、Keychain 记住主密码、错误提示）
- 工程基建（测试补强、CI 发布、文档）

规范一致性检查通过：
- `proposal.md` 5 条验收标准（AC-1 ~ AC-5）在 `features/*.feature` 中均有对应 Scenario；
- `tasks.md` 15 个任务覆盖全部 FR 与 AC，依赖图无环；
- `design.md` 技术选型与现有栈一致，未引入新语言运行时；
- `specs/release-engineering/spec.md` 与 `proposal.md` 发布工程要求一致。

因涉及安全（主密码/私钥存储）和发布工程，风险等级评定为 **medium**。按思考模式默认规则，智能校验通过后进入 `/opsx:apply`，但仍需用户显式 opt-in（回复“通过 / 进入 apply / ok”）。

## Gate Switch Log

- 2026-06-27: 默认 `auto-review`（思考模式），未切换。
