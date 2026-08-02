import { create } from "zustand";
import { sshApi } from "@/lib/tauri";

export interface Session {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  authMethod: "password" | "publickey" | "agent";
  status: "connected" | "disconnected" | "connecting" | "error";
  createdAt: number;
  lastActiveAt?: number;
}

interface SessionState {
  sessions: Session[];
  activeSessionId: string | null;
  addSession: (session: Session) => void;
  removeSession: (id: string) => void;
  setActive: (id: string | null) => void;
  updateStatus: (id: string, status: Session["status"]) => void;
  /** 重连会话（使用后端保存的 HostConfig 重建连接） */
  reconnect: (id: string) => Promise<void>;
}

export const useSessionStore = create<SessionState>()((set, get) => ({
  sessions: [],
  activeSessionId: null,
  addSession: (session) =>
    set((state) => {
      // 按 host:port 去重，避免同一服务器出现多个标签
      const dup = state.sessions.find(
        (s) => s.host === session.host && s.port === session.port,
      );
      if (dup) {
        // 已存在 → 复用并激活（更新状态和时间）
        return {
          sessions: state.sessions.map((s) =>
            s.id === dup.id
              ? { ...session, id: dup.id, status: "connected", lastActiveAt: Date.now() }
              : s
          ),
          activeSessionId: dup.id,
        };
      }
      // 不存在 → 新增
      return { sessions: [...state.sessions, session], activeSessionId: session.id };
    }),
  removeSession: (id) =>
    set((state) => ({
      sessions: state.sessions.filter((s) => s.id !== id),
      activeSessionId:
        state.activeSessionId === id ? null : state.activeSessionId,
    })),
  setActive: (id) => set({ activeSessionId: id }),
  updateStatus: (id, status) =>
    // P1-3：断开/出错时保留会话条目，仅更新状态，让用户可以点击「重连」恢复
    set((state) => ({
      sessions: state.sessions.map((s) =>
        s.id === id ? { ...s, status, lastActiveAt: Date.now() } : s
      ),
    })),
  reconnect: async (id) => {
    // 标记为 connecting
    get().updateStatus(id, "connecting");
    try {
      await sshApi.reconnect(id);
      get().updateStatus(id, "connected");
    } catch (err) {
      get().updateStatus(id, "error");
      throw err;
    }
  },
}));

