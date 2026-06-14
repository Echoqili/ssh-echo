import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import {
  CheckCircle2,
  Clock,
  Download,
  FileVideo,
  Info,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import { save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import { toast } from "sonner";
import {
  sshApi,
  type AuditCategory,
  type AuditEvent,
  type AuditStatus,
  type TerminalRecording,
  type TerminalRecordingSummary,
} from "@/lib/tauri";
import { filterAuditEvents, summarizeAuditDetails } from "@/lib/audit";
import { cn } from "@/lib/utils";

const CATEGORIES: Array<{ value: AuditCategory | ""; label: string }> = [
  { value: "", label: "全部类型" },
  { value: "connection", label: "连接" },
  { value: "command", label: "命令" },
  { value: "shell", label: "终端" },
  { value: "file", label: "文件" },
  { value: "database", label: "数据库" },
  { value: "security", label: "安全" },
  { value: "system", label: "系统" },
];

const STATUSES: Array<{ value: AuditStatus | ""; label: string }> = [
  { value: "", label: "全部状态" },
  { value: "started", label: "开始" },
  { value: "success", label: "成功" },
  { value: "failure", label: "失败" },
  { value: "info", label: "信息" },
];

type AuditView = "activity" | "recordings";

export function AuditPage() {
  const [view, setView] = useState<AuditView>("activity");

  return (
    <div className="flex h-full flex-col bg-background">
      <header className="flex h-12 shrink-0 items-center justify-between border-b bg-card/50 px-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-primary" />
          <h1 className="text-sm font-semibold">审计</h1>
          <div className="ml-2 flex rounded-md border bg-background p-0.5">
            <button
              onClick={() => setView("activity")}
              className={cn(
                "h-7 rounded px-2 text-xs transition-colors",
                view === "activity"
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              活动
            </button>
            <button
              onClick={() => setView("recordings")}
              className={cn(
                "h-7 rounded px-2 text-xs transition-colors",
                view === "recordings"
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              录制
            </button>
          </div>
        </div>
      </header>

      {view === "activity" ? <ActivityLogView /> : <RecordingBrowser />}
    </div>
  );
}

function ActivityLogView() {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<AuditCategory | "">("");
  const [status, setStatus] = useState<AuditStatus | "">("");

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const list = await sshApi.auditList({ limit: 500 });
      setEvents(list);
    } catch (e) {
      toast.error(`活动日志加载失败: ${e}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const filtered = useMemo(
    () =>
      filterAuditEvents(events, {
        query,
        category: category || undefined,
        status: status || undefined,
      }),
    [events, query, category, status],
  );

  const handleClear = async () => {
    if (!confirm("清空所有活动日志？")) return;
    try {
      await sshApi.auditClear();
      setEvents([]);
      toast.success("活动日志已清空");
    } catch (e) {
      toast.error(`清空失败: ${e}`);
    }
  };

  const handleExport = async () => {
    if (filtered.length === 0) {
      toast.error("暂无可导出的活动日志");
      return;
    }

    try {
      const filePath = await save({
        title: "导出活动日志",
        defaultPath: `ssh-audit-${Date.now()}.json`,
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (!filePath) return;
      await writeTextFile(filePath, JSON.stringify(filtered, null, 2));
      toast.success(`已导出到 ${filePath}`);
    } catch (e) {
      toast.error(`导出失败: ${e}`);
    }
  };

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2">
        <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索主机、用户、动作、摘要"
            className="h-8 w-full rounded-md border bg-background pl-8 pr-3 text-xs outline-none focus:border-primary"
          />
        </div>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value as AuditCategory | "")}
          className="h-8 rounded-md border bg-background px-2 text-xs outline-none focus:border-primary"
        >
          {CATEGORIES.map((item) => (
            <option key={item.value || "all"} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value as AuditStatus | "")}
          className="h-8 rounded-md border bg-background px-2 text-xs outline-none focus:border-primary"
        >
          {STATUSES.map((item) => (
            <option key={item.value || "all"} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
        <div className="ml-auto flex items-center gap-1">
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
            {filtered.length}
          </span>
          <button
            onClick={reload}
            disabled={loading}
            className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent disabled:opacity-50"
            title="刷新"
          >
            <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
          </button>
          <button
            onClick={handleExport}
            className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent"
            title="导出 JSON"
          >
            <Download className="h-4 w-4" />
          </button>
          <button
            onClick={handleClear}
            className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
            title="清空"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      <main className="min-h-0 flex-1 overflow-auto">
        {filtered.length === 0 ? (
          <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
            {loading ? "加载中..." : "暂无活动日志"}
          </div>
        ) : (
          <table className="w-full min-w-[980px] border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 border-b bg-card text-muted-foreground">
              <tr>
                <th className="w-44 px-3 py-2 font-medium">时间</th>
                <th className="w-24 px-3 py-2 font-medium">类型</th>
                <th className="w-24 px-3 py-2 font-medium">状态</th>
                <th className="w-40 px-3 py-2 font-medium">会话</th>
                <th className="w-44 px-3 py-2 font-medium">主机</th>
                <th className="px-3 py-2 font-medium">摘要</th>
                <th className="w-64 px-3 py-2 font-medium">详情</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((event) => (
                <tr
                  key={event.id}
                  className="border-b transition-colors hover:bg-accent/40"
                >
                  <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {formatTime(event.timestamp)}
                    </span>
                  </td>
                  <td className="px-3 py-2">{categoryLabel(event.category)}</td>
                  <td className="px-3 py-2">
                    <StatusBadge status={event.status} />
                  </td>
                  <td className="px-3 py-2 font-mono text-[11px] text-muted-foreground">
                    {event.sessionId?.slice(0, 8) ?? "-"}
                  </td>
                  <td className="px-3 py-2">
                    <div className="min-w-0">
                      <div className="truncate">{event.host ?? "-"}</div>
                      <div className="truncate text-[10px] text-muted-foreground">
                        {event.username ?? ""}
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <div className="max-w-xl truncate" title={event.summary}>
                      {event.summary}
                    </div>
                    <div className="text-[10px] text-muted-foreground">
                      {event.action}
                      {event.durationMs !== undefined
                        ? ` · ${event.durationMs}ms`
                        : ""}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <div
                      className="truncate font-mono text-[11px] text-muted-foreground"
                      title={summarizeAuditDetails(event.details)}
                    >
                      {summarizeAuditDetails(event.details)}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </main>
    </>
  );
}

function RecordingBrowser() {
  const [recordings, setRecordings] = useState<TerminalRecordingSummary[]>([]);
  const [selected, setSelected] = useState<TerminalRecording | null>(null);
  const [loading, setLoading] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const list = await sshApi.recordingList();
      setRecordings(list);
      if (selected && !list.some((item) => item.id === selected.id)) {
        setSelected(null);
      }
    } catch (e) {
      toast.error(`录制列表加载失败: ${e}`);
    } finally {
      setLoading(false);
    }
  }, [selected]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const loadRecording = async (id: string) => {
    try {
      const recording = await sshApi.recordingGet(id);
      setSelected(recording);
    } catch (e) {
      toast.error(`录制读取失败: ${e}`);
    }
  };

  const exportRecording = async () => {
    if (!selected) return;
    try {
      const filePath = await save({
        title: "导出终端录制",
        defaultPath: `terminal-recording-${selected.id.slice(0, 8)}.json`,
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (!filePath) return;
      await writeTextFile(filePath, JSON.stringify(selected, null, 2));
      toast.success(`已导出到 ${filePath}`);
    } catch (e) {
      toast.error(`导出失败: ${e}`);
    }
  };

  const exportAsciicast = async () => {
    if (!selected) return;
    try {
      const cast = await sshApi.recordingExportAsciicast(selected.id, 120, 32);
      const filePath = await save({
        title: "导出 asciicast",
        defaultPath: `terminal-recording-${selected.id.slice(0, 8)}.cast`,
        filters: [{ name: "Asciicast", extensions: ["cast"] }],
      });
      if (!filePath) return;
      await writeTextFile(filePath, cast);
      toast.success(`已导出到 ${filePath}`);
    } catch (e) {
      toast.error(`导出失败: ${e}`);
    }
  };

  const deleteRecording = async () => {
    if (!selected) return;
    if (!confirm("删除这条终端录制？")) return;
    try {
      await sshApi.recordingDelete(selected.id);
      toast.success("终端录制已删除");
      setSelected(null);
      await reload();
    } catch (e) {
      toast.error(`删除失败: ${e}`);
    }
  };

  return (
    <div className="flex min-h-0 flex-1">
      <aside className="flex w-80 shrink-0 flex-col border-r bg-card/30">
        <div className="flex h-10 shrink-0 items-center justify-between border-b px-3">
          <div className="flex items-center gap-2 text-xs font-medium">
            <FileVideo className="h-4 w-4 text-primary" />
            终端录制
          </div>
          <button
            onClick={reload}
            disabled={loading}
            className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent disabled:opacity-50"
            title="刷新"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto">
          {recordings.length === 0 ? (
            <div className="flex h-full items-center justify-center px-4 text-xs text-muted-foreground">
              {loading ? "加载中..." : "暂无终端录制"}
            </div>
          ) : (
            recordings.map((recording) => (
              <button
                key={recording.id}
                onClick={() => loadRecording(recording.id)}
                className={cn(
                  "flex w-full flex-col gap-1 border-b px-3 py-2 text-left text-xs transition-colors hover:bg-accent/50",
                  selected?.id === recording.id && "bg-accent",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium">
                    {recording.username}@{recording.host}
                  </span>
                  <span
                    className={cn(
                      "rounded px-1.5 py-0.5 text-[10px]",
                      recording.status === "active"
                        ? "bg-red-500/10 text-red-600 dark:text-red-400"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {recording.status === "active" ? "录制中" : "完成"}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                  <span>{formatTime(recording.startedAt)}</span>
                  <span>{recording.frameCount} 帧</span>
                </div>
                <div className="font-mono text-[10px] text-muted-foreground">
                  {recording.id.slice(0, 8)} · {recording.durationMs}ms ·{" "}
                  {formatBytes(recording.bytes)}
                </div>
              </button>
            ))
          )}
        </div>
      </aside>

      <section className="min-w-0 flex-1">
        {selected ? (
          <div className="flex h-full flex-col">
            <div className="flex h-10 shrink-0 items-center justify-between border-b px-3">
              <div className="min-w-0 text-xs">
                <span className="font-medium">
                  {selected.username}@{selected.host}
                </span>
                <span className="ml-2 text-muted-foreground">
                  {selected.frameCount} 帧 · {formatBytes(selected.bytes)}
                </span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  onClick={exportAsciicast}
                  className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs transition-colors hover:bg-accent"
                  title="导出 asciicast"
                >
                  <Download className="h-3.5 w-3.5" />
                  cast
                </button>
                <button
                  onClick={exportRecording}
                  className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs transition-colors hover:bg-accent"
                  title="导出 JSON"
                >
                  <Download className="h-3.5 w-3.5" />
                  JSON
                </button>
                <button
                  onClick={deleteRecording}
                  className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                  title="删除"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <RecordingPlayer recording={selected} />
          </div>
        ) : (
          <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
            选择一条终端录制
          </div>
        )}
      </section>
    </div>
  );
}

function RecordingPlayer({ recording }: { recording: TerminalRecording }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const timersRef = useRef<number[]>([]);
  const [playing, setPlaying] = useState(false);

  const stopTimers = useCallback(() => {
    timersRef.current.forEach((timer) => window.clearTimeout(timer));
    timersRef.current = [];
    setPlaying(false);
  }, []);

  useEffect(() => {
    if (!containerRef.current) return;

    const term = new XTerm({
      fontFamily: '"JetBrains Mono", "Cascadia Code", monospace',
      fontSize: 13,
      cursorBlink: false,
      cursorStyle: "bar",
      scrollback: 10000,
      convertEol: true,
      disableStdin: true,
      theme: {
        background: "#0b1020",
        foreground: "#d8dee9",
        cursor: "#d8dee9",
      },
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(containerRef.current);
    fitAddon.fit();

    termRef.current = term;
    fitAddonRef.current = fitAddon;

    const resizeObserver = new ResizeObserver(() => {
      try {
        fitAddon.fit();
      } catch {}
    });
    resizeObserver.observe(containerRef.current);

    return () => {
      resizeObserver.disconnect();
      stopTimers();
      term.dispose();
      termRef.current = null;
      fitAddonRef.current = null;
    };
  }, [stopTimers]);

  useEffect(() => {
    stopTimers();
    termRef.current?.clear();
  }, [recording.id, stopTimers]);

  const play = () => {
    const term = termRef.current;
    if (!term || playing) return;
    stopTimers();
    term.clear();
    setPlaying(true);

    if (recording.frames.length === 0) {
      setPlaying(false);
      return;
    }

    const speed = 4;
    let lastDelay = 0;
    recording.frames.forEach((frame, index) => {
      const delay = Math.max(0, Math.floor(frame.offsetMs / speed));
      lastDelay = Math.max(lastDelay, delay);
      const timer = window.setTimeout(() => {
        term.write(frame.data);
        if (index === recording.frames.length - 1) {
          setPlaying(false);
        }
      }, delay);
      timersRef.current.push(timer);
    });

    const guard = window.setTimeout(() => setPlaying(false), lastDelay + 1000);
    timersRef.current.push(guard);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b px-3">
        <button
          onClick={play}
          disabled={playing}
          className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs transition-colors hover:bg-accent disabled:opacity-50"
        >
          <Play className="h-3.5 w-3.5" />
          播放
        </button>
        <button
          onClick={stopTimers}
          disabled={!playing}
          className="h-7 rounded-md border px-2 text-xs transition-colors hover:bg-accent disabled:opacity-50"
        >
          停止
        </button>
        <span className="text-[10px] text-muted-foreground">
          {recording.durationMs}ms · 4x
        </span>
      </div>
      <div ref={containerRef} className="min-h-0 flex-1 bg-[#0b1020] p-2" />
    </div>
  );
}

function StatusBadge({ status }: { status: AuditStatus }) {
  const config = {
    started: {
      label: "开始",
      icon: Clock,
      className: "bg-blue-500/10 text-blue-600 dark:text-blue-400",
    },
    success: {
      label: "成功",
      icon: CheckCircle2,
      className: "bg-green-500/10 text-green-600 dark:text-green-400",
    },
    failure: {
      label: "失败",
      icon: XCircle,
      className: "bg-red-500/10 text-red-600 dark:text-red-400",
    },
    info: {
      label: "信息",
      icon: Info,
      className: "bg-muted text-muted-foreground",
    },
  }[status];

  const Icon = config.icon;
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center gap-1 rounded px-1.5 text-[10px] font-medium",
        config.className,
      )}
    >
      <Icon className="h-3 w-3" />
      {config.label}
    </span>
  );
}

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString();
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function categoryLabel(category: AuditCategory): string {
  return CATEGORIES.find((item) => item.value === category)?.label ?? category;
}
