import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  Columns,
  Rows,
  RefreshCw,
  Loader2,
  FolderOpen,
  Command,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Terminal } from "@/components/Terminal/Terminal";
import { useSessionStore, type Session } from "@/stores/sessionStore";
import { useCommandStore } from "@/stores/commandStore";
import { useSnippetStore } from "@/stores/snippetStore";
import { sshApi, type Suggestion } from "@/lib/tauri";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { moveTab, tabsExcept, tabsAfter } from "@/lib/tabUtils";

type SplitMode = "none" | "horizontal" | "vertical";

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
 * - 分屏（左右 / 上下）+ 可拖拽分割线
 */
export function TerminalPage() {
  const { sessionId } = useParams<{ sessionId?: string }>();
  const navigate = useNavigate();
  const { sessions, removeSession, updateStatus, setActive, reconnect } = useSessionStore();
  const { addToHistory } = useCommandStore();
  const { snippets, add, remove } = useSnippetStore();
  const { t } = useTranslation();

  const [tabs, setTabs] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState<string | null>(null);
  const [splitMode, setSplitMode] = useState<SplitMode>("none");
  const [splitSessionId, setSplitSessionId] = useState<string | null>(null);
  const [flexRatio, setFlexRatio] = useState(0.5);
  const [searchOpen, setSearchOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const [recordingActive, setRecordingActive] = useState(false);
  const [recordingBusy, setRecordingBusy] = useState(false);
  const [snippetOpen, setSnippetOpen] = useState(false);
  const [snippetForm, setSnippetForm] = useState({ name: "", command: "", tags: "" });
  // P1-3：重连中会话集合，用于按钮禁用与 loading 动画
  const [reconnectingIds, setReconnectingIds] = useState<Set<string>>(new Set());

  // 标签管理增强：拖拽重排 / 右键菜单 / 关闭确认
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ index: number; pos: "before" | "after" } | null>(null);
  const [tabMenu, setTabMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [pendingClose, setPendingClose] = useState<{ ids: string[]; connected: boolean } | null>(null);
  // 供全局键盘处理器读取最新值（避免闭包陈旧）
  const tabsRef = useRef<string[]>(tabs);
  const activeTabRef = useRef<string | null>(activeTab);
  tabsRef.current = tabs;
  activeTabRef.current = activeTab;

  const inputRefs = useRef<Map<string, (data: string) => void>>(new Map());
  const draggingRef = useRef(false);
  const dividerDragCleanup = useRef<(() => void) | null>(null);

  useEffect(() => () => dividerDragCleanup.current?.(), []);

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

  // 录制状态跟随当前激活 tab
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

  // 主 pane 切换到与副 pane 相同的会话时，清空副 pane 选择（避免同一会话渲染两次）
  useEffect(() => {
    if (splitSessionId && activeTab && splitSessionId === activeTab) {
      setSplitSessionId(null);
    }
  }, [activeTab, splitSessionId]);

  // 切换分屏模式：点击已激活的模式则取消分屏（回到 none）
  const toggleSplit = useCallback((mode: "horizontal" | "vertical") => {
    setSplitMode((prev) => (prev === mode ? "none" : mode));
  }, []);

  // 拖拽分割线调整比例
  const handleDividerMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (splitMode === "none") return;
      dividerDragCleanup.current?.();
      e.preventDefault();
      const container = e.currentTarget.parentElement as HTMLElement | null;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const horizontal = splitMode === "horizontal";
      const previousCursor = document.body.style.cursor;
      const previousUserSelect = document.body.style.userSelect;
      draggingRef.current = true;

      const onMove = (ev: MouseEvent) => {
        if (!draggingRef.current) return;
        const offset = horizontal
          ? ev.clientX - rect.left
          : ev.clientY - rect.top;
        const total = horizontal ? rect.width : rect.height;
        if (total <= 0) return;
        const ratio = Math.min(0.9, Math.max(0.1, offset / total));
        setFlexRatio(ratio);
      };
      const onUp = () => {
        draggingRef.current = false;
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        window.removeEventListener("blur", onUp);
        document.body.style.cursor = previousCursor;
        document.body.style.userSelect = previousUserSelect;
        dividerDragCleanup.current = null;
      };
      dividerDragCleanup.current = onUp;
      document.body.style.cursor = horizontal ? "col-resize" : "row-resize";
      document.body.style.userSelect = "none";
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
      window.addEventListener("blur", onUp);
    },
    [splitMode],
  );

  const isConnected = useCallback(
    (id: string) => sessions.find((s) => s.id === id)?.status === "connected",
    [sessions],
  );

  /**
   * 真正执行关闭（可批量）。断开连接 + 移除会话 + 修正激活态/副 pane。
   * 由 requestCloseTab / requestCloseMany 在用户确认后调用。
   */
  const closeTabNow = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) return;
      await Promise.all(
        ids.map((id) =>
          sshApi
            .disconnect(id)
            .catch(() => undefined),
        ),
      );
      ids.forEach((id) => removeSession(id));
      setTabs((prev) => prev.filter((tabId) => !ids.includes(tabId)));
      // 被关闭的会话若正是副 pane，清空副 pane 选择
      ids.forEach((id) => {
        if (splitSessionId === id) setSplitSessionId(null);
      });
      // 若当前激活标签在关闭列表中，切换到剩余最后一个（或全部关闭则回首页）
      if (ids.includes(activeTab ?? "")) {
        const remaining = tabsRef.current.filter((tabId) => !ids.includes(tabId));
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
    },
    [activeTab, navigate, removeSession, setActive, setSplitSessionId, splitSessionId],
  );

  /**
   * 用户请求关闭单个标签：已连接的会话先弹确认框，避免误关生产连接。
   */
  const requestCloseTab = useCallback(
    (id: string) => {
      if (isConnected(id)) setPendingClose({ ids: [id], connected: true });
      else void closeTabNow([id]);
    },
    [closeTabNow, isConnected],
  );

  /**
   * 批量关闭（关闭其他 / 关闭右侧）：只要其中任一为已连接会话，就先弹确认框。
   */
  const requestCloseMany = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const anyConnected = ids.some(isConnected);
      if (anyConnected) setPendingClose({ ids, connected: true });
      else void closeTabNow(ids);
    },
    [closeTabNow, isConnected],
  );

  const newTab = useCallback(() => navigate("/"), [navigate]);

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
    addToHistory(cmd);
    void sshApi.recordCommand(cmd, activeTab).catch(console.error);
  };

  // P1-3：重连会话。重连成功后需要重新启动 PTY Shell，否则终端不会有输出。
  // 这里复用 Terminal 组件已注册的 inputWriter 让其重新触发 startShell。
  const handleReconnect = useCallback(
    async (id: string) => {
      if (reconnectingIds.has(id)) return;
      setReconnectingIds((prev) => new Set(prev).add(id));
      try {
        await reconnect(id);
        // 重连成功后启动新的 PTY Shell。cols/rows 用默认值，后续 resize 会校正。
        await sshApi.startShell(id, 120, 32).catch((e) => {
          toast.error(t("terminal.reconnectShellFailed", { error: String(e) }));
        });
        toast.success(t("terminal.reconnected"));
      } catch (err) {
        toast.error(t("terminal.reconnectFailed", { error: String(err) }));
      } finally {
        setReconnectingIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }
    },
    [reconnectingIds, reconnect, t],
  );

  // 切换 / 跳转标签（供键盘快捷键与右键菜单复用）
  const activateTab = useCallback(
    (id: string) => {
      setActiveTab(id);
      setActive(id);
      navigate(`/terminal/${id}`);
    },
    [navigate, setActive],
  );

  // 标签键盘快捷键（输入焦点落在输入框/文本域时跳过，避免劫持正常输入）
  useEffect(() => {
    const isTyping = (el: EventTarget | null) =>
      el instanceof HTMLElement &&
      !!el.closest('input, textarea, [contenteditable="true"]');
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (isTyping(e.target)) return;
      const list = tabsRef.current;
      if (list.length === 0) return;
      if (e.key === "Tab" && !e.shiftKey) {
        e.preventDefault();
        const i = list.indexOf(activeTabRef.current ?? "");
        const next = list[(i + 1) % list.length] ?? list[0];
        activateTab(next);
      } else if (e.key === "Tab" && e.shiftKey) {
        e.preventDefault();
        const i = list.indexOf(activeTabRef.current ?? "");
        const prev = list[(i - 1 + list.length) % list.length] ?? list[0];
        activateTab(prev);
      } else if (e.key.toLowerCase() === "w") {
        e.preventDefault();
        const cur = activeTabRef.current;
        if (cur) requestCloseTab(cur);
      } else if (e.key.toLowerCase() === "t") {
        e.preventDefault();
        newTab();
      } else if (/^[1-9]$/.test(e.key)) {
        e.preventDefault();
        const target = list[parseInt(e.key, 10) - 1];
        if (target) activateTab(target);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activateTab, newTab, requestCloseTab]);

  // 右键菜单打开时，监听 Esc / 滚动 / 缩放自动关闭
  useEffect(() => {
    if (!tabMenu) return;
    const close = () => setTabMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [tabMenu]);

  // 拖拽重排：记录拖动源、计算插入位置、落点时调用 moveTab
  const onTabDragStart = (e: React.DragEvent, id: string) => {
    setDragId(id);
    e.dataTransfer.effectAllowed = "move";
    try {
      e.dataTransfer.setData("text/plain", id);
    } catch {}
  };
  const onTabDragOver = (e: React.DragEvent, index: number) => {
    if (!dragId) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const pos: "before" | "after" =
      e.clientX < rect.left + rect.width / 2 ? "before" : "after";
    setDropTarget({ index, pos });
  };
  const onTabDrop = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    if (!dragId) return;
    const from = tabsRef.current.indexOf(dragId);
    if (from < 0) return;
    let to = index + (dropTarget?.pos === "after" ? 1 : 0);
    if (from < to) to -= 1;
    if (to >= 0 && to < tabsRef.current.length) {
      setTabs((prev) => moveTab(prev, from, to));
    }
    setDragId(null);
    setDropTarget(null);
  };
  const onTabDragEnd = () => {
    setDragId(null);
    setDropTarget(null);
  };

  // 右键菜单：关闭 / 关闭其他 / 关闭右侧
  const openTabMenu = (id: string, e: React.MouseEvent) => {
    e.preventDefault();
    setTabMenu({ id, x: e.clientX, y: e.clientY });
  };
  const closeTabMenu = useCallback(() => setTabMenu(null), []);

  const activeSession = sessions.find((s) => s.id === activeTab);

  // 副 pane 可选会话：排除当前激活 tab
  const availableSplitSessions: Session[] = tabs
    .filter((id) => id !== activeTab)
    .map((id) => sessions.find((s) => s.id === id))
    .filter((s): s is Session => Boolean(s));

  // 副 pane 是否真正展示 Terminal：已选择会话且与主 pane 不同
  const showSplitTerminal =
    splitMode !== "none" &&
    splitSessionId !== null &&
    splitSessionId !== activeTab;

  // Keep every terminal under the same keyed parent across layout changes.
  // Moving it between React subtrees would dispose xterm and restart its PTY.
  const primaryBounds = {
    left: 0,
    top: 0,
    width: splitMode === "horizontal" ? `calc(${flexRatio * 100}% - 2px)` : "100%",
    height: splitMode === "vertical" ? `calc(${flexRatio * 100}% - 2px)` : "100%",
  };
  const secondaryBounds = {
    left: splitMode === "horizontal" ? `calc(${flexRatio * 100}% + 2px)` : 0,
    top: splitMode === "vertical" ? `calc(${flexRatio * 100}% + 2px)` : 0,
    width: splitMode === "horizontal" ? `calc(${(1 - flexRatio) * 100}% - 2px)` : "100%",
    height: splitMode === "vertical" ? `calc(${(1 - flexRatio) * 100}% - 2px)` : "100%",
  };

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
            tabs.map((id, i) => {
              const s = sessions.find((x) => x.id === id);
              const isActive = id === activeTab;
              const isReconnecting = reconnectingIds.has(id);
              const canReconnect =
                s && !isReconnecting && (s.status === "disconnected" || s.status === "error");
              const isDropBefore = dropTarget?.index === i && dropTarget.pos === "before";
              const isDropAfter = dropTarget?.index === i && dropTarget.pos === "after";
              return (
                <div
                  key={id}
                  draggable
                  title={t("terminal.tabReorderHint")}
                  onClick={() => {
                    setActiveTab(id);
                    setActive(id);
                    navigate(`/terminal/${id}`);
                  }}
                  onMouseDown={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      requestCloseTab(id);
                    }
                  }}
                  onContextMenu={(e) => openTabMenu(id, e)}
                  onDragStart={(e) => onTabDragStart(e, id)}
                  onDragOver={(e) => onTabDragOver(e, i)}
                  onDrop={(e) => onTabDrop(e, i)}
                  onDragEnd={onTabDragEnd}
                  className={cn(
                    "group flex h-9 cursor-pointer items-center gap-2 border-r px-3 text-xs transition-colors",
                    isActive
                      ? "border-b-2 border-b-primary bg-background"
                      : "text-muted-foreground hover:bg-accent/50",
                    (isDropBefore || isDropAfter) &&
                      "outline outline-2 -outline-offset-2 outline-primary",
                  )}
                >
                  {s?.status === "connected" ? (
                    <Wifi className="h-3 w-3 text-green-500" />
                  ) : s?.status === "connecting" || isReconnecting ? (
                    <RefreshCw className="h-3 w-3 animate-spin text-amber-500" />
                  ) : (
                    <WifiOff className="h-3 w-3 text-red-500" />
                  )}
                  <span className="max-w-[160px] truncate font-medium">
                    {s?.name ?? id.slice(0, 8)}
                  </span>
                  {canReconnect && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleReconnect(id);
                      }}
                      className="ml-1 rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-foreground group-hover:opacity-100"
                      title={t("terminal.reconnect")}
                    >
                      <RefreshCw className="h-3 w-3" />
                    </button>
                  )}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      requestCloseTab(id);
                    }}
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
          {/* 左右分割（horizontal） */}
          <button
            onClick={() => toggleSplit("horizontal")}
            disabled={!activeTab}
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent disabled:opacity-40",
              splitMode === "horizontal" && "bg-accent text-accent-foreground",
            )}
            title={t("terminal.splitHorizontal")}
          >
            <Columns className="h-3.5 w-3.5" />
          </button>
          {/* P1-3：重连当前会话（仅在主 pane 会话断开/出错时启用） */}
          <button
            onClick={() => activeTab && handleReconnect(activeTab)}
            disabled={
              !activeTab ||
              reconnectingIds.has(activeTab) ||
              activeSession?.status === "connected" ||
              activeSession?.status === "connecting"
            }
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent disabled:opacity-40",
              reconnectingIds.has(activeTab ?? "") && "text-amber-500 hover:text-amber-500",
              activeSession?.status === "disconnected" || activeSession?.status === "error"
                ? "text-red-500 hover:text-red-500"
                : "",
            )}
            title={t("terminal.reconnect")}
          >
            <RefreshCw
              className={cn(
                "h-3.5 w-3.5",
                reconnectingIds.has(activeTab ?? "") && "animate-spin",
              )}
            />
          </button>
          {/* 上下分割（vertical） */}
          <button
            onClick={() => toggleSplit("vertical")}
            disabled={!activeTab}
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent disabled:opacity-40",
              splitMode === "vertical" && "bg-accent text-accent-foreground",
            )}
            title={t("terminal.splitVertical")}
          >
            <Rows className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => setSearchOpen((v) => !v)}
            disabled={!activeTab}
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent disabled:opacity-40",
              searchOpen && "bg-accent text-accent-foreground",
            )}
            title={t("terminal.searchTitle")}
          >
            <Search className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => setPaletteOpen((v) => !v)}
            disabled={!activeTab}
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent disabled:opacity-40",
              paletteOpen && "bg-accent text-accent-foreground",
            )}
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
                  tags: snippetForm.tags.split(",").map((tag) => tag.trim()).filter(Boolean),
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
          <div className="absolute inset-0">
            {tabs.map((id) => {
              const secondary = showSplitTerminal && id === splitSessionId;
              const session = sessions.find((item) => item.id === id);
              return (
                <div
                  key={id}
                  data-terminal-pane={id}
                  className="absolute min-h-0 min-w-0 overflow-hidden"
                  style={secondary ? secondaryBounds : primaryBounds}
                  hidden={id !== activeTab && !secondary}
                >
                  <Terminal
                    sessionId={id}
                    onCommand={handleCommand}
                    onInputWriterChange={handleInputWriterChange}
                  />
                  {session && (session.status === "disconnected" || session.status === "error") && (
                    <DisconnectedOverlay
                      sessionId={id}
                      isReconnecting={reconnectingIds.has(id)}
                      onReconnect={() => handleReconnect(id)}
                    />
                  )}
                  {session?.status === "connecting" && reconnectingIds.has(id) && (
                    <ReconnectingOverlay />
                  )}
                </div>
              );
            })}
            {splitMode !== "none" && (
              <>
                <div
                  onMouseDown={handleDividerMouseDown}
                  className={cn(
                    "absolute bg-border transition-colors hover:bg-primary/40",
                    splitMode === "horizontal" ? "cursor-col-resize" : "cursor-row-resize",
                  )}
                  style={splitMode === "horizontal"
                    ? { left: primaryBounds.width, top: 0, width: 4, height: "100%" }
                    : { left: 0, top: primaryBounds.height, width: "100%", height: 4 }}
                />
                {!showSplitTerminal && (
                  <div className="absolute overflow-hidden" style={secondaryBounds}>
                    <SplitSessionSelector
                      sessions={availableSplitSessions}
                      onSelect={setSplitSessionId}
                    />
                  </div>
                )}
              </>
            )}
          </div>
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

      {/* 标签右键菜单：关闭 / 关闭其他 / 关闭右侧 */}
      {tabMenu && (
        <>
          <div
            className="fixed inset-0 z-40"
            onMouseDown={closeTabMenu}
            onContextMenu={(e) => {
              e.preventDefault();
              closeTabMenu();
            }}
          />
          <div
            className="fixed z-50 min-w-[160px] rounded-md border bg-card py-1 shadow-xl"
            style={{ left: tabMenu.x, top: tabMenu.y }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => {
                requestCloseTab(tabMenu.id);
                closeTabMenu();
              }}
              className="block w-full px-3 py-1.5 text-left text-xs hover:bg-accent"
            >
              {t("terminal.tabMenuClose")}
            </button>
            <button
              onClick={() => {
                requestCloseMany(tabsExcept(tabsRef.current, tabMenu.id));
                closeTabMenu();
              }}
              className="block w-full px-3 py-1.5 text-left text-xs hover:bg-accent"
            >
              {t("terminal.tabMenuCloseOthers")}
            </button>
            <button
              onClick={() => {
                requestCloseMany(tabsAfter(tabsRef.current, tabMenu.id));
                closeTabMenu();
              }}
              className="block w-full px-3 py-1.5 text-left text-xs hover:bg-accent"
            >
              {t("terminal.tabMenuCloseRight")}
            </button>
          </div>
        </>
      )}

      {/* 关闭已连接会话的确认框 */}
      {pendingClose && (
        <TabCloseConfirm
          count={pendingClose.ids.length}
          onConfirm={() => {
            const ids = pendingClose.ids;
            setPendingClose(null);
            void closeTabNow(ids);
          }}
          onCancel={() => setPendingClose(null)}
        />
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

/**
 * 副 pane 会话选择器：列出当前已打开的其它会话供分屏使用
 */
function SplitSessionSelector({
  sessions,
  onSelect,
}: {
  sessions: Session[];
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-4 text-muted-foreground">
      <Columns className="h-8 w-8 opacity-30" />
      <p className="text-sm">{t("terminal.splitSelectSession")}</p>
      {sessions.length === 0 ? (
        <p className="text-xs">{t("terminal.splitNoOtherSession")}</p>
      ) : (
        <div className="w-full max-w-xs space-y-1">
          {sessions.map((s) => (
            <button
              key={s.id}
              onClick={() => onSelect(s.id)}
              className="flex w-full items-center gap-2 rounded border px-3 py-2 text-left text-xs transition-colors hover:bg-accent"
            >
              {s.status === "connected" ? (
                <Wifi className="h-3 w-3 shrink-0 text-green-500" />
              ) : (
                <WifiOff className="h-3 w-3 shrink-0 text-muted-foreground" />
              )}
              <span className="truncate font-medium">{s.name}</span>
              <span className="ml-auto truncate text-[10px] opacity-60">
                {s.host}:{s.port}
              </span>
            </button>
          ))}
        </div>
      )}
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
  const [sel, setSel] = useState(0);
  const [remoteSuggestions, setRemoteSuggestions] = useState<Suggestion[]>([]);
  const [loadingRemote, setLoadingRemote] = useState(false);
  const reqIdRef = useRef(0);

  // P3-5：去抖拉取后端补全建议（历史 + 内置 + 远程 shell + 路径）
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setRemoteSuggestions([]);
      setLoadingRemote(false);
      return;
    }
    setLoadingRemote(true);
    const reqId = ++reqIdRef.current;
    const timer = window.setTimeout(async () => {
      try {
        const list = await sshApi.autocomplete(q, 15);
        // 仅保留最新请求的结果，避免乱序覆盖
        if (reqId === reqIdRef.current) {
          setRemoteSuggestions(list);
        }
      } catch {
        if (reqId === reqIdRef.current) setRemoteSuggestions([]);
      } finally {
        if (reqId === reqIdRef.current) setLoadingRemote(false);
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [query]);

  // 合并：本地历史（前端持久化）+ 后端多源补全；去重保留最高分
  const merged = useMemo(() => {
    const local = searchHistory(query, 10).map((h) => ({
      text: h.text,
      description: undefined as string | undefined,
      source: "history" as const,
      score: 1000 + (h.frequency ?? 0) * 10,
      frequency: h.frequency ?? 0,
    }));
    const seen = new Set<string>();
    const combined: Suggestion[] = [];
    for (const item of local) {
      if (!seen.has(item.text)) {
        seen.add(item.text);
        combined.push(item);
      }
    }
    for (const item of remoteSuggestions) {
      if (!seen.has(item.text)) {
        seen.add(item.text);
        combined.push(item);
      }
    }
    combined.sort((a, b) => b.score - a.score || b.frequency - a.frequency);
    return combined.slice(0, 20);
  }, [query, remoteSuggestions, searchHistory]);

  // query 变化时重置选中
  useEffect(() => {
    setSel(0);
  }, [query]);

  return (
    <div
      className="absolute inset-x-0 top-12 z-50 mx-auto max-w-2xl px-4"
      onKeyDown={(e) => {
        if (e.key === "ArrowDown")
          setSel((i) => Math.min(i + 1, merged.length - 1));
        else if (e.key === "ArrowUp") setSel((i) => Math.max(i - 1, 0));
        else if (e.key === "Enter" && merged[sel]) onSelect(merged[sel].text);
        else if (e.key === "Escape") onClose();
      }}
    >
      <div className="overflow-hidden rounded-lg border bg-card shadow-2xl">
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <Sparkles className="h-4 w-4 text-primary" />
          <input
            autoFocus
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder={t("terminal.commandPalettePlaceholder")}
            className="flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          {loadingRemote && (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
          )}
        </div>
        <div className="max-h-72 overflow-y-auto">
          {merged.length === 0 && !loadingRemote ? (
            <div className="p-4 text-center text-sm text-muted-foreground">
              {t("terminal.noHistoryMatches")}
            </div>
          ) : merged.length === 0 && loadingRemote ? (
            <div className="flex items-center justify-center gap-2 p-4 text-sm text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {t("terminal.paletteLoading")}
            </div>
          ) : (
            merged.map((r, i) => (
              <button
                key={`${r.source}-${r.text}-${i}`}
                onClick={() => onSelect(r.text)}
                className={cn(
                  "flex w-full items-center gap-2 px-3 py-2 text-left font-mono text-sm transition-colors",
                  i === sel
                    ? "bg-accent text-accent-foreground"
                    : "hover:bg-accent/50",
                )}
              >
                <SourceBadge source={r.source} t={t} />
                <span className="min-w-0 flex-1 truncate">{r.text}</span>
                {r.description && (
                  <span className="hidden shrink-0 truncate text-[10px] text-muted-foreground sm:inline-block sm:max-w-[180px]">
                    {r.description}
                  </span>
                )}
                {r.frequency > 1 && (
                  <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px]">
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

/** P3-5：补全来源徽章（颜色区分） */
function SourceBadge({
  source,
  t,
}: {
  source: Suggestion["source"];
  t: (key: string) => string;
}) {
  const config: Record<
    Suggestion["source"],
    { icon: typeof HistoryIcon; color: string; label: string }
  > = {
    history: { icon: HistoryIcon, color: "text-blue-500", label: t("terminal.sourceHistory") },
    builtin: { icon: Command, color: "text-emerald-500", label: t("terminal.sourceBuiltin") },
    remoteshell: { icon: Radio, color: "text-violet-500", label: t("terminal.sourceRemoteShell") },
    filepath: { icon: FolderOpen, color: "text-amber-500", label: t("terminal.sourceFilePath") },
  };
  const cfg = config[source] ?? config.history;
  const Icon = cfg.icon;
  return (
    <span
      className={cn("flex h-5 w-5 shrink-0 items-center justify-center", cfg.color)}
      title={cfg.label}
      aria-label={cfg.label}
    >
      <Icon className="h-3.5 w-3.5" />
    </span>
  );
}

/**
 * P1-3：终端断开/出错时的覆盖层。
 *
 * - 半透明覆盖在终端上方，提示用户当前连接已断开
 * - 提供「重新连接」按钮触发 reconnect 流程
 * - 不阻塞终端 DOM，仅作为视觉提示
 */
function DisconnectedOverlay({
  sessionId: _sessionId,
  isReconnecting,
  onReconnect,
}: {
  sessionId: string;
  isReconnecting: boolean;
  onReconnect: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center bg-background/60 backdrop-blur-sm">
      <div className="flex max-w-sm flex-col items-center gap-3 rounded-lg border bg-card p-6 text-center shadow-lg">
        <WifiOff className="h-8 w-8 text-red-500" />
        <div>
          <p className="text-sm font-medium">{t("terminal.disconnectedTitle")}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("terminal.disconnectedHint")}
          </p>
        </div>
        <button
          onClick={onReconnect}
          disabled={isReconnecting}
          className="inline-flex h-8 items-center gap-2 rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
        >
          <RefreshCw className={cn("h-3.5 w-3.5", isReconnecting && "animate-spin")} />
          {isReconnecting ? t("terminal.reconnecting") : t("terminal.reconnect")}
        </button>
      </div>
    </div>
  );
}

/**
 * P1-3：重连中提示覆盖层（不阻塞，仅展示加载状态）
 */
function ReconnectingOverlay() {
  const { t } = useTranslation();
  return (
    <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-background/30">
      <div className="flex items-center gap-2 rounded-md border bg-card px-4 py-2 text-xs shadow">
        <RefreshCw className="h-3.5 w-3.5 animate-spin text-amber-500" />
        <span>{t("terminal.reconnecting")}</span>
      </div>
    </div>
  );
}

/**
 * 关闭已连接会话前的确认框。
 *
 * - 单标签：提示该连接仍活跃，关闭会断开服务器会话。
 * - 多标签：提示将关闭 N 个连接。
 * - Enter 确认 / Esc 取消。
 */
function TabCloseConfirm({
  count,
  onConfirm,
  onCancel,
}: {
  count: number;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
      else if (e.key === "Enter") onConfirm();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onConfirm, onCancel]);
  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40"
      onMouseDown={onCancel}
    >
      <div
        className="w-80 rounded-lg border bg-card p-4 shadow-xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <p className="text-sm font-medium">{t("terminal.closeConfirmTitle")}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {count > 1
            ? t("terminal.closeConfirmMany", { count })
            : t("terminal.closeConfirmConnected")}
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <button
            onClick={onCancel}
            className="rounded border px-3 py-1 text-xs transition-colors hover:bg-accent"
          >
            {t("terminal.cancel")}
          </button>
          <button
            onClick={onConfirm}
            className="rounded bg-destructive px-3 py-1 text-xs font-medium text-destructive-foreground transition-colors hover:bg-destructive/90"
          >
            {t("terminal.confirm")}
          </button>
        </div>
      </div>
    </div>
  );
}
