/**
 * 标签顺序工具（纯函数，便于单测）。
 *
 * 终端页的标签是一个 sessionId 数组，拖拽重排 / 关闭其他 / 关闭右侧
 * 等操作本质上都是对这个数组的下标变换。
 */

/**
 * 将 `fromIndex` 处的元素移动到 `toIndex`（在「移除后」的数组中插入）。
 *
 * - 越界或相同下标：原样返回（新数组）。
 * - 调用方通常先用「源下标 < 目标下标则目标减一」修正，见 TerminalPage。
 */
export function moveTab(tabs: string[], fromIndex: number, toIndex: number): string[] {
  if (fromIndex < 0 || fromIndex >= tabs.length) return tabs.slice();
  if (toIndex < 0 || toIndex >= tabs.length) return tabs.slice();
  if (fromIndex === toIndex) return tabs.slice();
  const next = tabs.slice();
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

/**
 * 返回除 `keepId` 之外的所有标签 id（用于「关闭其他」）。
 */
export function tabsExcept(tabs: string[], keepId: string): string[] {
  return tabs.filter((id) => id !== keepId);
}

/**
 * 返回 `keepId` 之后的所有标签 id（用于「关闭右侧」）。
 */
export function tabsAfter(tabs: string[], keepId: string): string[] {
  const idx = tabs.indexOf(keepId);
  if (idx < 0) return [];
  return tabs.slice(idx + 1);
}
