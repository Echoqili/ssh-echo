import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  TerminalSquare,
  Play,
  Loader2,
  CheckCircle2,
  XCircle,
  Server,
  CheckSquare,
  Square,
  Link as ChainIcon,
} from "lucide-react";
import { sshApi, type CommandResult } from "@/lib/tauri";
import { useSessionStore } from "@/stores/sessionStore";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

type ResultStatus = "running" | "success" | "failed";

interface ResultEntry {
  status: ResultStatus;
  result?: CommandResult;
  error?: string;
}

export function BatchExecPage() {
  const { t } = useTranslation();
  const { sessions } = useSessionStore();
  const location = useLocation();
  const navigate = useNavigate();

  const connectedSessions = useMemo(
    () => sessions.filter((s) => s.status === "connected"),
    [sessions],
  );

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [command, setCommand] = useState("");
  const [executing, setExecuting] = useState(false);
  const [results, setResults] = useState<Record<string, ResultEntry>>({});
  const [fromSnippet, setFromSnippet] = useState<{ name: string } | null>(null);

  // P3-F：从 Snippet 页跳转并注入命令
  useEffect(() => {
    const state = location.state as { command?: string; snippetName?: string } | null;
    if (state?.command) {
      setCommand(state.command);
      if (state.snippetName) {
        setFromSnippet({ name: state.snippetName });
        toast.message(t("batch.commandFromSnippet", { name: state.snippetName }));
      }
      // 清理 location.state，避免后退/语言切换时重复触发
      navigate("/batch", { replace: true, state: null });
    }
  }, [location.state, t, navigate]);

  const allSelected =
    connectedSessions.length > 0 &&
    connectedSessions.every((s) => selected.has(s.id));

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelected(new Set());
    } else {
      setSelected(new Set(connectedSessions.map((s) => s.id)));
    }
  };

  const handleExecute = async () => {
    const trimmed = command.trim();
    if (!trimmed) {
      toast.error(t("batch.noCommand"));
      return;
    }
    if (selected.size === 0) {
      toast.error(t("batch.noSessionSelected"));
      return;
    }

    const targetIds = Array.from(selected);
    // 标记为执行中
    setExecuting(true);
    setResults((prev) => {
      const next: Record<string, ResultEntry> = { ...prev };
      for (const id of targetIds) {
        next[id] = { status: "running" };
      }
      return next;
    });

    // 并发执行
    await Promise.allSettled(
      targetIds.map(async (id) => {
        try {
          const result = await sshApi.execute(id, trimmed);
          setResults((prev) => ({
            ...prev,
            [id]: { status: "success", result },
          }));
        } catch (err) {
          setResults((prev) => ({
            ...prev,
            [id]: {
              status: "failed",
              error: err instanceof Error ? err.message : String(err),
            },
          }));
        }
      }),
    );

    setExecuting(false);
    toast.success(t("batch.executed", { count: targetIds.length }));
  };

  return (
    <div className="flex h-full flex-col">
      {/* 顶部工具栏 */}
      <div className="flex h-10 shrink-0 items-center gap-2 border-b bg-card/50 px-3">
        <Link
          to="/"
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent"
          title={t("common.back")}
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <TerminalSquare className="h-4 w-4 shrink-0 text-primary" />
        <h1 className="text-sm font-medium">{t("nav.batch")}</h1>
        {/* P3-F：如果命令来自片段，显示 badge */}
        {fromSnippet && (
          <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] text-primary">
            <ChainIcon className="h-3 w-3" />
            {t("batch.fromSnippet", { name: fromSnippet.name })}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">
          <button
            onClick={handleExecute}
            disabled={executing}
            className="flex h-7 items-center gap-1 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            {executing ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Play className="h-3 w-3" />
            )}
            {executing ? t("batch.executing") : t("batch.execute")}
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        {connectedSessions.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <div className="max-w-md rounded-lg border bg-card p-6 text-center">
              <Server className="mx-auto mb-3 h-10 w-10 text-primary" />
              <h2 className="mb-1 text-base font-semibold">
                {t("batch.noSessions")}
              </h2>
              <p className="mb-4 text-xs text-muted-foreground">
                {t("batch.noSessionsHint")}
              </p>
              <Link
                to="/"
                className="inline-flex h-8 items-center gap-1 rounded bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90"
              >
                <Server className="h-3.5 w-3.5" />
                {t("batch.goConnect")}
              </Link>
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-4xl space-y-4">
            {/* 会话选择区 */}
            <section className="rounded-lg border bg-card/60 p-3">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-xs font-medium text-muted-foreground">
                  {t("batch.selectSessions")}
                  <span className="ml-1.5 text-foreground">
                    ({selected.size}/{connectedSessions.length})
                  </span>
                </h2>
                <button
                  onClick={toggleSelectAll}
                  className="flex h-6 items-center gap-1 rounded px-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                >
                  {allSelected ? (
                    <CheckSquare className="h-3.5 w-3.5" />
                  ) : (
                    <Square className="h-3.5 w-3.5" />
                  )}
                  {allSelected ? t("batch.deselectAll") : t("batch.selectAll")}
                </button>
              </div>
              <div className="space-y-0.5">
                {connectedSessions.map((s) => {
                  const checked = selected.has(s.id);
                  return (
                    <label
                      key={s.id}
                      className={cn(
                        "flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-xs transition-colors hover:bg-accent/50",
                        checked && "bg-accent/30",
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSelect(s.id)}
                        className="h-3.5 w-3.5 cursor-pointer accent-primary"
                      />
                      <span className="font-medium">{s.name}</span>
                      <span className="font-mono text-muted-foreground">
                        {s.username}@{s.host}:{s.port}
                      </span>
                    </label>
                  );
                })}
              </div>
            </section>

            {/* 命令输入区 */}
            <section className="rounded-lg border bg-card/60 p-3">
              <label className="mb-2 block text-xs font-medium text-muted-foreground">
                {t("batch.command")}
              </label>
              <textarea
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder={t("batch.commandPlaceholder")}
                rows={4}
                className="w-full resize-y rounded-md border bg-transparent px-2 py-1.5 font-mono text-xs outline-none focus:border-primary"
                spellCheck={false}
              />
            </section>

            {/* 结果区 */}
            {Object.keys(results).length > 0 && (
              <section className="space-y-2">
                <h2 className="text-xs font-medium text-muted-foreground">
                  {t("batch.results")}
                </h2>
                {Object.entries(results).map(([sessionId, entry]) => {
                  const session = sessions.find((s) => s.id === sessionId);
                  return (
                    <ResultCard
                      key={sessionId}
                      name={session?.name ?? sessionId}
                      target={
                        session
                          ? `${session.username}@${session.host}:${session.port}`
                          : sessionId
                      }
                      entry={entry}
                      executingLabel={t("batch.executing")}
                      exitCodeLabel={t("batch.exitCode")}
                      stdoutLabel={t("batch.stdout")}
                      stderrLabel={t("batch.stderr")}
                      successLabel={t("batch.success")}
                      failedLabel={t("batch.failed")}
                    />
                  );
                })}
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

interface ResultCardProps {
  name: string;
  target: string;
  entry: ResultEntry;
  executingLabel: string;
  exitCodeLabel: string;
  stdoutLabel: string;
  stderrLabel: string;
  successLabel: string;
  failedLabel: string;
}

function ResultCard({
  name,
  target,
  entry,
  executingLabel,
  exitCodeLabel,
  stdoutLabel,
  stderrLabel,
  successLabel,
  failedLabel,
}: ResultCardProps) {
  const { status, result, error } = entry;
  return (
    <div className="overflow-hidden rounded-lg border bg-card/60">
      {/* 标题栏 */}
      <div className="flex items-center gap-2 border-b bg-card/40 px-3 py-2">
        {status === "running" && (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
        )}
        {status === "success" && (
          <CheckCircle2 className="h-3.5 w-3.5 text-green-600 dark:text-green-400" />
        )}
        {status === "failed" && (
          <XCircle className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
        )}
        <span className="text-xs font-medium">{name}</span>
        <span className="font-mono text-[11px] text-muted-foreground">
          {target}
        </span>
        <span className="ml-auto">
          {status === "running" && (
            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
              {executingLabel}
            </span>
          )}
          {status === "success" && (
            <span className="rounded bg-green-500/15 px-1.5 py-0.5 text-[10px] font-medium text-green-600 dark:text-green-400">
              {successLabel}
            </span>
          )}
          {status === "failed" && (
            <span className="rounded bg-red-500/15 px-1.5 py-0.5 text-[10px] font-medium text-red-600 dark:text-red-400">
              {failedLabel}
            </span>
          )}
        </span>
      </div>

      {/* 内容区 */}
      <div className="space-y-2 p-3">
        {status === "running" && (
          <p className="text-xs text-muted-foreground">{executingLabel}</p>
        )}

        {status === "failed" && error && (
          <div>
            <div className="mb-1 text-[11px] font-medium text-red-600 dark:text-red-400">
              {stderrLabel}
            </div>
            <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded bg-red-500/5 p-2 font-mono text-[11px] text-red-700 dark:text-red-300">
              {error}
            </pre>
          </div>
        )}

        {status === "success" && result && (
          <>
            {result.stdout && (
              <div>
                <div className="mb-1 text-[11px] font-medium text-green-700 dark:text-green-300">
                  {stdoutLabel}
                </div>
                <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-green-500/5 p-2 font-mono text-[11px] text-green-800 dark:text-green-200">
                  {result.stdout}
                </pre>
              </div>
            )}
            {result.stderr && (
              <div>
                <div className="mb-1 text-[11px] font-medium text-red-600 dark:text-red-400">
                  {stderrLabel}
                </div>
                <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-red-500/5 p-2 font-mono text-[11px] text-red-700 dark:text-red-300">
                  {result.stderr}
                </pre>
              </div>
            )}
            <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
              <span>
                {exitCodeLabel}:{" "}
                <span
                  className={cn(
                    "font-mono font-medium",
                    result.exitCode === 0
                      ? "text-green-600 dark:text-green-400"
                      : "text-red-600 dark:text-red-400",
                  )}
                >
                  {result.exitCode}
                </span>
              </span>
              {result.durationMs > 0 && (
                <span className="font-mono">{result.durationMs}ms</span>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
