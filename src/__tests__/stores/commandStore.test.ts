import { describe, it, expect, beforeEach } from "vitest";
import { useCommandStore } from "@/stores/commandStore";

describe("commandStore", () => {
  beforeEach(() => {
    useCommandStore.setState({ history: [] });
  });

  it("addToHistory 添加新命令", () => {
    useCommandStore.getState().addToHistory("ls -la");
    const h = useCommandStore.getState().history;
    expect(h).toHaveLength(1);
    expect(h[0].text).toBe("ls -la");
    expect(h[0].frequency).toBe(1);
  });

  it("addToHistory 重复命令递增频率", () => {
    useCommandStore.getState().addToHistory("git status");
    useCommandStore.getState().addToHistory("git status");
    useCommandStore.getState().addToHistory("git status");
    const h = useCommandStore.getState().history;
    expect(h).toHaveLength(1);
    expect(h[0].frequency).toBe(3);
  });

  it("searchHistory 按频率降序排序", () => {
    useCommandStore.getState().addToHistory("ls");
    useCommandStore.getState().addToHistory("ls");
    useCommandStore.getState().addToHistory("ls");
    useCommandStore.getState().addToHistory("pwd");
    useCommandStore.getState().addToHistory("pwd");

    const results = useCommandStore.getState().searchHistory("", 10);
    expect(results[0].text).toBe("ls");
    expect(results[0].frequency).toBe(3);
    expect(results[1].text).toBe("pwd");
    expect(results[1].frequency).toBe(2);
  });

  it("searchHistory 按查询过滤", () => {
    useCommandStore.getState().addToHistory("docker ps");
    useCommandStore.getState().addToHistory("docker images");
    useCommandStore.getState().addToHistory("kubectl get pods");

    const results = useCommandStore.getState().searchHistory("docker");
    expect(results).toHaveLength(2);
    expect(results.every((r) => r.text.includes("docker"))).toBe(true);
  });

  it("searchHistory 大小写不敏感", () => {
    useCommandStore.getState().addToHistory("Docker PS");
    const results = useCommandStore.getState().searchHistory("docker ps");
    expect(results).toHaveLength(1);
  });

  it("searchHistory 尊重 limit 参数", () => {
    for (let i = 0; i < 10; i++) {
      useCommandStore.getState().addToHistory(`cmd-${i}`);
    }
    const results = useCommandStore.getState().searchHistory("cmd", 3);
    expect(results).toHaveLength(3);
  });

  it("clearHistory 清空历史", () => {
    useCommandStore.getState().addToHistory("ls");
    useCommandStore.getState().addToHistory("pwd");
    useCommandStore.getState().clearHistory();
    expect(useCommandStore.getState().history).toHaveLength(0);
  });

  it("历史最多保留 500 条", () => {
    for (let i = 0; i < 510; i++) {
      useCommandStore.getState().addToHistory(`cmd-${i}`);
    }
    expect(useCommandStore.getState().history).toHaveLength(500);
  });
});
