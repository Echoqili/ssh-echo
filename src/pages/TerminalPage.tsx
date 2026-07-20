import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useNavigate, Link, Navigate } from "react-router-dom";
import {
  ArrowLeft,
  X,
  Plus,
  Terminal as TerminalIcon,
  Search,
  Wifi,
  WifiOff,
  History as HistoryIcon,
  Sparkles,
  Radio,
  Square,
  Hash,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Terminal } from "@/components/Terminal/Terminal";
import { useSessionStore } from "@/stores/sessionStore";
import { useCommandStore } from "@/stores/commandStore";
import { useSnippetStore } from "@/stores/snippetStore";
import { sshApi } from "@/lib/tauri";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

/**
 * 终端页面
 *
 * 设计目标（与竞品对比优化）：
 * - vs electerm：启动更快（无 Electron 启动开销）
 * - vs PuTTY：现代 UI + 多标签 + 命令历史
 * - vs Xshell：开源免费 + 跨平台 + 内联历史提示
 *
 * 关键特性：
 * - 多标签管理
 * - 内联 ghost-text 历史提示（fish-style）
 * - 智能命令面板（Tab 触发）
 * - 命令历史持久化（加密）
 */
export function TerminalPage() {
  const { sessionId } = useParams<{ sessionId?: string }>();
  const navigate = useNavigate();
  const { sessions, removeSession, updateStatus, setActive } = useSessionStore();
  const { addToHistory } = useCommandStore();
  const { snippets, add, remove } = useSnippetStore();
  const { t } = useTranslation();

  // 多标签状态 - 每个标签是一个 sessionId
  const [tabs, setTabs] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const [recordingActive, setRecordingActive] = useState(false);
  const [recordingBusy, setRecordingBusy] = useState(false);
  const [snippetOpen, setSnippetOpen] = useState(false);
  const [snippetForm, setSnippetForm] = useState({ name: "", command: "", tags: "" });

  const inputRefs = useRef<Map<string, (data: string) => void>>(new Map());

  const handleInputWriterChange = useCallback(
    (id: string, writer: ((data: string) => void) | null) => {
      if (writer) {
        inputRefs.current.set(id, writer);
      } else {
        inputRefs.current.delete(id);
      }
    },
    [],
  );

  // 初始化 - 只有 sessionId 在当前有效会话中才加入标签
  useEffect(() => {
    if (!sessionId) return;
    const exists = sessions.some((s) => s.id === sessionId);
    if (!exists) {
      // 会话已失效或不存在，避免进入空白终端
      navigate("/", { replace: true });
      return;
    }
    setTabs((prev) => (prev.includes(sessionId) ? prev : [...prev, sessionId]));
    setActiveTab(sessionId);
    setActive(sessionId);
  }, [sessionId, setActive, sessions, navigate]);

  // 页面层只关心关闭事件；终端输出由 Terminal 组件直接写入 xterm。
  useEffect(() => {
    let disposed = false;
    let unlisten: UnlistenFn | undefined;

    listen<{ sessionId: string; code: number }>("ssh://closed", (event) => {
      updateStatus(event.payload.sessionId, "disconnected");
      toast.info(t("terminal.disconnected", { code: event.payload.code }));
    }).then((cleanup) => {
      if (disposed) cleanup();
      else unlisten = cleanup;
    });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [updateStatus, t]);

  useEffect(() => {
    if (!activeTab) {
      setRecordingActive(false);
      return;
    }

    let disposed = false;
    sshApi
      .recordingIsActive(activeTab)
      .then((active) => {
        if (!disposed) setRecordingActive(active);
      })
      .catch(() => {
        if (!disposed) setRecordingActive(false);
      });

    return () => {
      disposed = true;
    };
  }, [activeTab]);

  const closeTab = async (id: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    try {
      await sshApi.disconnect(id);
    } catch {}
    removeSession(id);
    setTabs((prev) => prev.filter((t) => t !== id));
    if (activeTab === id) {
      const remaining = tabs.filter((t) => t !== id);
      if (remaining.length > 0) {
        const next = remaining[remaining.length - 1];
        setActiveTab(next);
        setActive(next);
        navigate(`/terminal/${next}`);
      } else {
        setActiveTab(null);
        setActive(null);
        navigate("/terminal");
      }
    }
  };

  const newTab = () => navigate("/");

  const toggleRecording = async () => {
    if (!activeTab || recordingBusy) return;
    setRecordingBusy(true);
    try {
      if (recordingActive) {
        const recording = await sshApi.recordingStop(activeTab);
        setRecordingActive(false);
        toast.success(t("terminal.recordingSaved", { id: recording.id.slice(0, 8) }));
      } else {
        await sshApi.recordingStart(activeTab);
        setRecordingActive(true);
        toast.success(t("terminal.recordingStarted"));
      }
    } catch (e) {
      toast.error(t("terminal.recordingFailed", { error: String(e) }));
    } finally {
      setRecordingBusy(false);
    }
  };

  const handleCommand = async (cmd: string) => {
    if (!activeTab) return;
    // Terminal 组件已把按键写入 SSH shell，这里只记录历史。
    addToHistory(cmd);
    void sshApi.recordCommand(cmd, activeTab).catch(console.error);
  };

  const activeSession = sessions.find((s) => s.id === activeTab);

  // URL 中指定了 sessionId，但该会话已失效或不存在时，直接重定向到首页
  if (sessionId && !sessions.some((s) => s.id === sessionId)) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="flex h-full flex-col bg-background">
      {/* Tabs */}
      <div className="flex shrink-0 items-center border-b bg-card/50">
        <button
          onClick={() => navigate("/")}
          className="flex h-9 w-9 items-center justify-center text-muted-foreground transition-colors hover:bg-accent"
          title={t("terminal.backHome")}
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
        <div className="flex flex-1 items-center overflow-x-auto">
          {tabs.length === 0 ? (
            <div className="flex h-9 items-center px-3 text-xs text-muted-foreground">
              <TerminalIcon className="mr-1.5 h-3.5 w-3.5" />
              {t("terminal.empty")}
            </div>
          ) : (
            tabs.map((id) => {
              const s = sessions.find((x) => x.id === id);
              const isActive = id === activeTab;
              return (
                <div
                  key={id}
                  onClick={() => {
                    setActiveTab(id);
                    setActive(id);
                    navigate(`/terminal/${id}`);
                  }}
                  className={cn(
                    "group flex h-9 cursor-pointer items-center gap-2 border-r px-3 text-xs transition-colors",
                    isActive
                      ? "border-b-2 border-b-primary bg-background"
                      : "text-muted-foreground hover:bg-accent/50",
                  )}
                >
                  {s?.status === "connected" ? (
                    <Wifi className="h-3 w-3 text-green-500" />
                  ) : (
                    <WifiOff className="h-3 w-3 text-muted-foreground" />
                  )}
                  <span className="max-w-[160px] truncate font-medium">
                    {s?.name ?? id.slice(0, 8)}
                  </span>
                  <button
                    onClick={(e) => closeTab(id, e)}
                    className="ml-1 rounded p-0.5 opacity-0 transition-opacity hover:bg-destructive/20 group-hover:opacity-100"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })
          )}
        </div>
        <div className="flex items-center gap-1 px-2">
          <button
            onClick={() => setSearchOpen((v) => !v)}
            className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent"
            title={t("terminal.searchTitle")}
          >
            <Search className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => setPaletteOpen((v) => !v)}
            className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent"
            title={t("terminal.commandPaletteTitle")}
          >
            <Sparkles className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={toggleRecording}
            disabled={!activeTab || recordingBusy}
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent disabled:opacity-50",
              recordingActive && "text-red-500 hover:text-red-500",
            )}
            title={recordingActive ? t("terminal.stopRecording") : t("terminal.startRecording")}
          >
            {recordingActive ? (
              <Square className="h-3.5 w-3.5 fill-current" />
            ) : (
              <Radio className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            onClick={() => setSnippetOpen((v) => !v)}
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent",
              snippetOpen && "bg-accent text-accent-foreground",
            )}
            title={t("terminal.snippets")}
          >
            <Hash className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={newTab}
            className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent"
            title={t("terminal.newConnection")}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Snippets 面板 */}
      {snippetOpen && (
        <div className="absolute right-2 top-[2.75rem] z-50 w-72 rounded-md border bg-card p-2 shadow-lg">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-medium">{t("terminal.snippets")}</span>
          </div>
          <div className="mb-2 space-y-1">
            <input
              placeholder={t("terminal.snippetName")}
              value={snippetForm.name}
              onChange={(e) => setSnippetForm({ ...snippetForm, name: e.target.value })}
              className="w-full rounded border bg-transparent px-2 py-1 text-xs outline-none focus:border-primary"
            />
            <input
              placeholder={t("terminal.snippetCommand")}
              value={snippetForm.command}
              onChange={(e) => setSnippetForm({ ...snippetForm, command: e.target.value })}
              className="w-full rounded border bg-transparent px-2 py-1 text-xs outline-none focus:border-primary"
            />
            <input
              placeholder={t("terminal.snippetTags")}
              value={snippetForm.tags}
              onChange={(e) => setSnippetForm({ ...snippetForm, tags: e.target.value })}
              className="w-full rounded border bg-transparent px-2 py-1 text-xs outline-none focus:border-primary"
            />
            <button
              onClick={() => {
                if (!snippetForm.name || !snippetForm.command) return;
                add({
                  name: snippetForm.name,
                  command: snippetForm.command,
                  tags: snippetForm.tags.split(",").map((t) => t.trim()).filter(Boolean),
                });
                setSnippetForm({ name: "", command: "", tags: "" });
                toast.success(t("terminal.snippetSaved"));
              }}
              disabled={!snippetForm.name || !snippetForm.command}
              className="w-full rounded bg-primary py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              {t("terminal.snippetAdd")}
            </button>
          </div>
          <div className="max-h-60 overflow-auto">
            {snippets.length === 0 ? (
              <div className="py-2 text-center text-xs text-muted-foreground">{t("terminal.noSnippets")}</div>
            ) : (
              snippets.map((s) => (
                <div
                  key={s.id}
                  className="group flex items-center justify-between rounded px-1 py-1 hover:bg-accent"
                >
                  <button
                    onClick={() => {
                      if (activeTab) {
                        sshApi.writeShell(activeTab, s.command + "\r");
                        setSnippetOpen(false);
                      } else {
                        toast.error(t("terminal.openTerminalFirst"));
                      }
                    }}
                    className="min-w-0 flex-1 text-left text-xs"
                    title={s.command}
                  >
                    <div className="truncate font-medium">{s.name}</div>
                    <div className="truncate text-[10px] text-muted-foreground">{s.command}</div>
                  </button>
                  <button
                    onClick={() => remove(s.id)}
                    className="rounded p-1 text-muted-foreground opacity-0 hover:text-red-600 group-hover:opacity-100"
                    title={t("common.delete")}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Search bar */}
      {searchOpen && activeTab && (
        <SearchBar
          onClose={() => setSearchOpen(false)}
          termRef={inputRefs.current.get(activeTab)}
        />
      )}

      {/* Main */}
      <div className="relative flex-1 overflow-hidden">
        {tabs.length === 0 || !activeTab ? (
          <EmptyTerminal onNew={newTab} />
        ) : (
          tabs.map((id) => (
            <div
              key={id}
              className={cn(
                "absolute inset-0",
                id === activeTab ? "visible" : "invisible",
              )}
            >
              <Terminal
                sessionId={id}
                onCommand={id === activeTab ? handleCommand : undefined}
                onInputWriterChange={handleInputWriterChange}
              />
            </div>
          ))
        )}

        {/* Command Palette */}
        {paletteOpen && (
          <CommandPalette
            query={paletteQuery}
            onQueryChange={setPaletteQuery}
            onClose={() => {
              setPaletteOpen(false);
              setPaletteQuery("");
            }}
            onSelect={(text) => {
              setPaletteOpen(false);
              setPaletteQuery("");
              const writer = inputRefs.current.get(activeTab ?? "");
              writer?.(text);
            }}
          />
        )}
      </div>

      {/* Footer status */}
      {activeSession && (
        <div className="flex h-6 shrink-0 items-center justify-between border-t bg-card/50 px-3 text-[10px] text-muted-foreground">
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  activeSession.status === "connected"
                    ? "bg-green-500"
                    : "bg-muted-foreground",
                )}
              />
              {activeSession.status}
            </span>
            <span>
              {activeSession.username}@{activeSession.host}:{activeSession.port}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <span>UTF-8</span>
            <span>100×24</span>
            <span>SSH-2</span>
          </div>
        </div>
      )}
    </div>
  );
}

function EmptyTerminal({ onNew: _onNew }: { onNew: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
      <TerminalIcon className="h-12 w-12 opacity-30" />
      <p className="text-sm">{t("terminal.noActive")}</p>
      <Link
        to="/"
        className="inline-flex h-8 items-center rounded-md border px-3 text-xs transition-colors hover:bg-accent"
      >
        <Plus className="mr-1 h-3 w-3" /> {t("terminal.newConnectionBtn")}
      </Link>
    </div>
  );
}

function SearchBar({
  onClose,
  termRef: _termRef,
}: {
  onClose: () => void;
  termRef?: (data: string) => void;
}) {
  const [query, setQuery] = useState("");
  const { t } = useTranslation();
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 border-b bg-card/80 px-3">
      <Search className="h-3.5 w-3.5 text-muted-foreground" />
      <input
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
        }}
        placeholder={t("terminal.searchPlaceholder")}
        className="flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
      />
      <button
        onClick={onClose}
        className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent"
      >
        <X className="h-3 w-3" />
      </button>
    </div>
  );
}

