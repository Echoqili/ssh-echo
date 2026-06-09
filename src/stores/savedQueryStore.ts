import { create } from "zustand";
import { persist } from "zustand/middleware";
import { uuid } from "@/lib/utils";

export interface SavedQuery {
  id: string;
  name: string;
  sql: string;
  /** 关联的连接 ID（空表示通用） */
  connId?: string;
  /** 标签 */
  tags?: string[];
  createdAt: number;
  lastUsedAt?: number;
}

interface SavedQueryState {
  queries: SavedQuery[];
  add: (q: Omit<SavedQuery, "id" | "createdAt">) => SavedQuery;
  update: (id: string, patch: Partial<SavedQuery>) => void;
  remove: (id: string) => void;
  markUsed: (id: string) => void;
  byConn: (connId: string | undefined) => SavedQuery[];
}

/**
 * SQL 收藏夹存储（持久化到 localStorage）
 */
export const useSavedQueryStore = create<SavedQueryState>()(
  persist(
    (set, get) => ({
      queries: [],

      add: (q) => {
        const item: SavedQuery = {
          id: uuid(),
          createdAt: Date.now(),
          ...q,
        };
        set((s) => ({ queries: [item, ...s.queries] }));
        return item;
      },

      update: (id, patch) =>
        set((s) => ({
          queries: s.queries.map((q) => (q.id === id ? { ...q, ...patch } : q)),
        })),

      remove: (id) =>
        set((s) => ({ queries: s.queries.filter((q) => q.id !== id) })),

      markUsed: (id) =>
        set((s) => ({
          queries: s.queries.map((q) =>
            q.id === id ? { ...q, lastUsedAt: Date.now() } : q
          ),
        })),

      byConn: (connId) => {
        const all = get().queries;
        if (!connId) return all;
        // 优先显示该连接的，再显示通用的
        return [
          ...all.filter((q) => q.connId === connId),
          ...all.filter((q) => !q.connId),
        ];
      },
    }),
    { name: "ssh-echo-saved-queries" }
  )
);
