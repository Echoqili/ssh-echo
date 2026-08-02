import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface ConnectionGroup {
  id: string;
  name: string;
  collapsed: boolean;
  createdAt: number;
}

interface GroupState {
  groups: ConnectionGroup[];
  add: (name: string) => ConnectionGroup;
  update: (id: string, data: Partial<Omit<ConnectionGroup, "id" | "createdAt">>) => void;
  remove: (id: string) => void;
  toggleCollapse: (id: string) => void;
  getById: (id: string) => ConnectionGroup | undefined;
}

export const useGroupStore = create<GroupState>()(
  persist(
    (set, get) => ({
      groups: [],

      add: (name) => {
        const group: ConnectionGroup = {
          id: crypto.randomUUID(),
          name,
          collapsed: false,
          createdAt: Date.now(),
        };
        set((state) => ({
          groups: [...state.groups, group],
        }));
        return group;
      },

      update: (id, data) =>
        set((state) => ({
          groups: state.groups.map((g) =>
            g.id === id ? { ...g, ...data } : g
          ),
        })),

      remove: (id) =>
        set((state) => ({
          groups: state.groups.filter((g) => g.id !== id),
        })),

      toggleCollapse: (id) =>
        set((state) => ({
          groups: state.groups.map((g) =>
            g.id === id ? { ...g, collapsed: !g.collapsed } : g
          ),
        })),

      getById: (id) => get().groups.find((g) => g.id === id),
    }),
    {
      name: "ssh-echo-groups",
    }
  )
);
