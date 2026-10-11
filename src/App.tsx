import { lazy, useEffect, useState } from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import { Toaster, toast } from "sonner";
import { Layout } from "@/components/Layout/Layout";
import { HomePage } from "@/pages/HomePage";
import { GlobalCommandPalette } from "@/components/CommandPalette/GlobalCommandPalette";
import { ErrorBoundary } from "@/components/ErrorBoundary/ErrorBoundary";
import { useThemeStore } from "@/stores/themeStore";
import { useI18n } from "@/i18n";
import {
  reportEvent,
  getSentryDsn,
  initSentry,
  isEnabled,
} from "@/lib/telemetry";
import { listenSshError } from "@/lib/tauri";

// 首页直接加载，其他页面及其大型依赖在进入对应功能时加载。
const TerminalPage = lazy(() =>
  import("@/pages/TerminalPage").then((m) => ({ default: m.TerminalPage })),
);
const SftpPage = lazy(() =>
  import("@/pages/SftpPage").then((m) => ({ default: m.SftpPage })),
);
const DatabasePage = lazy(() =>
  import("@/pages/DatabasePage").then((m) => ({ default: m.DatabasePage })),
);
const DockerPage = lazy(() =>
  import("@/pages/DockerPage").then((m) => ({ default: m.DockerPage })),
);
const PortForwardPage = lazy(() =>
  import("@/pages/PortForwardPage").then((m) => ({
    default: m.PortForwardPage,
  })),
);
const BatchExecPage = lazy(() =>
  import("@/pages/BatchExecPage").then((m) => ({ default: m.BatchExecPage })),
);
const AuditPage = lazy(() =>
  import("@/pages/AuditPage").then((m) => ({ default: m.AuditPage })),
);
const SnippetPage = lazy(() =>
  import("@/pages/SnippetPage").then((m) => ({ default: m.SnippetPage })),
);
const SshKeysPage = lazy(() =>
  import("@/pages/SshKeysPage").then((m) => ({ default: m.SshKeysPage })),
);
const MonitorPage = lazy(() =>
  import("@/pages/MonitorPage").then((m) => ({ default: m.MonitorPage })),
);
const McpPage = lazy(() =>
  import("@/pages/McpPage").then((m) => ({ default: m.McpPage })),
);
const SettingsPage = lazy(() =>
  import("@/pages/SettingsPage").then((m) => ({ default: m.SettingsPage })),
);

export default function App() {
  const { theme } = useThemeStore();
  const { i18n } = useI18n();
  const [showSplash, setShowSplash] = useState(true);
  const [splashFading, setSplashFading] = useState(false);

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

  // 启动性能埋点
  useEffect(() => {
    // 自动初始化已保存的 Sentry DSN
    if (isEnabled()) {
      const savedDsn = getSentryDsn();
      if (savedDsn) initSentry(savedDsn);
    }

    const nav = performance.getEntriesByType("navigation")[0] as
      | PerformanceNavigationTiming
      | undefined;
    reportEvent("app_start", {
      domContentLoaded: nav?.domContentLoadedEventEnd ?? 0,
      loadComplete: nav?.loadEventEnd ?? 0,
    });
  }, []);

  // Splash 淡出
  useEffect(() => {
    const fadeTimer = setTimeout(() => setSplashFading(true), 800);
    const removeTimer = setTimeout(() => setShowSplash(false), 1200);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(removeTimer);
    };
  }, []);

  // 监听后端异步错误事件，统一以 toast 展示
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    listenSshError((payload) => {
      toast.error(payload.message, {
        description: payload.id ? `错误编号: ${payload.id}` : undefined,
        duration: 6000,
      });
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
    };
  }, []);

  return (
    <ErrorBoundary>
      {showSplash && (
        <div
          className={`fixed inset-0 z-[9999] flex flex-col items-center justify-center bg-background transition-opacity duration-400 ${
            splashFading ? "opacity-0" : "opacity-100"
          }`}
        >
          <div className="mb-4 text-4xl font-bold tracking-tight">
            <span className="bg-gradient-to-br from-foreground to-muted-foreground bg-clip-text text-transparent">
              SSH ECHO
            </span>
          </div>
          <div className="h-1 w-32 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full animate-pulse rounded-full bg-primary"
              style={{ width: "60%" }}
            />
          </div>
          <p className="mt-3 text-xs text-muted-foreground">Loading...</p>
        </div>
      )}
      <Routes>
        <Route path="/" element={<Layout />}>
          <Route index element={<HomePage />} />
          <Route path="terminal/:sessionId?" element={<TerminalPage />} />
          <Route path="sftp/:sessionId?" element={<SftpPage />} />
          <Route path="database/:connId?" element={<DatabasePage />} />
          <Route path="docker/:sessionId?" element={<DockerPage />} />
          <Route path="forward/:sessionId?" element={<PortForwardPage />} />
          <Route path="snippets" element={<SnippetPage />} />
          <Route path="keys" element={<SshKeysPage />} />
          <Route path="monitor/:sessionId?" element={<MonitorPage />} />
          <Route path="mcp" element={<McpPage />} />
          <Route path="batch" element={<BatchExecPage />} />
          <Route path="audit" element={<AuditPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      <GlobalCommandPalette />
      <Toaster position="top-right" richColors />
    </ErrorBoundary>
  );
}
