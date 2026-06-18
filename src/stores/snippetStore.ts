import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface Snippet {
  id: string;
  name: string;
  command: string;
  description?: string;
  tags: string[];
  createdAt: number;
}

interface SnippetState {
  snippets: Snippet[];
  add: (snippet: Omit<Snippet, "id" | "createdAt">) => void;
  update: (id: string, snippet: Partial<Omit<Snippet, "id" | "createdAt">>) => void;
  remove: (id: string) => void;
  search: (query: string) => Snippet[];
}

export const useSnippetStore = create<SnippetState>()(
  persist(
    (set, get) => ({
      snippets: [],

      add: (snippet) =>
        set((state) => ({
          snippets: [
            {
              ...snippet,
              id: crypto.randomUUID(),
              createdAt: Date.now(),
            },
            ...state.snippets,
          ],
        })),

      update: (id, snippet) =>
        set((state) => ({
          snippets: state.snippets.map((s) =>
            s.id === id ? { ...s, ...snippet } : s
          ),
        })),

      remove: (id) =>
        set((state) => ({
          snippets: state.snippets.filter((s) => s.id !== id),
        })),

      search: (query) => {
        const q = query.trim().toLowerCase();
        if (!q) return get().snippets;
        return get().snippets.filter(
          (s) =>
            s.name.toLowerCase().includes(q) ||
            s.command.toLowerCase().includes(q) ||
            s.tags.some((t) => t.toLowerCase().includes(q))
        );
      },
    }),
    {
      name: "ssh-echo-snippets",
    }
  )
);
