import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSessionStore } from "@/stores/sessionStore";

/**
 * 状态栏
 * 显示：活跃会话数、当前主机、加密状态、Cmd+K 提示
 */
export function StatusBar() {
  const { t } = useTranslation();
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
      aria-label={t("statusBar.ariaLabel")}
      className="flex h-6 shrink-0 items-center justify-between border-t bg-card/50 px-3 text-xs text-muted-foreground"
    >
      <div className="flex items-center gap-3">
        <span>{t("statusBar.sessions", { count: sessions.length })}</span>
        <span>{t("statusBar.encrypted")}</span>
        <span>{t("statusBar.zeroTelemetry")}</span>
      </div>
      <div className="flex items-center gap-3">
        <kbd className="rounded border bg-background px-1.5 py-0 text-[10px]">
          {isMac ? "⌘" : "Ctrl"}K
        </kbd>
        <span>{t("statusBar.commandPalette")}</span>
        <span aria-label={t("statusBar.currentTime", { time: now.toLocaleTimeString() })}>
          {now.toLocaleTimeString()}
        </span>
        <span>SSH ECHO v{import.meta.env.VITE_APP_VERSION}</span>
      </div>
    </footer>
  );
}
