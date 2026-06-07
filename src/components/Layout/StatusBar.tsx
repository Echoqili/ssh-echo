import { useEffect, useState } from "react";
import { useSessionStore } from "@/stores/sessionStore";

/**
 * 状态栏
 * 显示：活跃会话数、当前主机、加密状态
 */
export function StatusBar() {
  const { sessions } = useSessionStore();
  const [now, setNow] = useState(new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <footer className="flex h-6 shrink-0 items-center justify-between border-t bg-card/50 px-3 text-xs text-muted-foreground">
      <div className="flex items-center gap-3">
        <span>🟢 {sessions.length} {sessions.length === 1 ? "session" : "sessions"}</span>
        <span>🔐 Encrypted</span>
        <span>📡 Zero Telemetry</span>
      </div>
      <div className="flex items-center gap-3">
        <span>{now.toLocaleTimeString()}</span>
        <span>SSH ECHO v0.1.0</span>
      </div>
    </footer>
  );
}
