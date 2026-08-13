import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import Editor from "@monaco-editor/react";
import { save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import {
  ArrowLeft,
  Bookmark,
  BookmarkPlus,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Database as DatabaseIcon,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  History as HistoryIcon,
  Key,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Table,
  Trash2,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import {
  dbApi,
  sshApi,
  type ColumnInfo,
  type DbConnectionConfig,
  type DbType,
  type QueryResult,
  type SqlHistoryEntry,
  type SshSession,
  type TableInfo,
} from "@/lib/tauri";
import { cn, formatDuration } from "@/lib/utils";
import { useSavedQueryStore } from "@/stores/savedQueryStore";
import { Skeleton } from "@/components/Skeleton/Skeleton";
import { ErView } from "@/components/Database/ErView";

/**
 * 数据库管理页面
 *
 * 三栏布局：
 * - 左：连接列表（多连接并存）
 * - 中：库/表树（按需展开）
 * - 右：SQL 编辑器 + 结果表
 */
export function DatabasePage() {
  const { t } = useTranslation();
  const { connId: activeConnId } = useParams<{ connId?: string }>();

  // 活跃连接池（conn_id -> 配置摘要）
  const [connections, setConnections] = useState<
    Record<string, { config: DbConnectionConfig; activeDb?: string }>
  >({});
  const [activeId, setActiveId] = useState<string | null>(activeConnId ?? null);
  const [showConnDialog, setShowConnDialog] = useState(false);

  // 树状态
  const [databases, setDatabases] = useState<string[]>([]);
  const [tables, setTables] = useState<Record<string, TableInfo[]>>({});
  const [columns, setColumns] = useState<Record<string, ColumnInfo[]>>({});
  const [expandedDbs, setExpandedDbs] = useState<Set<string>>(new Set());
  const [expandedTables, setExpandedTables] = useState<Set<string>>(new Set());
  const [treeLoading, setTreeLoading] = useState(false);

  // 右侧视图：数据（SQL 编辑器 + 结果）/ ER 图
  const [rightView, setRightView] = useState<"data" | "er">("data");
  // ER 图当前选中的数据库（点击左侧树中的库节点即选中）
  const [activeDb, setActiveDb] = useState<string | null>(null);

  // SQL 编辑器
  const [sql, setSql] = useState(
    `-- ${t("database.runShortcut")}\nSELECT 1;`,
  );
  const [running, setRunning] = useState(false);
  const [activeQueryId, setActiveQueryId] = useState<string | null>(null);
  const [cancellingQuery, setCancellingQuery] = useState(false);
  const [result, setResult] = useState<QueryResult | null>(null);
  const [resultError, setResultError] = useState<string | null>(null);
  const cancelRequestedRef = useRef(false);

  // SQL 历史
  const [history, setHistory] = useState<SqlHistoryEntry[]>([]);
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showSaved, setShowSaved] = useState(false);

  // 收藏夹
  const savedQueries = useSavedQueryStore((s) => s.queries);
  const addSaved = useSavedQueryStore((s) => s.add);
  const removeSaved = useSavedQueryStore((s) => s.remove);
  const markSavedUsed = useSavedQueryStore((s) => s.markUsed);

  // 加载历史（每次执行后 / 连接切换时）
  const reloadHistory = useCallback(async (cid?: string) => {
    setIsHistoryLoading(true);
    try {
      const list = await dbApi.historyList(cid);
      setHistory(list);
    } catch {
      // 忽略
    } finally {
      setIsHistoryLoading(false);
    }
  }, []);

  /** 保存当前 SQL 为收藏 */
  const handleSaveQuery = () => {
    const trimmed = sql.trim();
    if (!trimmed) {
      toast.error(t("database.sqlEmpty"));
      return;
    }
    const firstLine = trimmed.split("\n")[0].slice(0, 40);
    const defaultName = firstLine.length === 40 ? firstLine + "…" : firstLine;
    const name = prompt(t("database.favoriteName"), defaultName);
    if (name === null) return;
    addSaved({
      name: name.trim() || defaultName,
      sql: trimmed,
      connId: activeId ?? undefined,
    });
    toast.success(t("database.favorited"));
  };

  /** 使用收藏 */
  const loadSavedQuery = (id: string) => {
    const q = savedQueries.find((x) => x.id === id);
    if (!q) return;
    setSql(q.sql);
    markSavedUsed(id);
  };

  /** 转义 CSV 字段 */
  const csvEscape = (v: unknown): string => {
    if (v === null || v === undefined) return "";
    const s = typeof v === "string" ? v : JSON.stringify(v);
    if (/[",\n\r]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  /** 导出查询结果 */
  const handleExport = async (format: "csv" | "json") => {
    if (!result || !result.isQuery || result.rows.length === 0) {
      toast.error(t("database.noResultsToExport"));
      return;
    }
    let content: string;
    if (format === "csv") {
      const header = result.columns.map(csvEscape).join(",");
      const body = result.rows
        .map((row) => row.map(csvEscape).join(","))
        .join("\n");
      content = `${header}\n${body}`;
    } else {
      const arr = result.rows.map((row) => {
        const obj: Record<string, unknown> = {};
        result.columns.forEach((col, i) => {
          obj[col] = row[i];
        });
        return obj;
      });
      content = JSON.stringify(arr, null, 2);
    }
    try {
      const filePath = await save({
        title: t("database.exportTitle", { format: format.toUpperCase() }),
        defaultPath: `query-${Date.now()}.${format}`,
        filters: [
          format === "csv"
            ? { name: "CSV", extensions: ["csv"] }
            : { name: "JSON", extensions: ["json"] },
        ],
      });
      if (!filePath) return;
      await writeTextFile(filePath, content);
      toast.success(t("database.exportSuccess", { path: filePath }));
    } catch (e) {
      toast.error(t("database.exportFailed", { error: e }));
    }
  };

  /** 当前连接相关的收藏（带连接优先 + 通用补底） */
  const visibleSaved = useMemo(() => {
    if (!activeId) return savedQueries;
    const owned = savedQueries.filter((q) => q.connId === activeId);
    const generic = savedQueries.filter((q) => !q.connId);
    return [...owned, ...generic];
  }, [savedQueries, activeId]);

  const activeConn = activeId ? connections[activeId] : null;
  // ER 视图仅 SQL 库可用；NoSQL 禁用 ER 标签
  const erSupported = activeConn ? isErSupported(activeConn.config.dbType) : false;

  /** 判断错误是否意味着连接已断开 */
  const isConnectionLost = useCallback((e: unknown): boolean => {
    const msg = String(e).toLowerCase();
    return (
      msg.includes("connection not found") ||
      msg.includes("broken pipe") ||
      msg.includes("connection refused") ||
      msg.includes("mysql connect failed") ||
      msg.includes("server has gone away") ||
      msg.includes("lost connection") ||
      msg.includes("tunnel") // SSH 隧道断开
    );
  }, []);

  /** 处理连接失效：从连接池移除 + 提示 */
  const handleConnectionLost = useCallback((cid: string, operation: string) => {
    setConnections((current) => {
      const { [cid]: _removed, ...rest } = current;
      setActiveId((currentActiveId) =>
        currentActiveId === cid
          ? (Object.keys(rest)[0] ?? null)
          : currentActiveId,
      );
      return rest;
    });
    setDatabases([]);
    setTables({});
    setColumns({});
    toast.error(t("database.connectionLost", { operation }));
  }, [t]);

  /** 刷新数据库列表 */
  const refreshDatabases = useCallback(
    async (cid: string) => {
      if (!cid) return;
      setTreeLoading(true);
      try {
        const dbs = await dbApi.listDatabases(cid);
        setDatabases(dbs);
        setTables({});
        setColumns({});
      } catch (e) {
        if (isConnectionLost(e)) {
          handleConnectionLost(cid, t("database.operationListDatabases"));
        }
        // 其他错误已由底层 API 自动 toast
      } finally {
        setTreeLoading(false);
      }
    },
    [handleConnectionLost, isConnectionLost, t],
  );

  useEffect(() => {
    if (showHistory) reloadHistory(activeId ?? undefined);
  }, [showHistory, activeId, reloadHistory]);

  // 切换激活连接时刷新元数据
  useEffect(() => {
    if (activeId) {
      refreshDatabases(activeId);
    } else {
      setDatabases([]);
      setTables({});
      setColumns({});
    }
  }, [activeId, refreshDatabases]);

  // 首次进入：尝试恢复已存在的连接
  useEffect(() => {
    (async () => {
      try {
        const ids = await dbApi.listConnections();
        // 这里只更新活跃 id，配置数据需要外部传入（持久化后续实现）
        if (ids.length > 0) {
          setActiveId((current) => current ?? ids[0]);
        }
      } catch {
        // 忽略
      }
    })();
  }, []);

  /** 展开/收起数据库（懒加载表） */
  const toggleDb = async (db: string) => {
    const next = new Set(expandedDbs);
    if (next.has(db)) {
      next.delete(db);
      setExpandedDbs(next);
    } else {
      next.add(db);
      setExpandedDbs(next);
      setActiveDb(db);
      if (!tables[db] && activeId) {
        try {
          const list = await dbApi.listTables(activeId, db);
          setTables((m) => ({ ...m, [db]: list }));
        } catch (e) {
          if (isConnectionLost(e)) {
            handleConnectionLost(activeId, t("database.operationListTables"));
          }
          // 其他错误已由底层 API 自动 toast
        }
      }
    }
  };

  /** 展开/收起表（懒加载列） */
  const toggleTable = async (db: string, table: string) => {
    const key = `${db}.${table}`;
    const next = new Set(expandedTables);
    if (next.has(key)) {
      next.delete(key);
      setExpandedTables(next);
    } else {
      next.add(key);
      setExpandedTables(next);
      if (!columns[key] && activeId) {
        try {
          const list = await dbApi.describeTable(activeId, db, table);
          setColumns((m) => ({ ...m, [key]: list }));
        } catch (e) {
          if (isConnectionLost(e)) {
            handleConnectionLost(activeId, t("database.operationDescribeTable"));
          }
          // 其他错误已由底层 API 自动 toast
        }
      }
    }
  };

  /** 断开连接 */
  const handleDisconnect = async (cid: string) => {
    try {
      await dbApi.disconnect(cid);
      const { [cid]: _, ...rest } = connections;
      setConnections(rest);
      if (activeId === cid) {
        setActiveId(Object.keys(rest)[0] ?? null);
      }
      toast.success(t("database.disconnected"));
    } catch {
      // 错误已由底层 API 自动 toast
    }
  };

  /** 点击表：填充 SELECT * LIMIT 100 */
  const handleTableClick = (db: string, table: string) => {
    setSql(`SELECT * FROM \`${db}\`.\`${table}\` LIMIT 100;`);
    toggleTable(db, table);
  };

  /** 执行 SQL（可接受覆盖 SQL，用于历史面板双击直接执行） */
  const handleRun = async (overrideSql?: string) => {
    const targetSql = (overrideSql ?? sql).trim();
    if (!activeId || !targetSql || running) return;
    const queryId = crypto.randomUUID();
    cancelRequestedRef.current = false;
    setActiveQueryId(queryId);
    setCancellingQuery(false);
    setRunning(true);
    setResultError(null);
    try {
      const r = await dbApi.execute(activeId, targetSql, queryId);
      setResult(r);
      if (!r.isQuery) {
        toast.success(
          t("database.affectedRowsWithDuration", {
            count: r.affectedRows,
            duration: formatDuration(r.executionTimeMs),
          }),
        );
      }
      // 刷新历史
      reloadHistory(activeId);
    } catch (e) {
      const message = String(e);
      const wasCancelled =
        cancelRequestedRef.current ||
        message.toLowerCase().includes("query execution was interrupted") ||
        message.toLowerCase().includes("query was interrupted");
      setResultError(wasCancelled ? t("database.queryCancelled") : message);
      if (wasCancelled) {
        toast.success(t("database.queryCancelled"));
      } else if (isConnectionLost(e)) {
        handleConnectionLost(activeId, t("database.operationExecuteSql"));
      }
      // 其他错误已由底层 API 自动 toast
      reloadHistory(activeId);
    } finally {
      setRunning(false);
      setActiveQueryId(null);
      setCancellingQuery(false);
      cancelRequestedRef.current = false;
    }
  };

  const handleCancelQuery = async () => {
    if (!activeQueryId || cancellingQuery) return;
    cancelRequestedRef.current = true;
    setCancellingQuery(true);
    try {
      await dbApi.cancelQuery(activeQueryId);
      toast.success(t("database.cancelRequested"));
    } catch {
      // 错误已由底层 API 自动 toast
      cancelRequestedRef.current = false;
      setCancellingQuery(false);
    }
  };

  /** 绑定快捷键：Ctrl/Cmd+Enter 执行 */
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        handleRun();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="flex h-10 shrink-0 items-center gap-2 border-b bg-card/50 px-3">
        <Link
          to="/"
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent"
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <h1 className="text-sm font-medium">{t("database.title")}</h1>
        {activeConn && (
          <span className="ml-2 text-xs text-muted-foreground">
            · {activeConn.config.username}@{activeConn.config.host}:
            {activeConn.config.port}/{activeConn.config.database ?? "—"}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">
          <button
            onClick={() => activeId && refreshDatabases(activeId)}
            disabled={!activeId}
            className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent disabled:opacity-40"
            title={t("common.refresh")}
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => setShowSaved((s) => !s)}
            className={cn(
              "flex h-7 items-center gap-1 rounded px-2 text-xs",
              showSaved
                ? "bg-accent text-foreground"
                : "text-muted-foreground hover:bg-accent",
            )}
            title={t("database.favorites")}
          >
            <Bookmark className="h-3.5 w-3.5" /> {t("database.favorite")}
            {savedQueries.length > 0 && (
              <span className="rounded bg-muted px-1 text-[10px]">
                {savedQueries.length}
              </span>
            )}
          </button>
          <button
            onClick={() => setShowHistory((s) => !s)}
            className={cn(
              "flex h-7 items-center gap-1 rounded px-2 text-xs",
              showHistory
                ? "bg-accent text-foreground"
                : "text-muted-foreground hover:bg-accent",
            )}
            title={t("database.history")}
          >
            <HistoryIcon className="h-3.5 w-3.5" /> {t("database.history")}
          </button>
          <button
            onClick={() => setShowConnDialog(true)}
            className="flex h-7 items-center gap-1 rounded border bg-background px-2 text-xs hover:bg-accent"
          >
            <Plus className="h-3 w-3" /> {t("common.newConnection")}
          </button>
        </div>
      </div>

      <div className="flex flex-1 overflow-hidden">
        {/* Left: Connections */}
        <div className="w-52 shrink-0 overflow-y-auto border-r bg-card/30 p-2">
          <div className="mb-2 flex items-center justify-between px-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            <span>{t("database.connections", { count: Object.keys(connections).length })}</span>
            <button
              onClick={() => setShowConnDialog(true)}
              className="rounded p-0.5 hover:bg-accent"
              title={t("common.newConnection")}
            >
              <Plus className="h-3 w-3" />
            </button>
          </div>
          {Object.keys(connections).length === 0 ? (
            <div className="px-2 py-6 text-center text-xs text-muted-foreground">
              {t("database.noConnections")}
            </div>
          ) : (
            Object.entries(connections).map(([id, c]) => (
              <div
                key={id}
                className={cn(
                  "group flex items-center gap-2 rounded px-2 py-1.5 text-sm transition-colors",
                  activeId === id ? "bg-accent" : "hover:bg-accent/50",
                )}
              >
                <button
                  onClick={() => setActiveId(id)}
                  className="flex flex-1 items-center gap-2 truncate text-left"
                >
                  <DatabaseIcon
                    className={cn(
                      "h-3.5 w-3.5 shrink-0",
                      c.config.dbType === "mysql" && "text-orange-500",
                      (c.config.dbType === "postgresql" || c.config.dbType === "oscar") && "text-blue-600",
                      c.config.dbType === "redis" && "text-red-500",
                      c.config.dbType === "mongodb" && "text-emerald-600",
                      c.config.dbType === "influxdb" && "text-indigo-500",
                      c.config.dbType === "oracle" && "text-fuchsia-600",
                      c.config.dbType === "sqlite" && "text-slate-500",
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium">
                      {c.config.name}
                    </div>
                    <div className="truncate text-[10px] text-muted-foreground">
                      {c.config.host}:{c.config.port}
                    </div>
                  </div>
                </button>
                <button
                  onClick={() => handleDisconnect(id)}
                  className="hidden rounded p-0.5 text-muted-foreground hover:bg-destructive/20 hover:text-destructive group-hover:inline-flex"
                  title={t("database.disconnect")}
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))
          )}
        </div>

        {/* Middle: Object tree */}
        <div className="w-60 shrink-0 overflow-y-auto border-r bg-card/30 p-2">
          <div className="mb-1 flex items-center gap-1 px-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            <span>{t("database.objects")}</span>
            {treeLoading && <Loader2 className="h-3 w-3 animate-spin" />}
          </div>
          {!activeId ? (
            <div className="px-2 py-6 text-center text-xs text-muted-foreground">
              {t("database.createFirst")}
            </div>
          ) : databases.length === 0 ? (
            <div className="px-2 py-6 text-center text-xs text-muted-foreground">
              {t("database.noData")}
            </div>
          ) : (
            databases
              .filter(
                (d) =>
                  ![
                    "information_schema",
                    "performance_schema",
                    "mysql",
                    "sys",
                  ].includes(d),
              )
              .map((db) => {
                const open = expandedDbs.has(db);
                return (
                  <div key={db}>
                    <button
                      onClick={() => toggleDb(db)}
                      className="flex w-full items-center gap-1 rounded px-1 py-1 text-xs hover:bg-accent"
                    >
                      {open ? (
                        <ChevronDown className="h-3 w-3" />
                      ) : (
                        <ChevronRight className="h-3 w-3" />
                      )}
                      <FolderOpen className="h-3.5 w-3.5 text-blue-500" />
                      <span className="truncate">{db}</span>
                      {tables[db] && (
                        <span className="ml-auto text-[10px] text-muted-foreground">
                          {tables[db].length}
                        </span>
                      )}
                    </button>
                    {open && tables[db] && (
                      <div className="ml-4">
                        {tables[db].map((t) => {
                          const key = `${db}.${t.name}`;
                          const tOpen = expandedTables.has(key);
                          return (
                            <div key={t.name}>
                              <button
                                onClick={() => handleTableClick(db, t.name)}
                                className="flex w-full items-center gap-1 rounded px-1 py-0.5 text-xs hover:bg-accent"
                              >
                                {tOpen ? (
                                  <ChevronDown className="h-3 w-3" />
                                ) : (
                                  <ChevronRight className="h-3 w-3" />
                                )}
                                <Table
                                  className={cn(
                                    "h-3 w-3",
                                    t.tableType === "VIEW"
                                      ? "text-purple-500"
                                      : "text-orange-500",
                                  )}
                                />
                                <span className="truncate">{t.name}</span>
                                {t.rows != null && (
                                  <span className="ml-auto text-[10px] text-muted-foreground">
                                    {t.rows}
                                  </span>
                                )}
                              </button>
                              {tOpen && columns[key] && (
                                <div className="ml-6 space-y-0.5 py-1">
                                  {columns[key].map((col) => (
                                    <div
                                      key={col.name}
                                      className="flex items-center gap-1 truncate text-[11px] text-muted-foreground"
                                    >
                                      {col.isPrimaryKey ? (
                                        <Key className="h-2.5 w-2.5 text-yellow-500" />
                                      ) : (
                                        <span className="w-2.5" />
                                      )}
                                      <span className="truncate">
                                        {col.name}
                                      </span>
                                      <span className="ml-auto text-[10px] opacity-60">
                                        {col.dataType}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
          )}
        </div>

        {/* Right: Editor + Result / ER */}
        <div className="flex flex-1 flex-col overflow-hidden">
          {/* 视图切换：数据 / ER */}
          <div className="flex h-8 shrink-0 items-center gap-2 border-b bg-card/30 px-3">
            <div className="flex rounded-md border p-0.5">
              <button
                onClick={() => setRightView("data")}
                className={cn(
                  "rounded px-2.5 py-0.5 text-xs",
                  rightView === "data"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-accent",
                )}
              >
                {t("database.dataView")}
              </button>
              <button
                onClick={() => {
                  if (!activeDb && databases.length > 0) setActiveDb(databases[0]);
                  setRightView("er");
                }}
                disabled={!erSupported}
                title={
                  !erSupported && activeConn
                    ? t("database.erNotSupportedForType", {
                        type: editorDbTypeLabel(activeConn.config.dbType),
                      })
                    : undefined
                }
                className={cn(
                  "rounded px-2.5 py-0.5 text-xs",
                  rightView === "er"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-accent",
                  !erSupported && "cursor-not-allowed opacity-40",
                )}
              >
                {t("database.erView")}
              </button>
            </div>
          </div>
          {rightView === "er" ? (
            <ErView connId={activeId} database={activeDb} />
          ) : (
            <>
              {/* Editor */}
              <div className="flex h-1/2 min-h-[180px] flex-col border-b">
            <div className="flex h-8 shrink-0 items-center gap-2 border-b bg-card/30 px-3">
              <span className="text-xs font-medium">{t("database.sqlEditor")}</span>
              {activeConn && (
                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                  {editorDbTypeLabel(activeConn.config.dbType)}
                </span>
              )}
              <span className="text-[10px] text-muted-foreground">
                {t("database.runShortcut")}
              </span>
              <button
                onClick={handleSaveQuery}
                disabled={!sql.trim()}
                className="ml-auto flex h-6 items-center gap-1 rounded border bg-background px-2 text-xs hover:bg-accent disabled:opacity-40"
                title={t("database.saveFavorite")}
              >
                <BookmarkPlus className="h-3 w-3" />
                {t("database.favorite")}
              </button>
              <button
                onClick={() => handleRun()}
                disabled={!activeId || running}
                className="flex h-6 items-center gap-1 rounded bg-primary px-2 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-40"
              >
                {running ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Play className="h-3 w-3" />
                )}
                {t("database.run")}
              </button>
              {running && (
                <button
                  onClick={() => void handleCancelQuery()}
                  disabled={
                    !activeQueryId ||
                    cancellingQuery ||
                    (activeConn ? !isCancelSupported(activeConn.config.dbType) : false)
                  }
                  className="flex h-6 items-center gap-1 rounded border border-destructive/40 bg-background px-2 text-xs text-destructive hover:bg-destructive/10 disabled:opacity-40"
                  title={
                    activeConn && !isCancelSupported(activeConn.config.dbType)
                      ? t("database.cancelUnsupported", {
                          type: editorDbTypeLabel(activeConn.config.dbType),
                        })
                      : t("database.cancelQuery")
                  }
                >
                  {cancellingQuery ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <XCircle className="h-3 w-3" />
                  )}
                  {cancellingQuery ? t("database.cancelling") : t("common.cancel")}
                </button>
              )}
            </div>
            <div className="flex-1 overflow-hidden">
              <Editor
                height="100%"
                defaultLanguage="sql"
                theme="vs-dark"
                value={sql}
                onChange={(v) => setSql(v ?? "")}
                options={{
                  minimap: { enabled: false },
                  fontSize: 13,
                  fontFamily:
                    "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
                  scrollBeyondLastLine: false,
                  wordWrap: "on",
                  automaticLayout: true,
                  renderLineHighlight: "gutter",
                }}
              />
            </div>
          </div>

          {/* Result */}
          <div className="flex flex-1 flex-col overflow-hidden">
            <div className="flex h-8 shrink-0 items-center gap-3 border-b bg-card/30 px-3 text-xs">
              <span className="font-medium">{t("database.result")}</span>
              {running && (
                <span className="flex items-center gap-1 text-muted-foreground">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  {cancellingQuery ? t("database.cancelling") : t("database.running")}
                </span>
              )}
              {result && (
                <>
                  <span className="text-muted-foreground">
                    {result.isQuery
                      ? t("database.rows", { count: result.rows.length })
                      : t("database.affectedRows", { count: result.affectedRows })}
                  </span>
                  <span className="text-muted-foreground">
                    ⏱ {formatDuration(result.executionTimeMs)}
                  </span>
                  {result.isQuery && (
                    <span className="text-muted-foreground">
                      {t("database.columns", { count: result.columns.length })}
                    </span>
                  )}
                </>
              )}
              {resultError && <span className="text-destructive">{t("database.errorLabel")}</span>}
              {result && result.isQuery && result.rows.length > 0 && (
                <div className="ml-auto flex items-center gap-1">
                  <button
                    onClick={() => handleExport("csv")}
                    className="flex h-6 items-center gap-1 rounded border bg-background px-2 text-[11px] hover:bg-accent"
                    title={t("database.exportCsv")}
                  >
                    <Download className="h-3 w-3" /> CSV
                  </button>
                  <button
                    onClick={() => handleExport("json")}
                    className="flex h-6 items-center gap-1 rounded border bg-background px-2 text-[11px] hover:bg-accent"
                    title={t("database.exportJson")}
                  >
                    <Download className="h-3 w-3" /> JSON
                  </button>
                </div>
              )}
            </div>

            <div className="flex-1 overflow-auto">
              {resultError ? (
                <pre className="whitespace-pre-wrap p-3 font-mono text-xs text-destructive">
                  {resultError}
                </pre>
              ) : !result ? (
                <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                  {t("database.noResults")}
                </div>
              ) : result.isQuery ? (
                <ResultTable result={result} />
              ) : (
                <div className="p-3 text-xs">
                  {t("database.operationSuccess")}
                  {result.lastInsertId != null && (
                    <span className="ml-2 text-muted-foreground">
                      {t("database.lastInsertId", { id: result.lastInsertId })}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
          </>
          )}

        </div>

        {/* History Panel (right side, conditional) — 仅数据视图 */}
        {rightView === "data" && showHistory && (
          <HistoryPanel
            entries={history}
            loading={isHistoryLoading}
            onPick={(e) => setSql(e.sql)}
            onRun={(e) => {
              setSql(e.sql);
              handleRun(e.sql);
            }}
            onClear={async () => {
              await dbApi.historyClear();
              reloadHistory(activeId ?? undefined);
            }}
          />
        )}

        {/* Saved Queries Panel (right side, conditional) — 仅数据视图 */}
        {rightView === "data" && showSaved && (
          <SavedPanel
            queries={visibleSaved}
            onPick={(q) => loadSavedQuery(q.id)}
            onDelete={(q) => {
              if (confirm(t("database.deleteFavorite", { name: q.name }))) removeSaved(q.id);
            }}
            onClose={() => setShowSaved(false)}
          />
        )}
      </div>

      {/* Connection Dialog */}
      {showConnDialog && (
        <ConnectionDialog
          onClose={() => setShowConnDialog(false)}
          onConnected={(id, config) => {
            setConnections((m) => ({ ...m, [id]: { config } }));
            setActiveId(id);
            setShowConnDialog(false);
            toast.success(t("database.connected"));
          }}
        />
      )}
    </div>
  );
}

// ============= Connection Dialog =============

function ConnectionDialog({
  onClose,
  onConnected,
}: {
  onClose: () => void;
  onConnected: (id: string, config: DbConnectionConfig) => void;
}) {
  const { t } = useTranslation();
  const [form, setForm] = useState<DbConnectionConfig>({
    name: "",
    dbType: "mysql",
    host: "127.0.0.1",
    port: 3306,
    username: "root",
    password: "",
    database: "",
  });
  const [useTunnel, setUseTunnel] = useState(false);
  const [sshSessions, setSshSessions] = useState<SshSession[]>([]);
  const [tunnelCfg, setTunnelCfg] = useState({
    sshSessionId: "",
    remoteHost: "127.0.0.1",
    remotePort: 3306,
  });
  const [connecting, setConnecting] = useState(false);
  const [testing, setTesting] = useState(false);
  const [showPwd, setShowPwd] = useState(false);
  const [testStatus, setTestStatus] = useState<
    | { kind: "idle" }
    | { kind: "success"; ms: number }
    | { kind: "error"; msg: string }
  >({ kind: "idle" });

  useEffect(() => {
    sshApi
      .listSessions()
      .then(setSshSessions)
      .catch(() => {});
  }, []);

  // P2-1：切换 dbType 时联动 port/username/database 以及 tunnel 默认 remotePort
  useEffect(() => {
    const defaults: Record<
      DbType,
      { port: number; username: string; database: string; label: string; needUsername: boolean }
    > = {
      mysql: { port: 3306, username: "root", database: "", label: "MySQL", needUsername: true },
      postgresql: { port: 5432, username: "postgres", database: "", label: "PostgreSQL", needUsername: true },
      oscar: { port: 5432, username: "oscar", database: "oscar", label: "Oscar", needUsername: true },
      sqlite: { port: 0, username: "", database: "", label: "SQLite", needUsername: false },
      redis: { port: 6379, username: "", database: "0", label: "Redis", needUsername: false },
      mongodb: { port: 27017, username: "", database: "admin", label: "MongoDB", needUsername: true },
      influxdb: { port: 8086, username: "admin", database: "", label: "InfluxDB", needUsername: true },
      oracle: { port: 1521, username: "system", database: "orcl", label: "Oracle", needUsername: true },
    };
    const d = defaults[form.dbType];
    setTunnelCfg((prev) => ({ ...prev, remotePort: d.port }));
    // 仅在首次（值为默认 MySQL 或默认 Redis 等）时覆盖，避免破坏用户已编辑
    setForm((prev) => ({
      ...prev,
      port: d.port === 0 ? prev.port : d.port,
      // 只有当 username 等于旧类型的默认值时才覆盖，避免用户自定义值被误改
      username:
        prev.username === "" ||
        prev.username === "root" ||
        prev.username === "postgres" ||
        prev.username === "oscar" ||
        prev.username === "admin" ||
        prev.username === "system"
          ? d.username
          : prev.username,
      database: d.database,
    }));
  }, [form.dbType]);

  /** 构造当前表单的完整 config */
  const buildConfig = (): DbConnectionConfig => ({
    ...form,
    name: form.name.trim() || `${form.username}@${form.host}:${form.port}`,
    sshTunnel:
      useTunnel && tunnelCfg.sshSessionId ? { ...tunnelCfg } : undefined,
  });

  /** 测试连接（不写入管理器） */
  const handleTest = async () => {
    const isSqlite = form.dbType === "sqlite";
    if (!isSqlite && (!form.host || !form.username)) {
      toast.error(t("database.fillHostAndUser"));
      return;
    }
    if (isSqlite && !form.database) {
      toast.error(t("database.fillDatabase"));
      return;
    }
    setTesting(true);
    setTestStatus({ kind: "idle" });
    try {
      const ms = await dbApi.testConnection(buildConfig());
      setTestStatus({ kind: "success", ms });
      toast.success(t("database.testSuccess", { ms }));
    } catch (e) {
      const msg = String(e);
      setTestStatus({ kind: "error", msg });
      // 错误已由底层 API 自动 toast
    } finally {
      setTesting(false);
    }
  };

  const handleConnect = async () => {
    const isSqlite = form.dbType === "sqlite";
    if (!isSqlite && (!form.host || !form.username)) {
      toast.error(t("database.fillHostAndUser"));
      return;
    }
    if (isSqlite && !form.database) {
      toast.error(t("database.fillDatabase"));
      return;
    }
    setConnecting(true);
    try {
      const id = await dbApi.connect(buildConfig());
      onConnected(id, buildConfig());
    } catch {
      // 错误已由底层 API 自动 toast
    } finally {
      setConnecting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[520px] rounded-lg border bg-card p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold">{t("database.newConnection")}</h2>
            <p className="text-xs text-muted-foreground">
              {t("database.subtitle")}
            </p>
          </div>
          <button onClick={onClose} className="rounded p-1 hover:bg-accent">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid gap-3">
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2 space-y-1.5">
              <label className="text-xs font-medium">{t("database.connectionName")}</label>
              <input
                placeholder={t("database.connectionNamePlaceholder")}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium">{t("database.type")}</label>
              <select
                value={form.dbType}
                onChange={(e) =>
                  setForm({ ...form, dbType: e.target.value as DbType })
                }
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
              >
                <option value="mysql">MySQL</option>
                <option value="postgresql">PostgreSQL</option>
                <option value="oscar">Oscar (神通)</option>
                <option value="redis">Redis</option>
                <option value="mongodb">MongoDB</option>
                <option value="influxdb">InfluxDB</option>
                <option value="oracle">Oracle</option>
                <option value="sqlite">SQLite</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2 space-y-1.5">
              <label className="text-xs font-medium">{t("database.host")}</label>
              <input
                placeholder={useTunnel ? "127.0.0.1" : "192.168.1.10"}
                value={form.host}
                onChange={(e) => setForm({ ...form, host: e.target.value })}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium">{t("database.port")}</label>
              <input
                type="number"
                value={form.port}
                onChange={(e) =>
                  setForm({ ...form, port: parseInt(e.target.value) || 3306 })
                }
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <label className="text-xs font-medium">{t("database.username")}</label>
              <input
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium">{t("database.databaseOptional")}</label>
              <input
                placeholder={t("database.databasePlaceholder")}
                value={form.database ?? ""}
                onChange={(e) => setForm({ ...form, database: e.target.value })}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium">{t("database.password")}</label>
            <div className="relative">
              <input
                type={showPwd ? "text" : "password"}
                value={form.password ?? ""}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                className="flex h-9 w-full rounded-md border border-input bg-background pr-9 text-sm outline-none focus:border-primary"
              />
              <button
                type="button"
                onClick={() => setShowPwd(!showPwd)}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                tabIndex={-1}
              >
                {showPwd ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          {/* SSH Tunnel */}
          <div className="rounded-md border bg-card/50 p-3">
            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={useTunnel}
                onChange={(e) => setUseTunnel(e.target.checked)}
                className="h-3.5 w-3.5"
              />
              <span className="font-medium">{t("database.useSshTunnel")}</span>
            </label>
            {useTunnel && (
              <div className="mt-2 space-y-2">
                {sshSessions.length === 0 ? (
                  <div className="text-[11px] text-muted-foreground">
                    ⚠️ {t("database.noSshSessions")}
                  </div>
                ) : (
                  <select
                    value={tunnelCfg.sshSessionId}
                    onChange={(e) =>
                      setTunnelCfg({
                        ...tunnelCfg,
                        sshSessionId: e.target.value,
                      })
                    }
                    className="flex h-8 w-full rounded-md border border-input bg-background px-2 text-xs outline-none focus:border-primary"
                  >
                    <option value="">{t("database.selectSshSession")}</option>
                    {sshSessions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.username}@{s.host} ({s.id.slice(0, 8)})
                      </option>
                    ))}
                  </select>
                )}
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2 space-y-1">
                    <label className="text-[11px] text-muted-foreground">
                      {t("database.internalDbHost")}
                    </label>
                    <input
                      value={tunnelCfg.remoteHost}
                      onChange={(e) =>
                        setTunnelCfg({
                          ...tunnelCfg,
                          remoteHost: e.target.value,
                        })
                      }
                      className="flex h-8 w-full rounded-md border border-input bg-background px-2 text-xs outline-none focus:border-primary"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-muted-foreground">
                      {t("database.port")}
                    </label>
                    <input
                      type="number"
                      value={tunnelCfg.remotePort}
                      onChange={(e) =>
                        setTunnelCfg({
                          ...tunnelCfg,
                          remotePort: parseInt(e.target.value) || 3306,
                        })
                      }
                      className="flex h-8 w-full rounded-md border border-input bg-background px-2 text-xs outline-none focus:border-primary"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="mt-5 flex items-center justify-between gap-2">
          {/* 测试状态内联展示 */}
          <div className="min-h-6 min-w-0 flex-1 text-xs">
            {testStatus.kind === "success" && (
              <span className="inline-flex items-center gap-1 whitespace-nowrap text-green-600">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {t("database.testSuccess", { ms: testStatus.ms })}
              </span>
            )}
            {testStatus.kind === "error" && (
              <span
                className="inline-flex max-w-full items-center gap-1 truncate text-destructive"
                title={testStatus.msg}
              >
                <XCircle className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{testStatus.msg}</span>
              </span>
            )}
          </div>

          <div className="flex shrink-0 gap-2">
            <button
              onClick={onClose}
              className="inline-flex h-9 items-center whitespace-nowrap rounded-md border px-4 text-sm transition-colors hover:bg-accent"
            >
              {t("common.cancel")}
            </button>
            <button
              onClick={handleTest}
              disabled={testing || connecting}
              className="inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-md border bg-background px-4 text-sm transition-colors hover:bg-accent disabled:opacity-50"
            >
              {testing ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Zap className="h-3 w-3" />
              )}
              {t("database.testConnection")}
            </button>
            <button
              onClick={handleConnect}
              disabled={connecting}
              className="inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
            >
              {connecting && <Loader2 className="h-3 w-3 animate-spin" />}
              {t("database.connect")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============= History Panel =============

function HistoryPanel({
  entries,
  loading,
  onPick,
  onRun,
  onClear,
}: {
  entries: SqlHistoryEntry[];
  loading?: boolean;
  onPick: (e: SqlHistoryEntry) => void;
  onRun: (e: SqlHistoryEntry) => void;
  onClear: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex w-72 shrink-0 flex-col overflow-hidden border-l bg-card/30">
      <div className="flex h-8 shrink-0 items-center justify-between border-b bg-card/30 px-3">
        <span className="flex items-center gap-1.5 text-xs font-medium">
          <HistoryIcon className="h-3.5 w-3.5" /> {t("database.history")}
          <span className="text-muted-foreground">({entries.length}/50)</span>
        </span>
        <button
          onClick={onClear}
          disabled={entries.length === 0}
          aria-label={t("database.clearHistory")}
          className="flex h-6 items-center gap-1 rounded px-1.5 text-[10px] text-muted-foreground hover:bg-accent disabled:opacity-40"
        >
          <Trash2 className="h-3 w-3" /> {t("database.clearHistory")}
        </button>
      </div>
      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="space-y-2 p-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} variant="row" />
            ))}
          </div>
        ) : entries.length === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-muted-foreground">
            {t("database.emptyHistory")}
          </div>
        ) : (
          <ul className="divide-y divide-border/50">
            {entries.map((e) => (
              <li
                key={e.id}
                onClick={() => onPick(e)}
                onDoubleClick={() => onRun(e)}
                className="cursor-pointer px-3 py-2 transition-colors hover:bg-accent/50"
                title={`${t("database.clickToEdit")} · ${t("database.doubleClickToRun")}\n${e.sql}`}
              >
                <div className="flex items-center gap-1.5 text-xs">
                  {e.success ? (
                    <CheckCircle2 className="h-3 w-3 shrink-0 text-green-500" />
                  ) : (
                    <XCircle className="h-3 w-3 shrink-0 text-destructive" />
                  )}
                  <span className="truncate font-medium">{e.summary}</span>
                </div>
                <div className="mt-0.5 flex items-center gap-2 text-[10px] text-muted-foreground">
                  <Clock className="h-2.5 w-2.5" />
                  <span>{formatDuration(e.executionTimeMs)}</span>
                  <span>·</span>
                  <span>{t("database.rows", { count: e.rowCount })}</span>
                  <span>·</span>
                  <span>{formatRelativeTime(e.executedAt, t)}</span>
                </div>
                {e.error && (
                  <div className="mt-0.5 truncate text-[10px] text-destructive">
                    {e.error}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** 把 Unix 毫秒转为相对时间（刚刚 / N 分钟前 / N 小时前 / YYYY-MM-DD） */
function formatRelativeTime(
  ms: number,
  t: (key: string, options?: { count?: number }) => string,
): string {
  const diff = Date.now() - ms;
  if (diff < 60_000) return t("database.justNow");
  if (diff < 3_600_000) return t("database.minutesAgo", { count: Math.floor(diff / 60_000) });
  if (diff < 86_400_000) return t("database.hoursAgo", { count: Math.floor(diff / 3_600_000) });
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// ============= Result Table =============

function ResultTable({ result }: { result: QueryResult }) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState("");
  const formatCell = useMemo(
    () => (v: string | number | boolean | null) => {
      if (v === null)
        return <span className="text-muted-foreground">NULL</span>;
      if (typeof v === "object") return JSON.stringify(v);
      return String(v);
    },
    [],
  );

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const indexed = result.rows.map((row, i) => ({ row, i }));
    if (!q) return indexed;
    return indexed.filter(({ row }) =>
      row.some((cell) => String(cell ?? "").toLowerCase().includes(q)),
    );
  }, [result.rows, filter]);

  if (result.rows.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-3 text-xs text-muted-foreground">
        {t("database.querySuccessZeroRows")}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b bg-card/30 px-3">
        <Search className="h-3 w-3 shrink-0 text-muted-foreground" />
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder={t("database.filterResults")}
          className="h-6 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
        />
        {filter.trim() && (
          <>
            <span className="shrink-0 text-[10px] text-muted-foreground">
              {filtered.length}/{result.rows.length}
            </span>
            <button
              type="button"
              onClick={() => setFilter("")}
              title={t("database.clearFilter")}
              className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          </>
        )}
      </div>
      <div className="flex-1 overflow-auto">
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b text-left text-[11px] font-medium text-muted-foreground">
              <th className="w-12 px-2 py-1.5 text-right">#</th>
              {result.columns.map((c) => (
                <th key={c} className="px-2 py-1.5">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.map(({ row, i }) => (
              <tr
                key={i}
                className="border-b border-border/50 transition-colors hover:bg-accent/30"
              >
                <td className="w-12 px-2 py-1 text-right text-[10px] text-muted-foreground">
                  {i + 1}
                </td>
                {row.map((cell, j) => (
                  <td
                    key={j}
                    className="whitespace-nowrap px-2 py-1 font-mono"
                    title={cell === null ? "NULL" : String(cell)}
                  >
                    {formatCell(cell)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * SQL 收藏夹侧栏
 */
function SavedPanel({
  queries,
  onPick,
  onDelete,
  onClose,
}: {
  queries: ReturnType<typeof useSavedQueryStore.getState>["queries"];
  onPick: (
    q: ReturnType<typeof useSavedQueryStore.getState>["queries"][number],
  ) => void;
  onDelete: (
    q: ReturnType<typeof useSavedQueryStore.getState>["queries"][number],
  ) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex w-72 shrink-0 flex-col border-l bg-card/30">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b px-3 text-sm font-medium">
        <Bookmark className="h-3.5 w-3.5 text-yellow-500" />
        {t("database.favorites")}
        <span className="text-xs text-muted-foreground">
          ({queries.length})
        </span>
        <button
          onClick={onClose}
          className="ml-auto flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {queries.length === 0 ? (
        <div className="p-6 text-center text-xs text-muted-foreground">
          {t("database.noFavorites")}
          <br />
          {t("database.saveFavoriteHint")}
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto">
          {queries.map((q) => (
            <div
              key={q.id}
              className="group flex items-start gap-1 border-b border-border/50 px-3 py-2 transition-colors hover:bg-accent/50"
            >
              <button onClick={() => onPick(q)} className="flex-1 text-left">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-xs font-medium">{q.name}</span>
                  {q.connId === undefined && (
                    <span className="shrink-0 rounded bg-muted px-1 text-[9px] text-muted-foreground">
                      {t("database.generic")}
                    </span>
                  )}
                </div>
                <pre className="mt-0.5 line-clamp-2 font-mono text-[10px] text-muted-foreground">
                  {q.sql}
                </pre>
                {q.lastUsedAt && (
                  <div className="mt-0.5 text-[10px] text-muted-foreground/70">
                    {t("database.lastUsed", { time: formatRelativeTime(q.lastUsedAt, t) })}
                  </div>
                )}
              </button>
              <button
                onClick={() => onDelete(q)}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-destructive/20 hover:text-destructive group-hover:opacity-100"
                title={t("common.delete")}
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** P2-1：SQL 编辑器标签页内的 dbType 微标签显示名 */
function editorDbTypeLabel(dbType: DbType): string {
  switch (dbType) {
    case "mysql":
      return "SQL (MySQL)";
    case "postgresql":
      return "SQL (PostgreSQL)";
    case "oscar":
      return "SQL (Oscar)";
    case "sqlite":
      return "SQL (SQLite)";
    case "oracle":
      return "SQL (Oracle)";
    case "redis":
      return "Redis";
    case "mongodb":
      return "MongoDB Shell";
    case "influxdb":
      return "InfluxQL";
  }
}

/** 查询取消仅 MySQL / PostgreSQL / Oscar 后端支持；其余为有意边界 */
function isCancelSupported(dbType: DbType): boolean {
  return dbType === "mysql" || dbType === "postgresql" || dbType === "oscar";
}

/** ER 视图仅 SQL 库支持（Oracle 后端暂未实现，调用会返回明确错误） */
function isErSupported(dbType: DbType): boolean {
  return (
    dbType === "mysql" ||
    dbType === "postgresql" ||
    dbType === "oscar" ||
    dbType === "sqlite" ||
    dbType === "oracle"
  );
}
