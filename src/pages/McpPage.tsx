import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bot,
  Play,
  Square,
  RefreshCw,
  Copy,
  Check,
  Terminal,
  FolderOpen,
  Activity,
  AlertCircle,
  Loader2,
  Server,
  Shield,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useMcpStore } from "@/stores/mcpStore";
import { cn } from "@/lib/utils";
import type { McpSecurityConfig, McpSecurityLevel } from "@/lib/tauri";

/** 从工具的 inputSchema 中解析必填入参名 */
function requiredParams(schema: Record<string, unknown> | undefined): string[] {
  const req = schema?.required;
  if (Array.isArray(req)) {
    return req.filter((x): x is string => typeof x === "string");
  }
  return [];
}

export function McpPage() {
  const { t } = useTranslation();
  const {
    tools,
    sessions,
    status,
    loadingTools,
    loadingStatus,
    loadingSessions,
    calling,
    starting,
    stopping,
    error,
    policyError,
    securityConfig,
    loadingSecurity,
    savingSecurity,
    lastResult,
    lastTool,
    loadTools,
    loadStatus,
    loadSessions,
    loadSecurityConfig,
    updateSecurityConfig,
    callTool,
    startServer,
    stopServer,
    clearError,
  } = useMcpStore();

  const [selectedTool, setSelectedTool] = useState<string>("");
  const [sessionId, setSessionId] = useState<string>("");
  const [command, setCommand] = useState<string>("");
  const [path, setPath] = useState<string>("/");
  const [serverCommand, setServerCommand] = useState<string>("");
  const [serverArgs, setServerArgs] = useState<string>("");
  const [serverEnabled, setServerEnabled] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);
  const [draftSecurity, setDraftSecurity] = useState<McpSecurityConfig | null>(null);
  const [confirmDisableRm, setConfirmDisableRm] = useState<boolean>(false);

  useEffect(() => {
    loadTools();
    loadStatus();
    loadSessions();
    loadSecurityConfig();
  }, [loadTools, loadStatus, loadSessions, loadSecurityConfig]);

  useEffect(() => {
    if (securityConfig) setDraftSecurity(securityConfig);
  }, [securityConfig]);

  // 默认选中第一个工具
  useEffect(() => {
    if (!selectedTool && tools.length > 0) {
      setSelectedTool(tools[0].name);
    }
  }, [tools, selectedTool]);

  const currentTool = useMemo(
    () => tools.find((tl) => tl.name === selectedTool) ?? null,
    [tools, selectedTool],
  );
  const required = useMemo(() => requiredParams(currentTool?.inputSchema), [currentTool]);

  const buildParams = useCallback((): Record<string, unknown> => {
    const p: Record<string, unknown> = {};
    if (required.includes("sessionId")) p.sessionId = sessionId;
    if (required.includes("command")) p.command = command;
    if (required.includes("path")) p.path = path;
    return p;
  }, [required, sessionId, command, path]);

  const handleCall = useCallback(async () => {
    if (!selectedTool) return;
    // 边界校验：需要 sessionId 的工具必须已选择会话
    if (required.includes("sessionId") && !sessionId) {
      toast.error(t("mcp.requiresSession"));
      return;
    }
    const result = await callTool(selectedTool, buildParams());
    if (result && result.isError) {
      toast.warning(t("mcp.callReturnedError"));
    } else if (result) {
      toast.success(t("mcp.callOk"));
    }
  }, [selectedTool, required, sessionId, callTool, buildParams, t]);

  const handleStart = useCallback(async () => {
    if (!serverCommand.trim()) {
      toast.error(t("mcp.emptyCommand"));
      return;
    }
    const args = serverArgs
      .split(",")
      .map((a) => a.trim())
      .filter((a) => a.length > 0);
    await startServer({ command: serverCommand, args, enabled: serverEnabled });
  }, [serverCommand, serverArgs, serverEnabled, startServer, t]);

  const handleSaveSecurity = useCallback(async () => {
    if (!draftSecurity) return;
    const ok = await updateSecurityConfig(draftSecurity);
    if (ok) {
      setConfirmDisableRm(false);
      toast.success(t("mcp.saved"));
    }
  }, [draftSecurity, updateSecurityConfig, t]);

  const handleCopy = useCallback(async () => {
    if (!lastResult) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(lastResult.content, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* ignore */
    }
  }, [lastResult]);

  const running = status?.running ?? false;

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* 头部 */}
      <header className="flex items-center gap-2 border-b px-4 py-3">
        <Bot className="h-5 w-5 text-primary" aria-hidden="true" />
        <div className="min-w-0">
          <h1 className="text-sm font-semibold">{t("nav.mcp")}</h1>
          <p className="truncate text-xs text-muted-foreground">{t("mcp.subtitle")}</p>
        </div>
        <button
          onClick={() => {
            loadTools();
            loadStatus();
            loadSessions();
          }}
          className="ml-auto flex h-8 w-8 items-center justify-center rounded-md hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          title={t("common.refresh")}
          aria-label={t("common.refresh")}
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
        </button>
      </header>

      {/* 全局错误条 */}
      {error && (
        <div
          className="mx-4 mt-3 flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          role="alert"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{error}</span>
          <button
            onClick={clearError}
            className="shrink-0 rounded px-1 text-destructive hover:underline"
          >
            ✕
          </button>
        </div>
      )}

      {/* 结构化策略拦截卡片（独立于工具目录，始终可见） */}
      {policyError && (
        <div
          data-testid="mcp-policy-error"
          role="alert"
          className={cn(
            "mx-4 mt-3 rounded-md border p-3 text-xs",
            policyError.hardBlock
              ? "border-destructive/50 bg-destructive/10 text-destructive"
              : "border-primary/40 bg-accent/40 text-foreground",
          )}
        >
          <div className="flex flex-wrap items-center gap-2 font-medium">
            <Shield className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t("mcp.policyBlocked")}</span>
            <span className="rounded bg-background/70 px-1.5 py-0.5 font-mono text-[10px]">
              {t("mcp.policyCode")}: {policyError.code}
            </span>
            {policyError.hardBlock && (
              <span className="rounded bg-destructive/20 px-1.5 py-0.5 text-[10px]">
                {t("mcp.hardBlock")}
              </span>
            )}
          </div>
          <p className="mt-1.5">{policyError.message}</p>
          {policyError.hint && <p className="mt-1 opacity-90">{policyError.hint}</p>}
        </div>
      )}

      <div className="flex-1 space-y-6 overflow-y-auto p-4">
        {/* ===== 内置工具 ===== */}
        <section>
          <h2 className="mb-1 text-sm font-medium">{t("mcp.builtin")}</h2>
          <p className="mb-3 text-xs text-muted-foreground">{t("mcp.builtinDesc")}</p>

          {loadingTools ? (
            <div className="flex items-center gap-2 rounded-md border border-dashed p-6 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              {t("common.loading")}
            </div>
          ) : tools.length === 0 ? (
            <div className="rounded-md border border-dashed p-6 text-sm text-muted-foreground">
              {t("mcp.noTools")}
            </div>
          ) : (
            <div className="space-y-4">
              {/* 工具目录参考 */}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {tools.map((tl) => (
                  <div
                    key={tl.name}
                    data-testid="tool-card"
                    className={cn(
                      "rounded-md border p-3 text-xs transition-colors",
                      tl.name === selectedTool
                        ? "border-primary bg-accent/40"
                        : "hover:border-primary/50",
                    )}
                  >
                    <div className="flex items-center gap-1.5 font-medium text-foreground">
                      {tl.category === "sftp" ? (
                        <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : tl.category === "monitor" ? (
                        <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {tl.name}
                      <span className="ml-auto rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        {tl.category}
                      </span>
                    </div>
                    <p className="mt-1 text-muted-foreground">{tl.description}</p>
                  </div>
                ))}
              </div>

              {/* 调用面板 */}
              <div className="rounded-md border p-4">
                <div className="mb-3 flex flex-wrap items-end gap-3">
                  <label className="flex flex-col gap-1 text-xs">
                    <span className="text-muted-foreground">{t("mcp.tool")}</span>
                    <select
                      value={selectedTool}
                      onChange={(e) => setSelectedTool(e.target.value)}
                      className="h-9 min-w-[12rem] rounded-md border bg-background px-2 text-sm"
                    >
                      {tools.map((tl) => (
                        <option key={tl.name} value={tl.name}>
                          {tl.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  {required.includes("sessionId") && (
                    <label className="flex flex-col gap-1 text-xs">
                      <span className="text-muted-foreground">{t("mcp.sessionId")}</span>
                      <select
                        value={sessionId}
                        onChange={(e) => setSessionId(e.target.value)}
                        className="h-9 min-w-[12rem] rounded-md border bg-background px-2 text-sm"
                        disabled={loadingSessions}
                      >
                        <option value="">{t("mcp.selectSession")}</option>
                        {sessions.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>

                {required.includes("command") && (
                  <label className="mb-3 flex flex-col gap-1 text-xs">
                    <span className="text-muted-foreground">{t("mcp.command")}</span>
                    <textarea
                      value={command}
                      onChange={(e) => setCommand(e.target.value)}
                      rows={3}
                      placeholder="ls -la"
                      className="resize-y rounded-md border bg-background px-2 py-1.5 font-mono text-sm"
                    />
                  </label>
                )}

                {required.includes("path") && (
                  <label className="mb-3 flex flex-col gap-1 text-xs">
                    <span className="text-muted-foreground">{t("mcp.path")}</span>
                    <input
                      value={path}
                      onChange={(e) => setPath(e.target.value)}
                      className="h-9 rounded-md border bg-background px-2 font-mono text-sm"
                    />
                  </label>
                )}

                <button
                  onClick={handleCall}
                  disabled={calling}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {calling ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Play className="h-4 w-4" aria-hidden="true" />
                  )}
                  {calling ? t("mcp.calling") : t("mcp.call")}
                </button>

                {/* 结果 */}
                <div className="mt-4">
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-xs text-muted-foreground">
                      {t("mcp.result")}
                      {lastTool ? ` · ${lastTool}` : ""}
                    </span>
                    {lastResult && (
                      <button
                        onClick={handleCopy}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                      >
                        {copied ? (
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {copied ? t("mcp.copied") : t("mcp.copy")}
                      </button>
                    )}
                  </div>
                  <pre className="max-h-72 overflow-auto rounded-md border bg-muted/40 p-3 text-xs">
                    {lastResult ? JSON.stringify(lastResult.content, null, 2) : t("mcp.noResult")}
                  </pre>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* ===== 外部 MCP 服务器 ===== */}
        <section>
          <h2 className="mb-1 flex items-center gap-1.5 text-sm font-medium">
            <Server className="h-4 w-4" aria-hidden="true" />
            {t("mcp.server")}
          </h2>
          <p className="mb-3 text-xs text-muted-foreground">{t("mcp.serverDesc")}</p>

          <div className="rounded-md border p-4">
            {/* 状态徽标 */}
            <div className="mb-3 flex items-center gap-2 text-xs">
              <span className="text-muted-foreground">{t("mcp.status")}:</span>
              {loadingStatus ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : running ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-green-500/15 px-2 py-0.5 font-medium text-green-600">
                  {t("mcp.running")}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 font-medium text-muted-foreground">
                  {t("mcp.stopped")}
                </span>
              )}
              {status?.pid != null && (
                <span className="text-muted-foreground">PID {status.pid}</span>
              )}
            </div>

            {/* 配置表单 */}
            <div className="space-y-3">
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">{t("mcp.configCommand")}</span>
                <input
                  value={serverCommand}
                  onChange={(e) => setServerCommand(e.target.value)}
                  placeholder="my-mcp-server"
                  className="h-9 rounded-md border bg-background px-2 font-mono text-sm"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-muted-foreground">{t("mcp.configArgs")}</span>
                <input
                  value={serverArgs}
                  onChange={(e) => setServerArgs(e.target.value)}
                  placeholder="--port, 8080"
                  className="h-9 rounded-md border bg-background px-2 font-mono text-sm"
                />
              </label>
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={serverEnabled}
                  onChange={(e) => setServerEnabled(e.target.checked)}
                  className="h-4 w-4"
                />
                <span className="text-muted-foreground">{t("mcp.configEnabled")}</span>
              </label>
            </div>

            {/* 操作按钮 */}
            <div className="mt-4 flex gap-2">
              <button
                onClick={handleStart}
                disabled={starting || running}
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {starting ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Play className="h-4 w-4" aria-hidden="true" />
                )}
                {starting ? t("mcp.starting") : t("mcp.start")}
              </button>
              <button
                onClick={() => stopServer()}
                disabled={stopping || !running}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-sm font-medium hover:bg-accent hover:text-accent-foreground disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {stopping ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Square className="h-4 w-4" aria-hidden="true" />
                )}
                {stopping ? t("mcp.stopping") : t("mcp.stop")}
              </button>
            </div>

            {/* 最近错误 */}
            {status?.lastError && (
              <p className="mt-3 flex items-start gap-1.5 text-xs text-destructive">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{status.lastError}</span>
              </p>
            )}
          </div>
        </section>

        {/* ===== MCP 安全护栏 ===== */}
        <section>
          <h2 className="mb-1 flex items-center gap-1.5 text-sm font-medium">
            <Shield className="h-4 w-4" aria-hidden="true" />
            {t("mcp.security")}
          </h2>
          <p className="mb-3 text-xs text-muted-foreground">{t("mcp.securityDesc")}</p>

          <div className="rounded-md border p-4">
            {loadingSecurity && !draftSecurity ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                {t("common.loading")}
              </div>
            ) : draftSecurity ? (
              <div className="space-y-3">
                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-muted-foreground">{t("mcp.securityLevel")}</span>
                  <select
                    aria-label={t("mcp.securityLevel")}
                    value={draftSecurity.securityLevel}
                    onChange={(e) =>
                      setDraftSecurity({
                        ...draftSecurity,
                        securityLevel: e.target.value as McpSecurityLevel,
                      })
                    }
                    className="h-9 rounded-md border bg-background px-2 text-sm"
                  >
                    <option value="strict">{t("mcp.securityLevelStrict")}</option>
                    <option value="balanced">{t("mcp.securityLevelBalanced")}</option>
                    <option value="relaxed">{t("mcp.securityLevelRelaxed")}</option>
                  </select>
                </label>

                <div className="space-y-1.5">
                  <label className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={draftSecurity.forbidRmCommands}
                      onChange={(e) => {
                        if (!e.target.checked) {
                          setConfirmDisableRm(true);
                        } else {
                          setConfirmDisableRm(false);
                          setDraftSecurity({ ...draftSecurity, forbidRmCommands: true });
                        }
                      }}
                      className="h-4 w-4"
                    />
                    <span className="text-muted-foreground">{t("mcp.forbidRmCommands")}</span>
                  </label>
                  {confirmDisableRm && (
                    <div className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                      <span className="min-w-0 flex-1">{t("mcp.forbidRmWarning")}</span>
                      <button
                        onClick={() => {
                          setDraftSecurity({ ...draftSecurity, forbidRmCommands: false });
                          setConfirmDisableRm(false);
                        }}
                        className="rounded border border-destructive/40 px-2 py-1 font-medium hover:bg-destructive/15"
                      >
                        {t("mcp.confirmDisable")}
                      </button>
                      <button
                        onClick={() => setConfirmDisableRm(false)}
                        className="rounded px-2 py-1 hover:underline"
                      >
                        {t("common.cancel")}
                      </button>
                    </div>
                  )}
                </div>

                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-muted-foreground">{t("mcp.remoteBaseDir")}</span>
                  <input
                    value={draftSecurity.remoteBaseDir}
                    onChange={(e) =>
                      setDraftSecurity({ ...draftSecurity, remoteBaseDir: e.target.value })
                    }
                    className="h-9 rounded-md border bg-background px-2 font-mono text-sm"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-muted-foreground">{t("mcp.extraAllowedCommands")}</span>
                  <input
                    value={draftSecurity.extraAllowedCommands.join(", ")}
                    onChange={(e) =>
                      setDraftSecurity({
                        ...draftSecurity,
                        extraAllowedCommands: e.target.value
                          .split(",")
                          .map((v) => v.trim())
                          .filter(Boolean),
                      })
                    }
                    className="h-9 rounded-md border bg-background px-2 font-mono text-sm"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs">
                  <span className="text-muted-foreground">{t("mcp.allowedServerBinaries")}</span>
                  <input
                    value={draftSecurity.allowedServerBinaries.join(", ")}
                    onChange={(e) =>
                      setDraftSecurity({
                        ...draftSecurity,
                        allowedServerBinaries: e.target.value
                          .split(",")
                          .map((v) => v.trim())
                          .filter(Boolean),
                      })
                    }
                    className="h-9 rounded-md border bg-background px-2 font-mono text-sm"
                  />
                </label>

                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={draftSecurity.auditMcpCalls}
                    onChange={(e) =>
                      setDraftSecurity({ ...draftSecurity, auditMcpCalls: e.target.checked })
                    }
                    className="h-4 w-4"
                  />
                  <span className="text-muted-foreground">{t("mcp.auditMcpCalls")}</span>
                </label>

                <button
                  onClick={handleSaveSecurity}
                  disabled={savingSecurity}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {savingSecurity ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Shield className="h-4 w-4" aria-hidden="true" />
                  )}
                  {t("mcp.saveSecurity")}
                </button>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">{t("common.empty")}</p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
