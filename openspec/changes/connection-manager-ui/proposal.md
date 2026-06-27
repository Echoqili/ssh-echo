# 连接配置管理 UI

## Why

加密连接库已在后端实现，但首页目前把“已保存连接”和“当前会话”混在同一个“最近连接”网格里，且只支持连接和删除，无法：

- 按名称 / 主机 / 标签搜索
- 编辑已保存连接的字段或标签
- 直观区分“已保存”与“临时会话”
- 管理主密码（解锁 / 修改密码）

这导致用户保存的连接多了之后很难快速找到目标，密码或密钥变更后也只能删除重建。

## What Changes

- **A. 独立的“已保存连接”区域**：在首页拆分出 Saved Connections 区块，与 Active Sessions 区分开。
- **B. 搜索与过滤**：提供搜索框，实时按名称、主机、标签过滤已保存连接。
- **C. 编辑功能**：为每个已保存连接添加编辑入口，复用新建连接对话框作为编辑表单。
- **D. 标签展示与编辑**：在卡片上显示标签，编辑弹窗中可增删标签（逗号分隔）。
- **E. 主密码管理**：在连接库区域提供“修改主密码”按钮，调用现有 save/load 重新加密整个库。

## Capabilities Affected

- **`connection-library`** — 新增对保存连接的查询、编辑、标签、主密码管理需求。

No new capabilities introduced. No breaking changes to existing data formats.

## Impact

- **Modified files**:
  - `src/pages/HomePage.tsx` — 连接库 UI、搜索、编辑弹窗
  - `src/stores/connectionStore.ts` — 新增搜索、修改主密码能力
  - `src/lib/tauri.ts` — 确认类型，可能补充辅助类型
  - `src/i18n/locales/zh-CN.json` / `en-US.json` — 新增文案
- **Dependencies**: 无新增依赖。
- **Migration**: 无；已有加密存储格式不变。
