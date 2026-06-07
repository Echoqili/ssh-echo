import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Suggestion } from "@/components/CommandPalette/CommandPalette";

interface CommandState {
  history: Suggestion[];
  addToHistory: (cmd: string) => void;
  searchHistory: (query: string, limit?: number) => Suggestion[];
  clearHistory: () => void;
}

/**
 * 命令历史与提示存储
 *
 * 优先级排序：
 * 1. 频率（frequency）DESC
 * 2. 最近使用时间（lastUsedAt）DESC
 */
export const useCommandStore = create<CommandState>()(
  persist(
    (set, get) => ({
      history: [],

      addToHistory: (cmd) =>
        set((state) => {
          const existing = state.history.find((h) => h.text === cmd);
          if (existing) {
            return {
              history: state.history.map((h) =>
                h.text === cmd
                  ? { ...h, frequency: (h.frequency || 1) + 1 }
                  : h
              ),
            };
          }
          return {
            history: [
              ...state.history,
              {
                text: cmd,
                source: "history" as const,
                frequency: 1,
              },
            ].slice(-500), // 最多保留 500 条
          };
        }),

      searchHistory: (query, limit = 20) => {
        const lower = query.toLowerCase();
        return get()
          .history.filter((h) => h.text.toLowerCase().includes(lower))
          .sort((a, b) => (b.frequency || 1) - (a.frequency || 1))
          .slice(0, limit);
      },

      clearHistory: () => set({ history: [] }),
    }),
    {
      name: "ssh-echo-command-history",
    }
  )
);
