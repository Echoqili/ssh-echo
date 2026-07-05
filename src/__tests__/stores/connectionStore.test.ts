import { describe, it, expect, beforeEach, vi } from "vitest";

// Mock Tauri API — connectionStore 调用 connectionApi / keychainApi
vi.mock("@/lib/tauri", () => ({
  connectionApi: {
    save: vi.fn().mockResolvedValue(undefined),
    load: vi.fn().mockResolvedValue([]),
    hasStore: vi.fn().mockResolvedValue(false),
    export: vi.fn().mockResolvedValue(undefined),
    import: vi.fn().mockResolvedValue([]),
  },
  keychainApi: {
    setMasterPassword: vi.fn().mockResolvedValue(undefined),
    getMasterPassword: vi.fn().mockResolvedValue(null),
    hasMasterPassword: vi.fn().mockResolvedValue(false),
    deleteMasterPassword: vi.fn().mockResolvedValue(undefined),
  },
  listenSshError: vi.fn().mockResolvedValue(() => {}),
}));

import { useConnectionStore } from "@/stores/connectionStore";
import type { SavedConnection } from "@/lib/tauri";

function sampleConn(overrides: Partial<SavedConnection> = {}): SavedConnection {
  return {
    id: "c1",
    name: "test-server",
    host: "192.168.1.100",
    port: 22,
    user: "root",
    authMethod: "password",
    password: "secret",
    tags: ["test"],
    ...overrides,
  };
}

describe("connectionStore", () => {
  beforeEach(() => {
    useConnectionStore.setState({
      connections: [],
      loaded: false,
      masterPassword: null,
      rememberMasterPassword: false,
    });
  });

  it("add 在列表头部插入连接", () => {
    useConnectionStore.getState().add(sampleConn({ id: "c1" }));
    useConnectionStore.getState().add(sampleConn({ id: "c2", name: "dev" }));
    const conns = useConnectionStore.getState().connections;
    expect(conns).toHaveLength(2);
    expect(conns[0].id).toBe("c2");
    expect(conns[1].id).toBe("c1");
  });

  it("update 按 id 修改字段", () => {
    useConnectionStore.getState().add(sampleConn({ id: "c1", name: "old" }));
    useConnectionStore.getState().update("c1", { name: "new-name", host: "10.0.0.1" });
    const conn = useConnectionStore.getState().connections[0];
    expect(conn.name).toBe("new-name");
    expect(conn.host).toBe("10.0.0.1");
    expect(conn.port).toBe(22); // 其他字段不变
  });

  it("update 不存在的 id 不报错", () => {
    useConnectionStore.getState().add(sampleConn({ id: "c1" }));
    useConnectionStore.getState().update("nonexistent", { name: "x" });
    expect(useConnectionStore.getState().connections).toHaveLength(1);
  });

  it("remove 按 id 删除", () => {
    useConnectionStore.getState().add(sampleConn({ id: "c1" }));
    useConnectionStore.getState().add(sampleConn({ id: "c2" }));
    useConnectionStore.getState().remove("c1");
    const conns = useConnectionStore.getState().connections;
    expect(conns).toHaveLength(1);
    expect(conns[0].id).toBe("c2");
  });

  it("search 按 name 过滤", () => {
    useConnectionStore.getState().add(sampleConn({ id: "c1", name: "prod-web" }));
    useConnectionStore.getState().add(sampleConn({ id: "c2", name: "dev-db" }));
    const results = useConnectionStore.getState().search("prod");
    expect(results).toHaveLength(1);
    expect(results[0].id).toBe("c1");
  });

  it("search 按 host 过滤", () => {
    useConnectionStore.getState().add(sampleConn({ id: "c1", host: "10.0.0.1" }));
    useConnectionStore.getState().add(sampleConn({ id: "c2", host: "192.168.1.1" }));
    const results = useConnectionStore.getState().search("192");
    expect(results).toHaveLength(1);
    expect(results[0].id).toBe("c2");
  });

  it("search 按 tag 过滤", () => {
    useConnectionStore.getState().add(sampleConn({ id: "c1", tags: ["staging"] }));
    useConnectionStore.getState().add(sampleConn({ id: "c2", tags: ["prod"] }));
    const results = useConnectionStore.getState().search("prod");
    expect(results).toHaveLength(1);
    expect(results[0].id).toBe("c2");
  });

  it("search 空查询返回全部", () => {
    useConnectionStore.getState().add(sampleConn({ id: "c1" }));
    useConnectionStore.getState().add(sampleConn({ id: "c2" }));
    expect(useConnectionStore.getState().search("")).toHaveLength(2);
  });

  it("search 大小写不敏感", () => {
    useConnectionStore.getState().add(sampleConn({ id: "c1", name: "Prod-Server" }));
    const results = useConnectionStore.getState().search("prod-server");
    expect(results).toHaveLength(1);
  });

  it("setMasterPassword 设置主密码", () => {
    useConnectionStore.getState().setMasterPassword("my-password");
    expect(useConnectionStore.getState().masterPassword).toBe("my-password");
  });

  it("setRememberMasterPassword 更新标记", async () => {
    await useConnectionStore.getState().setRememberMasterPassword(true);
    expect(useConnectionStore.getState().rememberMasterPassword).toBe(true);
  });
});
