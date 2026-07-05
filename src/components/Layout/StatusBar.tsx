import { useEffect, useState } from "react";
import { useSessionStore } from "@/stores/sessionStore";

/**
 * 状态栏
 * 显示：活跃会话数、当前主机、加密状态、Cmd+K 提示
 */
export function StatusBar() {
  const { sessions } = useSessionStore();
  const [now, setNow] = useState(new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const isMac =
    typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform);

  return (
    <footer
      role="status"
      aria-label="应用状态栏"
      className="flex h-6 shrink-0 items-center justify-between border-t bg-card/50 px-3 text-xs text-muted-foreground"
    >
      <div className="flex items-center gap-3">
        <span>🟢 {sessions.length} {sessions.length === 1 ? "session" : "sessions"}</span>
        <span>🔐 Encrypted</span>
        <span>📡 Zero Telemetry</span>
      </div>
      <div className="flex items-center gap-3">
        <kbd className="rounded border bg-background px-1.5 py-0 text-[10px]">
          {isMac ? "⌘" : "Ctrl"}K
        </kbd>
        <span>命令面板</span>
        <span aria-label={`当前时间 ${now.toLocaleTimeString()}`}>
          {now.toLocaleTimeString()}
        </span>
        <span>SSH ECHO v{import.meta.env.VITE_APP_VERSION}</span>
      </div>
    </footer>
  );
}
