import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { TerminalThemeName } from "@/lib/terminalThemes";

export type Theme = "light" | "dark" | "auto";

interface ThemeState {
  /** 应用 UI 主题（亮 / 暗 / 跟随系统） */
  theme: Theme;
  /** 终端配色预设名（auto = 跟随应用主题） */
  terminalTheme: TerminalThemeName;
  setTheme: (theme: Theme) => void;
  setTerminalTheme: (terminalTheme: TerminalThemeName) => void;
}

export const useThemeStore = create<ThemeState>()(
  persist(
    (set) => ({
      theme: "auto",
      terminalTheme: "auto",
      setTheme: (theme) => set({ theme }),
      setTerminalTheme: (terminalTheme) => set({ terminalTheme }),
    }),
    {
      name: "ssh-echo-theme",
    }
  )
);