function CommandPalette({
  query,
  onQueryChange,
  onClose,
  onSelect,
}: {
  query: string;
  onQueryChange: (q: string) => void;
  onClose: () => void;
  onSelect: (text: string) => void;
}) {
  const { searchHistory } = useCommandStore();
  const { t } = useTranslation();
  const results = searchHistory(query, 10);
  const [sel, setSel] = useState(0);

  return (
    <div
      className="absolute inset-x-0 top-12 z-50 mx-auto max-w-2xl px-4"
      onKeyDown={(e) => {
        if (e.key === "ArrowDown")
          setSel((i) => Math.min(i + 1, results.length - 1));
        else if (e.key === "ArrowUp") setSel((i) => Math.max(i - 1, 0));
        else if (e.key === "Enter" && results[sel]) onSelect(results[sel].text);
        else if (e.key === "Escape") onClose();
      }}
    >
      <div className="overflow-hidden rounded-lg border bg-card shadow-2xl">
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <Sparkles className="h-4 w-4 text-primary" />
          <input
            autoFocus
            value={query}
            onChange={(e) => {
              onQueryChange(e.target.value);
              setSel(0);
            }}
            placeholder={t("terminal.commandPalettePlaceholder")}
            className="flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
        <div className="max-h-72 overflow-y-auto">
          {results.length === 0 ? (
            <div className="p-4 text-center text-sm text-muted-foreground">
              {t("terminal.noHistoryMatches")}
            </div>
          ) : (
            results.map((r, i) => (
              <button
                key={i}
                onClick={() => onSelect(r.text)}
                className={cn(
                  "flex w-full items-center gap-2 px-3 py-2 text-left font-mono text-sm transition-colors",
                  i === sel
                    ? "bg-accent text-accent-foreground"
                    : "hover:bg-accent/50",
                )}
              >
                <HistoryIcon className="h-3 w-3 text-muted-foreground" />
                <span className="flex-1 truncate">{r.text}</span>
                {r.frequency && r.frequency > 1 && (
                  <span className="rounded bg-muted px-1.5 py-0.5 text-[10px]">
                    ×{r.frequency}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
