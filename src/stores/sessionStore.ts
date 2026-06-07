import { create } from "zustand";
import { persist } from "zustand/middleware";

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
}

export const useSessionStore = create<SessionState>()(
  persist(
    (set) => ({
      sessions: [],
      activeSessionId: null,
      addSession: (session) =>
        set((state) => ({
          sessions: [...state.sessions, session],
          activeSessionId: session.id,
        })),
      removeSession: (id) =>
        set((state) => ({
          sessions: state.sessions.filter((s) => s.id !== id),
          activeSessionId:
            state.activeSessionId === id ? null : state.activeSessionId,
        })),
      setActive: (id) => set({ activeSessionId: id }),
      updateStatus: (id, status) =>
        set((state) => ({
          sessions: state.sessions.map((s) =>
            s.id === id ? { ...s, status, lastActiveAt: Date.now() } : s
          ),
        })),
    }),
    {
      name: "ssh-echo-sessions",
    }
  )
);
