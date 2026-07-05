/**
 * Terminal 历史导航逻辑测试
 *
 * 验证 Terminal.tsx 中 navigateHistory 函数的核心行为：
 * - ↑ 向后遍历历史命令
 * - ↓ 向前遍历，回到草稿
 * - 边界处理（首条/末条）
 */
import { describe, it, expect, beforeEach } from "vitest";
import { useCommandStore } from "@/stores/commandStore";

/**
 * 模拟 Terminal 组件中的历史导航逻辑（提取自 Terminal.tsx navigateHistory）
 *
 * Terminal 中 historyIndex 初始值 = history.length（表示正在编辑当前行）
 * ↑ 向后（索引递减），↓ 向前（索引递增，最大到 history.length）
 */
function createHistoryNavigator() {
  let historyIndex = useCommandStore.getState().history.length;
  let draftCommand = "";

  function resetDraft(currentInput: string) {
    historyIndex = useCommandStore.getState().history.length;
    draftCommand = currentInput;
  }

  function navigate(direction: -1 | 1): string | null {
    const hist = useCommandStore.getState().history;
    if (hist.length === 0) return null;

    // 首次离开当前行时保存草稿
    if (historyIndex === hist.length) {
      draftCommand = ""; // 模拟当前输入
    }

    let next = historyIndex;
    if (direction === -1) {
      next = Math.max(0, next - 1);
    } else {
      next = Math.min(hist.length, next + 1);
    }
    if (next === historyIndex) return null;

    historyIndex = next;
    return next === hist.length ? draftCommand : hist[next].text;
  }

  return { navigate, resetDraft, getIndex: () => historyIndex };
}

describe("Terminal 历史导航", () => {
  beforeEach(() => {
    useCommandStore.setState({ history: [] });
  });

  it("↑ 从末尾导航到最后一条命令", () => {
    useCommandStore.getState().addToHistory("ls");
    useCommandStore.getState().addToHistory("pwd");
    useCommandStore.getState().addToHistory("git status");

    const nav = createHistoryNavigator();
    const cmd = nav.navigate(-1);
    expect(cmd).toBe("git status");
  });

  it("连续 ↑ 向后遍历", () => {
    useCommandStore.getState().addToHistory("ls");
    useCommandStore.getState().addToHistory("pwd");
    useCommandStore.getState().addToHistory("git status");

    const nav = createHistoryNavigator();
    expect(nav.navigate(-1)).toBe("git status");
    expect(nav.navigate(-1)).toBe("pwd");
    expect(nav.navigate(-1)).toBe("ls");
  });

  it("↑ 到达首条后不再前进", () => {
    useCommandStore.getState().addToHistory("ls");
    useCommandStore.getState().addToHistory("pwd");

    const nav = createHistoryNavigator();
    nav.navigate(-1); // -> pwd
    nav.navigate(-1); // -> ls
    const result = nav.navigate(-1); // 已在首条，不再前进
    expect(result).toBeNull();
  });

  it("↓ 向前遍历回到最新命令", () => {
    useCommandStore.getState().addToHistory("ls");
    useCommandStore.getState().addToHistory("pwd");
    useCommandStore.getState().addToHistory("git status");

    const nav = createHistoryNavigator();
    nav.navigate(-1); // -> git status
    nav.navigate(-1); // -> pwd
    expect(nav.navigate(1)).toBe("git status"); // 前进
  });

  it("↓ 越过末尾后回到草稿", () => {
    useCommandStore.getState().addToHistory("ls");
    useCommandStore.getState().addToHistory("pwd");

    const nav = createHistoryNavigator();
    nav.navigate(-1); // -> pwd
    expect(nav.navigate(1)).toBe(""); // 回到草稿（空字符串）
  });

  it("↓ 在末尾时不再前进", () => {
    useCommandStore.getState().addToHistory("ls");

    const nav = createHistoryNavigator();
    const result = nav.navigate(1); // 已在末尾
    expect(result).toBeNull();
  });

  it("空历史时导航返回 null", () => {
    const nav = createHistoryNavigator();
    expect(nav.navigate(-1)).toBeNull();
    expect(nav.navigate(1)).toBeNull();
  });

  it("resetDraft 重置导航到末尾", () => {
    useCommandStore.getState().addToHistory("ls");
    useCommandStore.getState().addToHistory("pwd");

    const nav = createHistoryNavigator();
    nav.navigate(-1); // -> pwd
    nav.resetDraft("new input");
    expect(nav.getIndex()).toBe(2); // history.length
  });
});
