import { useEffect } from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import { Toaster } from "sonner";
import { Layout } from "@/components/Layout/Layout";
import { HomePage } from "@/pages/HomePage";
import { TerminalPage } from "@/pages/TerminalPage";
import { SftpPage } from "@/pages/SftpPage";
import { DatabasePage } from "@/pages/DatabasePage";
import { DockerPage } from "@/pages/DockerPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { GlobalCommandPalette } from "@/components/CommandPalette/GlobalCommandPalette";
import { useThemeStore } from "@/stores/themeStore";
import { useI18n } from "@/i18n";

export default function App() {
  const { theme } = useThemeStore();
  const { i18n } = useI18n();

  // 应用主题
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") {
      root.classList.add("dark");
    } else if (theme === "light") {
      root.classList.remove("dark");
    } else {
      // auto - 跟随系统
      const isDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      root.classList.toggle("dark", isDark);
    }
  }, [theme]);

  // 应用语言
  useEffect(() => {
    document.documentElement.lang = i18n.language;
  }, [i18n.language]);

  return (
    <>
      <Routes>
        <Route path="/" element={<Layout />}>
          <Route index element={<HomePage />} />
          <Route path="terminal/:sessionId?" element={<TerminalPage />} />
          <Route path="sftp/:sessionId?" element={<SftpPage />} />
          <Route path="database/:connId?" element={<DatabasePage />} />
          <Route path="docker/:sessionId?" element={<DockerPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      <GlobalCommandPalette />
      <Toaster position="top-right" richColors />
    </>
  );
}
