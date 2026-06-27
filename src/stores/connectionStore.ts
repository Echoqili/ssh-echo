import { create } from "zustand";
import { persist } from "zustand/middleware";
import { connectionApi, type SavedConnection } from "@/lib/tauri";
import { toast } from "sonner";

interface ConnectionStore {
  connections: SavedConnection[];
  loaded: boolean;
  masterPassword: string | null;
  setMasterPassword: (password: string | null) => void;
  load: (masterPassword: string) => Promise<void>;
  save: (masterPassword: string) => Promise<void>;
  add: (conn: SavedConnection) => void;
  update: (id: string, conn: Partial<SavedConnection>) => void;
  remove: (id: string) => void;
  hasStore: () => Promise<boolean>;
  search: (query: string) => SavedConnection[];
  changeMasterPassword: (oldPassword: string, newPassword: string) => Promise<void>;
}

export const useConnectionStore = create<ConnectionStore>()(
  persist(
    (set, get) => ({
      connections: [],
      loaded: false,
      masterPassword: null,

      setMasterPassword: (password) => {
        set({ masterPassword: password });
      },

      hasStore: async () => {
        try {
          return await connectionApi.hasStore();
        } catch {
          return false;
        }
      },

      load: async (masterPassword) => {
        const list = await connectionApi.load(masterPassword);
        set({ connections: list, loaded: true, masterPassword });
      },

      save: async (masterPassword) => {
        await connectionApi.save(get().connections, masterPassword);
        set({ masterPassword });
        toast.success("连接配置已加密保存");
      },

      add: (conn) => {
        set((state) => ({
          connections: [conn, ...state.connections],
        }));
      },

      update: (id, conn) => {
        set((state) => ({
          connections: state.connections.map((c) =>
            c.id === id ? { ...c, ...conn } : c
          ),
        }));
      },

      remove: (id) => {
        set((state) => ({
          connections: state.connections.filter((c) => c.id !== id),
        }));
      },

      search: (query) => {
        const q = query.trim().toLowerCase();
        if (!q) return get().connections;
        return get().connections.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            c.host.toLowerCase().includes(q) ||
            c.user.toLowerCase().includes(q) ||
            c.tags.some((t) => t.toLowerCase().includes(q))
        );
      },

      changeMasterPassword: async (oldPassword, newPassword) => {
        const list = await connectionApi.load(oldPassword);
        set({ connections: list, masterPassword: newPassword });
        await connectionApi.save(list, newPassword);
        toast.success("主密码已修改");
      },
    }),
    {
      name: "ssh-echo-connection-meta",
      partialize: (state) => ({ loaded: state.loaded }),
    }
  )
);
