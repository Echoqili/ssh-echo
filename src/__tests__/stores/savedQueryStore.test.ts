import { describe, it, expect, beforeEach } from "vitest";
import { useSavedQueryStore } from "@/stores/savedQueryStore";

describe("savedQueryStore", () => {
  beforeEach(() => {
    // 重置 store 到初始状态，避免测试间污染
    useSavedQueryStore.setState({ queries: [] });
  });

  it("初始为空", () => {
    expect(useSavedQueryStore.getState().queries).toEqual([]);
  });

  it("add 添加条目并返回", () => {
    const q = useSavedQueryStore.getState().add({
      name: "select all users",
      sql: "SELECT * FROM users;",
    });
    expect(q.id).toBeDefined();
    expect(q.name).toBe("select all users");
    expect(q.createdAt).toBeGreaterThan(0);
    expect(useSavedQueryStore.getState().queries).toHaveLength(1);
  });

  it("remove 删除条目", () => {
    const q = useSavedQueryStore.getState().add({ name: "a", sql: "SELECT 1" });
    useSavedQueryStore.getState().remove(q.id);
    expect(useSavedQueryStore.getState().queries).toHaveLength(0);
  });

  it("markUsed 记录 lastUsedAt", () => {
    const q = useSavedQueryStore.getState().add({ name: "a", sql: "SELECT 1" });
    useSavedQueryStore.getState().markUsed(q.id);
    const updated = useSavedQueryStore.getState().queries[0];
    expect(updated.lastUsedAt).toBeGreaterThan(0);
  });

  it("byConn: 当前连接优先 + 通用补底", () => {
    useSavedQueryStore.getState().add({ name: "conn-A", sql: "SELECT 1", connId: "A" });
    useSavedQueryStore.getState().add({ name: "generic", sql: "SELECT 2" });
    useSavedQueryStore.getState().add({ name: "conn-B", sql: "SELECT 3", connId: "B" });

    const forA = useSavedQueryStore.getState().byConn("A");
    expect(forA[0].name).toBe("conn-A");
    expect(forA[1].name).toBe("generic");
    expect(forA).toHaveLength(2);
  });

  it("byConn: 无 connId 时返回全部", () => {
    useSavedQueryStore.getState().add({ name: "a", sql: "SELECT 1" });
    useSavedQueryStore.getState().add({ name: "b", sql: "SELECT 2" });
    expect(useSavedQueryStore.getState().byConn(undefined)).toHaveLength(2);
  });

  it("update 修改字段", () => {
    const q = useSavedQueryStore.getState().add({ name: "old", sql: "SELECT 1" });
    useSavedQueryStore.getState().update(q.id, { name: "new" });
    expect(useSavedQueryStore.getState().queries[0].name).toBe("new");
    expect(useSavedQueryStore.getState().queries[0].sql).toBe("SELECT 1");
  });
});
