import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSessionStore, type Session } from "@/stores/sessionStore";

vi.mock("@/lib/tauri", () => ({
  sshApi: { reconnect: vi.fn().mockResolvedValue(undefined) },
}));

function session(overrides: Partial<Session> = {}): Session {
  return {
    id: "session-1",
    name: "server",
    host: "example.com",
    port: 22,
    username: "root",
    authMethod: "password",
    status: "connected",
    createdAt: 1,
    ...overrides,
  };
}

describe("sessionStore session identity", () => {
  beforeEach(() => {
    useSessionStore.setState({ sessions: [], activeSessionId: null });
  });

  it("preserves backend IDs for concurrent connections to the same server", () => {
    const store = useSessionStore.getState();
    store.addSession(session());
    store.addSession(session({ id: "session-2" }));

    expect(useSessionStore.getState().sessions.map((s) => s.id)).toEqual([
      "session-1",
      "session-2",
    ]);
    expect(useSessionStore.getState().activeSessionId).toBe("session-2");
    store.updateStatus("session-2", "error");
    expect(useSessionStore.getState().sessions[0].status).toBe("connected");
    expect(useSessionStore.getState().sessions[1].status).toBe("error");
  });

  it("keeps different user connections independent on the same server", () => {
    const store = useSessionStore.getState();
    store.addSession(session());
    store.addSession(session({ id: "session-2", username: "deploy" }));

    expect(useSessionStore.getState().sessions.map((s) => s.username)).toEqual([
      "root",
      "deploy",
    ]);
  });

  it("updates an existing ID without forcing its status to connected", () => {
    const store = useSessionStore.getState();
    store.addSession(session());
    store.addSession(session({ name: "renamed", status: "disconnected" }));

    expect(useSessionStore.getState().sessions).toEqual([
      session({ name: "renamed", status: "disconnected" }),
    ]);
    expect(useSessionStore.getState().activeSessionId).toBe("session-1");
  });
});
