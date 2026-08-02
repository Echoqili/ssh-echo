import { create } from "zustand";
import { sshKeyApi, type SshKey } from "@/lib/tauri";

interface SshKeyState {
  keys: SshKey[];
  /** 是否已从后端加载过 */
  loaded: boolean;
  loading: boolean;

  /** 从后端拉取密钥列表 */
  list: () => Promise<SshKey[]>;
  /** 导入（注册）私钥文件 */
  import: (name: string, path: string, passphrase?: string) => Promise<SshKey>;
  /** 删除密钥（仅元数据） */
  remove: (id: string) => Promise<boolean>;
  /** 按 id 查找 */
  getById: (id: string) => SshKey | undefined;
  /** 按路径查找（用于连接表单反查） */
  getByPath: (path: string) => SshKey | undefined;
}

export const useSshKeyStore = create<SshKeyState>()((set, get) => ({
  keys: [],
  loaded: false,
  loading: false,

  list: async () => {
    set({ loading: true });
    try {
      const keys = await sshKeyApi.list();
      set({ keys, loaded: true });
      return keys;
    } finally {
      set({ loading: false });
    }
  },

  import: async (name, path, passphrase) => {
    const key = await sshKeyApi.import(name, path, passphrase);
    set((state) => ({ keys: [key, ...state.keys] }));
    return key;
  },

  remove: async (id) => {
    const ok = await sshKeyApi.delete(id);
    if (ok) {
      set((state) => ({ keys: state.keys.filter((k) => k.id !== id) }));
    }
    return ok;
  },

  getById: (id) => get().keys.find((k) => k.id === id),
  getByPath: (path) => get().keys.find((k) => k.path === path),
}));
