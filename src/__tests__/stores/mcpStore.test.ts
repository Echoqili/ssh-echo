import { describe, it, expect, beforeEach, vi } from "vitest";

// Mock Tauri API — mcpStore 调用 mcpApi / sshApi
const mcpApi = vi.hoisted(() => ({
  listTools: vi.fn(),
  callTool: vi.fn(),
  serverStatus: vi.fn(),
  startServer: vi.fn(),
  stopServer: vi.fn(),
}));
const sshApi = vi.hoisted(() => ({
  listSessions: vi.fn(),
}));

vi.mock("@/lib/tauri", () => ({
  mcpApi,
  sshApi,
  listenSshError: vi.fn().mockResolvedValue(() => {}),
}));

import { useMcpStore } from "@/stores/mcpStore";

describe("mcpStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useMcpStore.setState({
      tools: [],
      sessions: [],
      status: null,
      loadingTools: false,
      loadingStatus: false,
      loadingSessions: false,
      calling: false,
      starting: false,
      stopping: false,
      error: null,
      lastResult: null,
      lastTool: null,
    });
  });

  it("loadTools 写入工具目录并清空错误", async () => {
    mcpApi.listTools.mockResolvedValue([
      { name: "ssh_exec", description: "d", category: "ssh", inputSchema: {} },
    ]);
    await useMcpStore.getState().loadTools();
    expect(useMcpStore.getState().tools).toHaveLength(1);
    expect(useMcpStore.getState().error).toBeNull();
  });

  it("loadTools 失败时设置错误态", async () => {
    mcpApi.listTools.mockRejectedValue(new Error("boom"));
    await useMcpStore.getState().loadTools();
    expect(useMcpStore.getState().tools).toHaveLength(0);
    expect(useMcpStore.getState().error).toBe("boom");
  });

  it("callTool 成功时写入 lastResult", async () => {
    mcpApi.callTool.mockResolvedValue({ content: { ok: 1 }, isError: false });
    const res = await useMcpStore.getState().callTool("ssh_exec", { sessionId: "s1", command: "ls" });
    expect(res).toEqual({ content: { ok: 1 }, isError: false });
    expect(useMcpStore.getState().lastResult).toEqual({ content: { ok: 1 }, isError: false });
    expect(useMcpStore.getState().lastTool).toBe("ssh_exec");
    expect(useMcpStore.getState().error).toBeNull();
  });

  it("callTool 失败时写入错误态并返回 null", async () => {
    mcpApi.callTool.mockRejectedValue(new Error("exec failed"));
    const res = await useMcpStore.getState().callTool("ssh_exec", { sessionId: "s1", command: "ls" });
    expect(res).toBeNull();
    expect(useMcpStore.getState().error).toBe("exec failed");
  });

  it("startServer 在命令为空时拒绝且不调用后端", async () => {
    await useMcpStore.getState().startServer({ command: "   " });
    expect(mcpApi.startServer).not.toHaveBeenCalled();
    expect(useMcpStore.getState().error).toBe("server command must not be empty");
  });

  it("startServer 会 trim 命令并解析逗号分隔参数", async () => {
    mcpApi.startServer.mockResolvedValue({ running: true, pid: 1, command: "x", lastError: null, startedAt: 1 });
    await useMcpStore.getState().startServer({ command: " my-server ", args: ["--port", "8080"] });
    expect(mcpApi.startServer).toHaveBeenCalledWith({
      command: "my-server",
      args: ["--port", "8080"],
      enabled: false,
    });
    expect(useMcpStore.getState().status?.running).toBe(true);
  });

  it("stopServer 调用后端并更新状态", async () => {
    mcpApi.stopServer.mockResolvedValue({ running: false, pid: null, command: null, lastError: null, startedAt: null });
    await useMcpStore.getState().stopServer();
    expect(mcpApi.stopServer).toHaveBeenCalledOnce();
    expect(useMcpStore.getState().status?.running).toBe(false);
  });

  it("loadSessions 将后端返回的 string[] 归一化存储", async () => {
    sshApi.listSessions.mockResolvedValue(["sess-1", "sess-2"]);
    await useMcpStore.getState().loadSessions();
    expect(useMcpStore.getState().sessions).toEqual(["sess-1", "sess-2"]);
  });
});
