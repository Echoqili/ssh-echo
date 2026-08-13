import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Command,
  Home,
  Terminal,
  FolderOpen,
  Database,
  Container,
  Network,
  Activity,
  ShieldCheck,
  Settings,
  Plus,
  Server,
  History,
  Hash,
  Bot,
} from "lucide-react";
import { useCommandStore } from "@/stores/commandStore";
import { useSessionStore } from "@/stores/sessionStore";
import { useSnippetStore } from "@/stores/snippetStore";
import { sshApi } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { useTranslation } from "react-i18next";

const KIND_KEYS: Record<PaletteItem["kind"], string> = {
  nav: "commandPalette.kindNav",
  action: "commandPalette.kindAction",
  session: "commandPalette.kindSession",
  history: "commandPalette.kindHistory",
  snippet: "commandPalette.kindSnippet",
};

/**
 * 全局命令面板
 * - Cmd/Ctrl+K 唤起
 * - 跨页面导航 + 命令历史 + 会话快速启动
 */
export function GlobalCommandPalette() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const navigate = useNavigate();

  const { history, searchHistory, addToHistory } = useCommandStore();
  const { sessions, activeSessionId } = useSessionStore();
  const { snippets } = useSnippetStore();

  // 全局快捷键
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      } else if (e.key === "Escape" && open) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open]);

  // 打开时重置
  useEffect(() => {
    if (open) {
      setQuery("");
      setIndex(0);
    }
  }, [open]);

  /** 候选项：导航 + 历史 + 会话 */
  const items = useMemo(() => {
    const navs: PaletteItem[] = [
      { id: "nav:home", kind: "nav", label: t("nav.home"), sub: "/", icon: <Home className="h-4 w-4" />, action: () => navigate("/") },
      { id: "nav:terminal", kind: "nav", label: t("nav.terminal"), sub: "/terminal", icon: <Terminal className="h-4 w-4" />, action: () => navigate("/terminal") },
      { id: "nav:sftp", kind: "nav", label: t("nav.sftp"), sub: "/sftp", icon: <FolderOpen className="h-4 w-4" />, action: () => navigate("/sftp") },
      { id: "nav:database", kind: "nav", label: t("nav.database"), sub: "/database", icon: <Database className="h-4 w-4" />, action: () => navigate("/database") },
      { id: "nav:docker", kind: "nav", label: t("nav.docker"), sub: "/docker", icon: <Container className="h-4 w-4" />, action: () => navigate("/docker") },
      { id: "nav:forward", kind: "nav", label: t("nav.forward"), sub: "/forward", icon: <Network className="h-4 w-4" />, action: () => navigate("/forward") },
      { id: "nav:monitor", kind: "nav", label: t("nav.monitor"), sub: "/monitor", icon: <Activity className="h-4 w-4" />, action: () => navigate("/monitor") },
      { id: "nav:mcp", kind: "nav", label: t("nav.mcp"), sub: "/mcp", icon: <Bot className="h-4 w-4" />, action: () => navigate("/mcp") },
      { id: "nav:audit", kind: "nav", label: t("nav.audit"), sub: "/audit", icon: <ShieldCheck className="h-4 w-4" />, action: () => navigate("/audit") },
      { id: "nav:settings", kind: "nav", label: t("nav.settings"), sub: "/settings", icon: <Settings className="h-4 w-4" />, action: () => navigate("/settings") },
      { id: "nav:new", kind: "action", label: t("commandPalette.newConnection"), icon: <Plus className="h-4 w-4" />, action: () => navigate("/") },
    ];

    const sessionItems: PaletteItem[] = sessions.map((s) => ({
      id: `sess:${s.id}`,
      kind: "session",
      label: s.name,
      sub: `${s.username}@${s.host}:${s.port}`,
      icon: <Server className="h-4 w-4 text-blue-500" />,
      action: () => navigate(`/terminal/${s.id}`),
    }));

    const historyMatches = query
      ? searchHistory(query, 10)
      : history.slice(0, 10).reverse();
    const historyItems: PaletteItem[] = historyMatches.map((h, i) => ({
      id: `hist:${i}:${h.text}`,
      kind: "history",
      label: h.text,
      sub: h.source === "history" ? t("commandPalette.historyCommand") : h.source,
      icon: <History className="h-4 w-4 text-muted-foreground" />,
      action: () => {
        addToHistory(h.text);
        navigate("/terminal");
      },
    }));

    const snippetItems: PaletteItem[] = snippets.map((s) => ({
      id: `snippet:${s.id}`,
      kind: "snippet",
      label: s.name,
      sub: s.command,
      icon: <Hash className="h-4 w-4 text-purple-500" />,
      action: async () => {
        if (activeSessionId) {
          await sshApi.writeShell(activeSessionId, s.command + "\r");
        }
        navigate("/terminal");
      },
    }));

    const q = query.trim().toLowerCase();
    const filter = (it: PaletteItem) =>
      !q ||
      it.label.toLowerCase().includes(q) ||
      (it.sub?.toLowerCase().includes(q) ?? false);

    return [
      ...navs.filter(filter),
      ...sessionItems.filter(filter),
      ...snippetItems.filter(filter),
      ...historyItems.filter(filter),
    ];
  }, [query, history, sessions, snippets, activeSessionId, navigate, searchHistory, addToHistory, t]);

  // 选中项变化时滚动
  useEffect(() => {
    if (index >= items.length) setIndex(Math.max(0, items.length - 1));
  }, [items.length, index]);

  if (!open) return null;

  const select = (it: PaletteItem) => {
    it.action();
    setOpen(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 pt-[15vh]"
      onClick={() => setOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("commandPalette.title")}
        className="w-full max-w-2xl overflow-hidden rounded-lg border bg-card shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <Command className="h-4 w-4 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setIndex((i) => Math.min(i + 1, items.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setIndex((i) => Math.max(i - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                if (items[index]) select(items[index]);
              }
            }}
            placeholder={t("commandPalette.placeholder")}
            className="flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          <kbd className="rounded border bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
            ESC
          </kbd>
        </div>
        <div className="max-h-[50vh] overflow-y-auto">
          {items.length === 0 ? (
            <div className="p-6 text-center text-sm text-muted-foreground">
              {t("commandPalette.noMatches", { query })}
            </div>
          ) : (
            <div className="py-1">
              {items.map((it, i) => (
                <button
                  key={it.id}
                  onClick={() => select(it)}
                  onMouseEnter={() => setIndex(i)}
                  className={cn(
                    "flex w-full items-center gap-3 px-3 py-2 text-left text-sm transition-colors",
                    i === index
                      ? "bg-accent text-accent-foreground"
                      : "hover:bg-accent/40"
                  )}
                >
                  {it.icon ?? <Hash className="h-4 w-4 text-muted-foreground" />}
                  <div className="min-w-0 flex-1">
                    <div className="truncate">{it.label}</div>
                    {it.sub && (
                      <div className="truncate text-[11px] text-muted-foreground">
                        {it.sub}
                      </div>
                    )}
                  </div>
                  <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                    {t(KIND_KEYS[it.kind])}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="flex items-center justify-between border-t bg-card/30 px-3 py-1.5 text-[10px] text-muted-foreground">
          <div className="flex items-center gap-2">
            <kbd className="rounded border bg-background px-1">↑↓</kbd> {t("commandPalette.select")}
            <kbd className="rounded border bg-background px-1">↵</kbd> {t("commandPalette.open")}
          </div>
          <div>{t("commandPalette.count", { count: items.length })}</div>
        </div>
      </div>
    </div>
  );
}

interface PaletteItem {
  id: string;
  kind: "nav" | "action" | "session" | "history" | "snippet";
  label: string;
  sub?: string;
  icon?: React.ReactNode;
  action: () => void;
}
