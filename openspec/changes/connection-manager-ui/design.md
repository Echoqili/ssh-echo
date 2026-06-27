# 连接配置管理 UI — Design

## Context

- `src/stores/connectionStore.ts` 已提供 `connections`、`load`、`save`、`add`、`update`、`remove`。
- `src/pages/HomePage.tsx` 当前把 `connections` 与 `sessions` 合并显示在“最近连接”区域。
- 新建连接对话框已包含完整的 SSH 表单，可复用为编辑弹窗。

## Goals / Non-Goals

**Goals**
- 首页清晰拆分“已保存连接”与“当前会话”。
- 已保存连接支持按名称、主机、标签搜索。
- 已保存连接支持编辑全部字段和标签。
- 支持修改主密码。

**Non-Goals**
- 不引入文件夹 / 分组（后续可扩展）。
- 不实现连接导入/导出的新格式（复用现有 ssh/config 导入）。
- 不实现自动同步/云备份。

## Decisions

1. **复用新建连接弹窗**：把 `open` 状态扩展为 `open: false | 'create' | 'edit'`，编辑时预填充表单并传入 `editingId`。
2. **搜索实现**：在 `connectionStore` 新增 `search(query)` selector，不引入新依赖；搜索框使用受控状态。
3. **标签编辑**：输入框用逗号分隔标签，保存时拆分为数组并 trim。
4. **主密码修改**：提供独立弹窗，先验证旧密码（load），再用新密码（save）重新加密；失败时保持原库不变。
5. **保存时机**：编辑完成后立即 `save(masterPassword)`，确保加密库存储最新数据。

## Risks / Trade-offs

- 编辑连接后立即 `save` 会触发完整加密写入，连接数很多时可能有轻微 I/O 开销，但连接配置通常很小。
- 当前 `connectionStore` 的 `loaded` 仅用于解锁流程，搜索不依赖 `loaded`，未解锁时连接列表为空。
