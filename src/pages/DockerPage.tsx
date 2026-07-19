import { useCallback, useEffect, useState, Fragment } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Container as ContainerIcon,
  Box,
  Play,
  Square,
  RotateCw,
  Trash2,
  RefreshCw,
  Terminal,
  ChevronDown,
  ChevronRight,
  AlertCircle,
} from "lucide-react";
import { dockerApi } from "@/lib/tauri";
import type { DockerContainer, DockerImage } from "@/lib/tauri";
import { useSessionStore } from "@/stores/sessionStore";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";

type View = "containers" | "images";

export function DockerPage() {
  const { sessionId } = useParams<{ sessionId?: string }>();
  const { sessions } = useSessionStore();
  const { t } = useTranslation();

  const [view, setView] = useState<View>("containers");
  const [containers, setContainers] = useState<DockerContainer[]>([]);
  const [images, setImages] = useState<DockerImage[]>([]);
  const [loading, setLoading] = useState(false);
  const [dockerAvailable, setDockerAvailable] = useState<boolean | null>(null);
  const [selectedContainer, setSelectedContainer] = useState<DockerContainer | null>(null);
  const [logs, setLogs] = useState<string>("");
  const [logsLoading, setLogsLoading] = useState(false);
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());

  const session = sessions.find((s) => s.id === sessionId);

  const refresh = useCallback(async () => {
    if (!sessionId) return;
    setLoading(true);
    try {
      if (view === "containers") {
        const list = await dockerApi.listContainers(sessionId);
        setContainers(list);
      } else {
        const list = await dockerApi.listImages(sessionId);
        setImages(list);
      }
    } catch {
      // 错误已由底层 API 自动 toast
    } finally {
      setLoading(false);
    }
  }, [sessionId, view]);

  // 检查 Docker 是否可用
  useEffect(() => {
    if (!sessionId) return;
    dockerApi
      .checkAvailable(sessionId)
      .then((ok) => setDockerAvailable(ok))
      .catch(() => setDockerAvailable(false));
  }, [sessionId]);

  // 加载数据
  useEffect(() => {
    if (dockerAvailable) refresh();
  }, [dockerAvailable, refresh]);

  const handleContainerAction = async (
    action: "start" | "stop" | "restart" | "remove",
    container: DockerContainer,
  ) => {
    if (!sessionId) return;
    try {
      switch (action) {
        case "start":
          await dockerApi.startContainer(sessionId, container.id);
          toast.success(t("docker.containerStarted", { name: container.name }));
          break;
        case "stop":
          await dockerApi.stopContainer(sessionId, container.id);
          toast.success(t("docker.containerStopped", { name: container.name }));
          break;
        case "restart":
          await dockerApi.restartContainer(sessionId, container.id);
          toast.success(t("docker.containerRestarted", { name: container.name }));
          break;
        case "remove":
          await dockerApi.removeContainer(sessionId, container.id);
          toast.success(t("docker.containerRemoved", { name: container.name }));
          if (selectedContainer?.id === container.id) {
            setSelectedContainer(null);
            setLogs("");
          }
          break;
      }
      refresh();
    } catch {
      // 错误已由底层 API 自动 toast
    }
  };

  const handleViewLogs = async (container: DockerContainer) => {
    if (!sessionId) return;
    setLogsLoading(true);
    setSelectedContainer(container);
    try {
      const output = await dockerApi.containerLogs(sessionId, container.id, 200);
      setLogs(output);
    } catch (e) {
      setLogs(t("docker.loadLogsFailed", { error: String(e) }));
    } finally {
      setLogsLoading(false);
    }
  };

  const handleRemoveImage = async (image: DockerImage) => {
    if (!sessionId) return;
    try {
      await dockerApi.removeImage(sessionId, image.id);
      toast.success(t("docker.imageRemoved", { name: `${image.repository}:${image.tag}` }));
      refresh();
    } catch {
      // 错误已由底层 API 自动 toast
    }
  };

  const toggleRow = (id: string) => {
    setExpandedRows((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // 无 sessionId 时显示会话选择
  if (!sessionId) {
    return (
      <div className="flex h-full flex-col">
        <Header onRefresh={() => {}} loading={false} view={view} setView={setView} />
        <div className="flex flex-1 items-center justify-center">
          <div className="text-center">
            <ContainerIcon className="mx-auto mb-3 h-12 w-12 text-muted-foreground opacity-30" />
            <p className="text-sm text-muted-foreground">{t("docker.noSession")}</p>
            <Link
              to="/"
              className="mt-3 inline-flex h-8 items-center rounded-md border px-3 text-xs hover:bg-accent"
            >
              {t("common.backHome")}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <Header
        onRefresh={refresh}
        loading={loading}
        view={view}
        setView={setView}
        sessionName={session?.name ?? sessionId.slice(0, 8)}
      />

      {/* Docker 不可用提示 */}
      {dockerAvailable === false && (
        <div className="flex items-center gap-2 border-b bg-yellow-500/10 px-3 py-2 text-xs text-yellow-600 dark:text-yellow-400">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{t("docker.notAvailable")}</span>
        </div>
      )}

      {/* Docker 可用 - 正常展示 */}
      {dockerAvailable === true && (
        <div className="flex flex-1 overflow-hidden">
          {/* 主列表区 */}
          <div className="flex flex-1 flex-col overflow-hidden">
            {view === "containers" ? (
              <ContainerList
                containers={containers}
                loading={loading}
                expandedRows={expandedRows}
                onToggleRow={toggleRow}
                onAction={handleContainerAction}
                onViewLogs={handleViewLogs}
                selectedId={selectedContainer?.id}
              />
            ) : (
              <ImageList
                images={images}
                loading={loading}
                onRemove={handleRemoveImage}
              />
            )}
          </div>

          {/* 日志侧栏 */}
          {selectedContainer && (
            <div className="flex w-[420px] shrink-0 flex-col border-l bg-card/30">
              <div className="flex h-9 shrink-0 items-center justify-between border-b px-3">
                <span className="truncate text-xs font-medium">
                  {t("docker.logsTitle", { name: selectedContainer.name })}
                </span>
                <button
                  onClick={() => {
                    setSelectedContainer(null);
                    setLogs("");
                  }}
                  className="rounded p-1 text-muted-foreground hover:bg-accent"
                >
                  <ArrowLeft className="h-3.5 w-3.5 rotate-180" />
                </button>
              </div>
              <div className="flex-1 overflow-auto p-2">
                {logsLoading ? (
                  <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                    {t("common.loading")}
                  </div>
                ) : (
                  <pre className="whitespace-pre-wrap break-all font-mono text-[11px] leading-relaxed text-muted-foreground">
                    {logs || t("docker.noLogs")}
                  </pre>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 加载中 */}
      {dockerAvailable === null && (
        <div className="flex flex-1 items-center justify-center">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <RefreshCw className="h-4 w-4 animate-spin" />
            {t("docker.checking")}
          </div>
        </div>
      )}
    </div>
  );
}

function Header({
  onRefresh,
  loading,
  view,
  setView,
  sessionName,
}: {
  onRefresh: () => void;
  loading: boolean;
  view: View;
  setView: (v: View) => void;
  sessionName?: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex h-10 shrink-0 items-center gap-2 border-b bg-card/50 px-3">
      <Link
        to="/"
        className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent"
      >
        <ArrowLeft className="h-4 w-4" />
      </Link>
      <h1 className="text-sm font-medium">{t("docker.title")}</h1>
      {sessionName && (
        <span className="text-xs text-muted-foreground">· {sessionName}</span>
      )}
      <div className="ml-auto flex items-center gap-1">
        <div className="mr-1 flex rounded-md border">
          <button
            onClick={() => setView("containers")}
            className={cn(
              "flex items-center gap-1 px-2.5 py-1 text-xs transition-colors",
              view === "containers"
                ? "bg-accent text-accent-foreground"
                : "text-muted-foreground hover:bg-accent/50",
            )}
          >
            <ContainerIcon className="h-3 w-3" />
            {t("docker.containers")}
          </button>
          <button
            onClick={() => setView("images")}
            className={cn(
              "flex items-center gap-1 px-2.5 py-1 text-xs transition-colors",
              view === "images"
                ? "bg-accent text-accent-foreground"
                : "text-muted-foreground hover:bg-accent/50",
            )}
          >
            <Box className="h-3 w-3" />
            {t("docker.images")}
          </button>
        </div>
        <button
          onClick={onRefresh}
          disabled={loading}
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent disabled:opacity-50"
          title={t("common.refresh")}
        >
          <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
        </button>
      </div>
    </div>
  );
}

function ContainerList({
  containers,
  loading,
  expandedRows,
  onToggleRow,
  onAction,
  onViewLogs,
  selectedId,
}: {
  containers: DockerContainer[];
  loading: boolean;
  expandedRows: Set<string>;
  onToggleRow: (id: string) => void;
  onAction: (
    action: "start" | "stop" | "restart" | "remove",
    container: DockerContainer,
  ) => void;
  onViewLogs: (container: DockerContainer) => void;
  selectedId?: string;
}) {
  const { t } = useTranslation();

  if (loading && containers.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
        <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
        {t("common.loading")}
      </div>
    );
  }

  if (containers.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <div className="text-center">
          <ContainerIcon className="mx-auto mb-2 h-10 w-10 text-muted-foreground opacity-30" />
          <p className="text-sm text-muted-foreground">{t("docker.noContainers")}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-auto">
      <table className="w-full text-xs">
        <thead className="sticky top-0 border-b bg-card/80 backdrop-blur">
          <tr className="text-left text-muted-foreground">
            <th className="w-6 py-2 pl-3" />
            <th className="py-2 pr-2 font-medium">{t("docker.name")}</th>
            <th className="py-2 pr-2 font-medium">{t("docker.image")}</th>
            <th className="py-2 pr-2 font-medium">{t("docker.status")}</th>
            <th className="py-2 pr-2 font-medium">{t("docker.ports")}</th>
            <th className="py-2 pr-6 text-right font-medium">{t("docker.actions")}</th>
          </tr>
        </thead>
        <tbody>
          {containers.map((c) => {
            const expanded = expandedRows.has(c.id);
            const isSelected = c.id === selectedId;
            const isRunning = c.state === "running";
            return (
              <Fragment key={c.id}>
                <tr
                  className={cn(
                    "border-b transition-colors hover:bg-accent/30",
                    isSelected && "bg-accent/20",
                  )}
                >
                  <td className="pl-3">
                    <button
                      onClick={() => onToggleRow(c.id)}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      {expanded ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </td>
                  <td className="py-2 pr-2">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={cn(
                          "h-1.5 w-1.5 shrink-0 rounded-full",
                          isRunning ? "bg-green-500" : "bg-muted-foreground",
                        )}
                      />
                      <span className="max-w-[180px] truncate font-medium">
                        {c.name}
                      </span>
                    </div>
                  </td>
                  <td className="py-2 pr-2">
                    <span className="max-w-[200px] truncate text-muted-foreground">
                      {c.image}
                    </span>
                  </td>
                  <td className="py-2 pr-2">
                    <StateBadge state={c.state} status={c.status} />
                  </td>
                  <td className="py-2 pr-2">
                    <div className="flex flex-wrap gap-1">
                      {c.ports.slice(0, 3).map((p, i) => (
                        <span
                          key={i}
                          className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]"
                        >
                          {p}
                        </span>
                      ))}
                      {c.ports.length > 3 && (
                        <span className="text-[10px] text-muted-foreground">
                          +{c.ports.length - 3}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-2 pr-6">
                    <div className="flex items-center justify-end gap-0.5">
                      {!isRunning && (
                        <ActionButton
                          icon={Play}
                          title={t("docker.start")}
                          onClick={() => onAction("start", c)}
                          className="text-green-600 hover:bg-green-500/10"
                        />
                      )}
                      {isRunning && (
                        <ActionButton
                          icon={Square}
                          title={t("docker.stop")}
                          onClick={() => onAction("stop", c)}
                          className="text-orange-600 hover:bg-orange-500/10"
                        />
                      )}
                      <ActionButton
                        icon={RotateCw}
                        title={t("docker.restart")}
                        onClick={() => onAction("restart", c)}
                        className="text-blue-600 hover:bg-blue-500/10"
                      />
                      <ActionButton
                        icon={Terminal}
                        title={t("docker.logs")}
                        onClick={() => onViewLogs(c)}
                        className="text-muted-foreground hover:bg-accent"
                      />
                      <ActionButton
                        icon={Trash2}
                        title={t("docker.remove")}
                        onClick={() => onAction("remove", c)}
                        className="text-red-600 hover:bg-red-500/10"
                      />
                    </div>
                  </td>
                </tr>
                {expanded && (
                  <tr className="bg-muted/20">
                    <td colSpan={6} className="px-6 py-2">
                      <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-[11px]">
                        <DetailRow label={t("docker.containerId")} value={c.id} mono />
                        <DetailRow label={t("docker.createdAt")} value={formatTime(c.created, t)} />
                        <DetailRow label={t("docker.fullImage")} value={c.image} mono />
                        <DetailRow label={t("docker.status")} value={c.status} />
                        {c.ports.length > 0 && (
                          <div className="col-span-2">
                            <span className="text-muted-foreground">{t("docker.portMappings")}</span>
                            <div className="mt-0.5 flex flex-wrap gap-1">
                              {c.ports.map((p, i) => (
                                <span
                                  key={i}
                                  className="rounded bg-muted px-1.5 py-0.5 font-mono"
                                >
                                  {p}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ImageList({
  images,
  loading,
  onRemove,
}: {
  images: DockerImage[];
  loading: boolean;
  onRemove: (image: DockerImage) => void;
}) {
  const { t } = useTranslation();

  if (loading && images.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
        <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
        {t("common.loading")}
      </div>
    );
  }

  if (images.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <div className="text-center">
          <Box className="mx-auto mb-2 h-10 w-10 text-muted-foreground opacity-30" />
          <p className="text-sm text-muted-foreground">{t("docker.noImages")}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-auto">
      <table className="w-full text-xs">
        <thead className="sticky top-0 border-b bg-card/80 backdrop-blur">
          <tr className="text-left text-muted-foreground">
            <th className="py-2 pl-3 pr-2 font-medium">{t("docker.repository")}</th>
            <th className="py-2 pr-2 font-medium">{t("docker.tag")}</th>
            <th className="py-2 pr-2 font-medium">{t("docker.id")}</th>
            <th className="py-2 pr-2 font-medium">{t("docker.size")}</th>
            <th className="py-2 pr-2 font-medium">{t("docker.created")}</th>
            <th className="py-2 pr-6 text-right font-medium">{t("docker.actions")}</th>
          </tr>
        </thead>
        <tbody>
          {images.map((img, i) => (
            <tr
              key={`${img.id}-${i}`}
              className="border-b transition-colors hover:bg-accent/30"
            >
              <td className="py-2 pl-3 pr-2">
                <span className="font-medium">{img.repository}</span>
              </td>
              <td className="py-2 pr-2">
                <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">
                  {img.tag || "<none>"}
                </span>
              </td>
              <td className="py-2 pr-2">
                <span className="font-mono text-muted-foreground">
                  {img.id.slice(0, 19)}
                </span>
              </td>
              <td className="py-2 pr-2 text-muted-foreground">{img.size}</td>
              <td className="py-2 pr-2 text-muted-foreground">
                {formatTime(img.created, t)}
              </td>
              <td className="py-2 pr-6 text-right">
                <button
                  onClick={() => onRemove(img)}
                  className="rounded p-1 text-red-600 transition-colors hover:bg-red-500/10"
                  title={t("docker.removeImage")}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StateBadge({ state, status }: { state: string; status: string }) {
  const colors: Record<string, string> = {
    running: "bg-green-500/15 text-green-600 dark:text-green-400",
    exited: "bg-muted text-muted-foreground",
    paused: "bg-yellow-500/15 text-yellow-600 dark:text-yellow-400",
    restarting: "bg-blue-500/15 text-blue-600 dark:text-blue-400",
    dead: "bg-red-500/15 text-red-600 dark:text-red-400",
    created: "bg-muted text-muted-foreground",
  };
  const cls = colors[state] ?? "bg-muted text-muted-foreground";
  return (
    <span className={cn("inline-flex rounded px-1.5 py-0.5 text-[10px] font-medium", cls)}>
      {status || state}
    </span>
  );
}

function ActionButton({
  icon: Icon,
  title,
  onClick,
  className,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      onClick={onClick}
      title={title}
      className={cn(
        "rounded p-1 transition-colors",
        className ?? "text-muted-foreground hover:bg-accent",
      )}
    >
      <Icon className="h-3.5 w-3.5" />
    </button>
  );
}

function DetailRow({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="flex gap-2">
      <span className="w-20 shrink-0 text-muted-foreground">{label}:</span>
      <span className={cn("truncate", mono && "font-mono")}>{value}</span>
    </div>
  );
}

function formatTime(unix: number, t: TFunction): string {
  if (!unix) return "-";
  const d = new Date(unix * 1000);
  const now = Date.now();
  const diff = now - unix * 1000;
  if (diff < 60_000) return t("docker.justNow");
  if (diff < 3_600_000) return t("docker.minutesAgo", { count: Math.floor(diff / 60_000) });
  if (diff < 86_400_000) return t("docker.hoursAgo", { count: Math.floor(diff / 3_600_000) });
  if (diff < 604_800_000) return t("docker.daysAgo", { count: Math.floor(diff / 86_400_000) });
  return d.toLocaleDateString();
}
