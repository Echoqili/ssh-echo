import { create } from "zustand";
import { persist } from "zustand/middleware";
import { connectionApi, type SavedConnection } from "@/lib/tauri";
import { toast } from "sonner";

interface ConnectionStore {
  connections: SavedConnection[];
  loaded: boolean;
  load: (masterPassword: string) => Promise<void>;
  save: (masterPassword: string) => Promise<void>;
  add: (conn: SavedConnection) => void;
  update: (id: string, conn: Partial<SavedConnection>) => void;
  remove: (id: string) => void;
  hasStore: () => Promise<boolean>;
}

export const useConnectionStore = create<ConnectionStore>()(
  persist(
    (set, get) => ({
      connections: [],
      loaded: false,

      hasStore: async () => {
        try {
          return await connectionApi.hasStore();
        } catch {
          return false;
        }
      },

      load: async (masterPassword) => {
        const list = await connectionApi.load(masterPassword);
        set({ connections: list, loaded: true });
      },

      save: async (masterPassword) => {
        await connectionApi.save(get().connections, masterPassword);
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
    }),
    {
      name: "ssh-echo-connection-meta",
      partialize: (state) => ({ loaded: state.loaded }),
    }
  )
);
