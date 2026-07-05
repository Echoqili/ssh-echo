import { create } from "zustand";
import { persist } from "zustand/middleware";
import { connectionApi, keychainApi, type SavedConnection } from "@/lib/tauri";
import { toast } from "sonner";

interface ConnectionStore {
  connections: SavedConnection[];
  loaded: boolean;
  masterPassword: string | null;
  rememberMasterPassword: boolean;
  setMasterPassword: (password: string | null) => void;
  setRememberMasterPassword: (value: boolean) => Promise<void>;
  load: (masterPassword: string) => Promise<void>;
  save: (masterPassword: string) => Promise<void>;
  add: (conn: SavedConnection) => void;
  update: (id: string, conn: Partial<SavedConnection>) => void;
  remove: (id: string) => void;
  hasStore: () => Promise<boolean>;
  search: (query: string) => SavedConnection[];
  changeMasterPassword: (oldPassword: string, newPassword: string) => Promise<void>;
  exportTo: (masterPassword: string, targetPath: string) => Promise<void>;
  importFrom: (masterPassword: string, sourcePath: string, mode: "merge" | "replace") => Promise<void>;
  tryAutoUnlock: () => Promise<boolean>;
}

export const useConnectionStore = create<ConnectionStore>()(
  persist(
    (set, get) => ({
      connections: [],
      loaded: false,
      masterPassword: null,
      rememberMasterPassword: false,

      setMasterPassword: (password) => {
        set({ masterPassword: password });
      },

      setRememberMasterPassword: async (value) => {
        set({ rememberMasterPassword: value });
        if (!value) {
          await keychainApi.deleteMasterPassword().catch(() => {});
        }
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
        if (get().rememberMasterPassword) {
          await keychainApi.setMasterPassword(masterPassword).catch(() => {});
        }
      },

      save: async (masterPassword) => {
        await connectionApi.save(get().connections, masterPassword);
        set({ masterPassword });
        if (get().rememberMasterPassword) {
          await keychainApi.setMasterPassword(masterPassword).catch(() => {});
        }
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

      exportTo: async (masterPassword, targetPath) => {
        await connectionApi.export(get().connections, masterPassword, targetPath);
        toast.success("连接配置已导出");
      },

      importFrom: async (masterPassword, sourcePath, mode) => {
        const imported = await connectionApi.import(masterPassword, sourcePath);
        if (mode === "replace") {
          set({ connections: imported, masterPassword });
          await connectionApi.save(imported, masterPassword);
          toast.success(`已导入 ${imported.length} 个连接并覆盖现有配置`);
        } else {
          const existing = get().connections;
          const existingIds = new Set(existing.map((c) => c.id));
          const merged = [
            ...existing,
            ...imported.filter((c) => !existingIds.has(c.id)),
          ];
          set({ connections: merged, masterPassword });
          await connectionApi.save(merged, masterPassword);
          toast.success(`已合并 ${imported.length} 个连接`);
        }
      },

      tryAutoUnlock: async () => {
        if (!get().rememberMasterPassword) return false;
        try {
          const password = await keychainApi.getMasterPassword();
          if (!password) return false;
          await get().load(password);
          toast.success("已通过系统钥匙串自动解锁");
          return true;
        } catch {
          return false;
        }
      },
    }),
    {
      name: "ssh-echo-connection-meta",
      partialize: (state) => ({
        loaded: state.loaded,
        rememberMasterPassword: state.rememberMasterPassword,
      }),
    }
  )
);
