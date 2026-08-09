import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Cpu,
  HardDrive,
  Activity,
  RefreshCw,
  Play,
  Pause,
  Clock,
  Server,
  Gauge,
  Bell,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { monitorApi, type SystemMetrics } from "@/lib/tauri";
import { useSessionStore } from "@/stores/sessionStore";
import { cn, formatBytes } from "@/lib/utils";

/** 告警阈值配置（持久化到 localStorage） */
interface AlertConfig {
  enabled: boolean;
  cpuThreshold: number; // 0-100
  memThreshold: number; // 0-100
  /** P3-E：是否发送系统级桌面通知 */
  systemNotify: boolean;
}
const DEFAULT_ALERT: AlertConfig = { enabled: false, cpuThreshold: 80, memThreshold: 85, systemNotify: true };
const ALERT_STORAGE_KEY = "ssh-echo-monitor-alert";
function loadAlertConfig(): AlertConfig {
  try {
    const raw = localStorage.getItem(ALERT_STORAGE_KEY);
    if (raw) return { ...DEFAULT_ALERT, ...JSON.parse(raw) };
  } catch { /* ignore */ }
  return DEFAULT_ALERT;
}
function saveAlertConfig(cfg: AlertConfig) {
  try { localStorage.setItem(ALERT_STORAGE_KEY, JSON.stringify(cfg)); } catch { /* ignore */ }
}

/** 保留历史点数（2s 间隔 ≈ 2 分钟） */
const HISTORY_LIMIT = 60;
const DEFAULT_INTERVAL_MS = 2000;

/** 轻量 SVG 折线图：多系列 */
function Sparkline({
  series,
  colors,
  height = 80,
  yMax,
  label,
  unit = "",
}: {
  series: number[][]; // 每个数组一条线（等长）
  colors: string[];
  height?: number;
  yMax?: number; // 显式上限（如 100）；undefined 表示自动
  label?: string;
  unit?: string;
}) {
  const width = 480;
  const n = series[0]?.length ?? 0;
  if (n < 2) {
    return (
      <div
        className="flex items-center justify-center rounded border border-dashed text-xs text-muted-foreground"
        style={{ height }}
      >
        {label ? `${label}: collecting...` : "collecting..."}
      </div>
    );
  }

  const maxVal =
    yMax ??
    Math.max(1, ...series.flatMap((s) => s));
  const minVal = 0;

  const padX = 2;
  const stepX = n > 1 ? (width - padX * 2) / (n - 1) : 0;

  const paths = series.map((pts, idx) => {
    const d = pts
      .map((v, i) => {
        const x = padX + i * stepX;
        const y =
          height - 4 - ((Math.max(minVal, Math.min(maxVal, v)) - minVal) / (maxVal - minVal)) * (height - 8);
        return `${i === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`;
      })
      .join(" ");
    return (
      <path
        key={idx}
        d={d}
        fill="none"
        stroke={colors[idx % colors.length]}
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    );
  });

  const currentText = series
    .map((s, i) => {
      const v = s[s.length - 1] ?? 0;
      return `<span style="color:${colors[i % colors.length]}">${
        Number.isInteger(v) ? v : v.toFixed(1)
      }${unit}</span>`;
    })
    .join(" / ");

  return (
    <div className="w-full">
      {label && (
        <div
          className="mb-1 flex items-center justify-between text-[11px] text-muted-foreground"
          dangerouslySetInnerHTML={{
            __html: `<span>${label}</span><span class="tabular-nums">${currentText}</span>`,
          }}
        />
      )}
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="h-auto w-full"
      >
        {/* 网格 */}
        {[0.25, 0.5, 0.75].map((p) => (
          <line
            key={p}
            x1={0}
            x2={width}
            y1={height - 4 - p * (height - 8)}
            y2={height - 4 - p * (height - 8)}
            stroke="hsl(var(--border))"
            strokeDasharray="3 3"
            strokeWidth={0.6}
          />
        ))}
        {/* 底线 */}
        <line
          x1={0}
          x2={width}
          y1={height - 2}
          y2={height - 2}
          stroke="hsl(var(--border))"
          strokeWidth={0.8}
        />
        {paths}
      </svg>
    </div>
  );
}

/** 百分比进度环 */
function Ring({
  value,
  size = 80,
  color,
  label,
  sub,
}: {
  value: number; // 0-100
  size?: number;
  color: string;
  label: string;
  sub?: string;
}) {
  const stroke = 7;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, value));
  const off = c - (clamped / 100) * c;
  return (
    <div className="flex items-center gap-3">
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="hsl(var(--muted))"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeDasharray={c}
          strokeDashoffset={off}
          strokeLinecap="round"
        />
      </svg>
      <div>
        <div className="text-xs text-muted-foreground">{label}</div>
        <div
          className="text-2xl font-semibold tabular-nums"
          style={{ color }}
        >
          {clamped.toFixed(1)}
          <span className="ml-0.5 text-sm font-medium text-muted-foreground">
            %
          </span>
        </div>
        {sub && (
          <div className="mt-0.5 text-[11px] text-muted-foreground">{sub}</div>
        )}
      </div>
    </div>
  );
}

function formatUptime(sec: number) {
  if (!sec || sec < 0) return "-";
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export function MonitorPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { sessionId } = useParams<{ sessionId?: string }>();
  const { sessions } = useSessionStore();

  const [current, setCurrent] = useState<SystemMetrics | null>(null);
  const [history, setHistory] = useState<SystemMetrics[]>([]);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(true);
  const [lastError, setLastError] = useState<string | null>(null);
  const [interval, setIntervalMs] = useState(DEFAULT_INTERVAL_MS);
  const [alertCfg, setAlertCfg] = useState<AlertConfig>(loadAlertConfig);
  const [showAlertPanel, setShowAlertPanel] = useState(false);
  const alertCooldown = useRef<{ cpu: boolean; mem: boolean }>({ cpu: false, mem: false });

  const session = sessions.find((s) => s.id === sessionId);

  const collectOnce = useCallback(async () => {
    if (!sessionId) return;
    setLoading(true);
    try {
      const m = await monitorApi.collectMetrics(sessionId);
      setCurrent(m);
      setHistory((prev) => {
        const next = [...prev, m];
        if (next.length > HISTORY_LIMIT) next.splice(0, next.length - HISTORY_LIMIT);
        return next;
      });
      setLastError(null);

      // 告警检查
      if (alertCfg.enabled) {
        const hostLabel = session ? `${session.name} (${session.host})` : sessionId;
        // P3-E：桌面通知包装
        const fireAlert = async (type: "cpu" | "mem", title: string, body: string) => {
          toast.warning(body);
          if (!alertCfg.systemNotify) return;
          try {
            const granted = await isPermissionGranted();
            if (!granted) {
              const res = await requestPermission();
              if (res !== "granted") return;
            }
            await sendNotification({ title, body, icon: "icons/icon.png" });
            void type;
          } catch { /* ignore: dev 下 notification 插件可能未激活 */ }
        };

        if (m.cpuPercent >= alertCfg.cpuThreshold) {
          if (!alertCooldown.current.cpu) {
            const body = t("monitor.alertCpu", { host: hostLabel, val: m.cpuPercent.toFixed(1), threshold: alertCfg.cpuThreshold });
            void fireAlert("cpu", t("monitor.alertCpuTitle", { host: hostLabel }), body);
            alertCooldown.current.cpu = true;
          }
        } else if (m.cpuPercent < alertCfg.cpuThreshold - 5) {
          alertCooldown.current.cpu = false; // 恢复后重置（5% 迟滞区）
        }
        const memPct = m.memoryTotal > 0 ? (m.memoryUsed / m.memoryTotal) * 100 : 0;
        if (memPct >= alertCfg.memThreshold) {
          if (!alertCooldown.current.mem) {
            const body = t("monitor.alertMem", { host: hostLabel, val: memPct.toFixed(1), threshold: alertCfg.memThreshold });
            void fireAlert("mem", t("monitor.alertMemTitle", { host: hostLabel }), body);
            alertCooldown.current.mem = true;
          }
        } else if (memPct < alertCfg.memThreshold - 5) {
          alertCooldown.current.mem = false;
        }
      }
    } catch (err) {
      setLastError(String(err));
    } finally {
      setLoading(false);
    }
  }, [sessionId, alertCfg, session, t]);

  // 切换 session 清空历史
  useEffect(() => {
    setCurrent(null);
    setHistory([]);
    setLastError(null);
    alertCooldown.current = { cpu: false, mem: false };
  }, [sessionId]);

  // 启动轮询
  useEffect(() => {
    if (!sessionId || !running) return;
    // 立即一次
    void collectOnce();
    const timer = window.setInterval(() => {
      void collectOnce();
    }, interval);
    return () => window.clearInterval(timer);
  }, [sessionId, running, interval, collectOnce]);

  // 图表数据：派生
  const chart = useMemo(() => {
    const cpu = history.map((m) => m.cpuPercent);
    const mem = history.map((m) =>
      m.memoryTotal > 0 ? (m.memoryUsed / m.memoryTotal) * 100 : 0,
    );
    const net = (() => {
      // 计算相邻点的 bytes/sec（原始 net_rx/tx 是累计计数器）
      const rx: number[] = [];
      const tx: number[] = [];
      for (let i = 1; i < history.length; i++) {
        const dt = Math.max(
          1,
          history[i].timestamp - history[i - 1].timestamp,
        );
        const r = Math.max(
          0,
          Number(history[i].networkRx) - Number(history[i - 1].networkRx),
        );
        const t = Math.max(
          0,
          Number(history[i].networkTx) - Number(history[i - 1].networkTx),
        );
        rx.push(r / dt);
        tx.push(t / dt);
      }
      return { rx, tx };
    })();
    return { cpu, mem, net };
  }, [history]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b bg-card/50 px-3">
        <Link
          to="/"
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent"
          title={t("common.back")}
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <Gauge className="h-4 w-4 shrink-0 text-primary" />
        <h1 className="text-sm font-semibold">{t("nav.monitor")}</h1>

        <div className="ml-3 flex h-7 items-center gap-1">
          <label className="text-xs text-muted-foreground">
            {t("monitor.session")}:
          </label>
          <select
            className="h-7 max-w-[240px] truncate rounded border bg-background px-2 text-xs"
            value={sessionId ?? ""}
            onChange={(e) => {
              if (e.target.value) {
                navigate(`/monitor/${e.target.value}`);
              } else {
                navigate("/monitor");
              }
            }}
          >
            <option value="">{t("monitor.chooseSession")}</option>
            {sessions
              .filter((s) => s.status === "connected")
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.username}@{s.host}:{s.port})
                </option>
              ))}
          </select>
        </div>

        <div className="ml-auto flex items-center gap-1">
          <div className="flex h-7 items-center rounded border bg-background">
            <button
              onClick={() => setIntervalMs(1000)}
              className={cn(
                "h-7 px-2 text-xs transition-colors hover:bg-accent",
                interval === 1000 && "bg-accent text-accent-foreground",
              )}
              title="1s"
            >
              1s
            </button>
            <button
              onClick={() => setIntervalMs(2000)}
              className={cn(
                "h-7 px-2 text-xs transition-colors hover:bg-accent",
                interval === 2000 && "bg-accent text-accent-foreground",
              )}
              title="2s"
            >
              2s
            </button>
            <button
              onClick={() => setIntervalMs(5000)}
              className={cn(
                "h-7 px-2 text-xs transition-colors hover:bg-accent",
                interval === 5000 && "bg-accent text-accent-foreground",
              )}
              title="5s"
            >
              5s
            </button>
          </div>

          {/* 告警设置：弹出面板 */}
          <div className="relative">
            <button
              onClick={() => setShowAlertPanel((v) => !v)}
              className={cn(
                "flex h-7 w-7 items-center justify-center rounded border bg-background text-muted-foreground hover:bg-accent",
                alertCfg.enabled && "border-amber-400 text-amber-600 dark:text-amber-400",
                showAlertPanel && "ring-2 ring-ring",
              )}
              title={t("monitor.alert")}
              aria-label={t("monitor.alert")}
            >
              <Bell className="h-3.5 w-3.5" />
              {alertCfg.enabled && (
                <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-amber-500" />
              )}
            </button>
            {showAlertPanel && (
              <div className="absolute right-0 top-8 z-30 w-72 rounded-md border bg-popover p-3 shadow-lg">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold">
                    {t("monitor.alertTitle")}
                  </span>
                  <button
                    onClick={() => setShowAlertPanel(false)}
                    className="text-muted-foreground hover:text-foreground"
                    aria-label="close"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <label className="mb-3 flex cursor-pointer items-start gap-2 rounded border bg-card/40 p-2">
                  <input
                    type="checkbox"
                    checked={alertCfg.enabled}
                    onChange={(e) => {
                      const next = { ...alertCfg, enabled: e.target.checked };
                      setAlertCfg(next);
                      saveAlertConfig(next);
                      toast.success(t("monitor.alertSaved"));
                    }}
                    className="mt-0.5 h-3.5 w-3.5 accent-primary"
                  />
                  <span className="flex-1">
                    <span className="block text-xs font-medium">
                      {t("monitor.alertEnable")}
                    </span>
                    <span className="block text-[11px] text-muted-foreground">
                      {t("monitor.alertEnableHint")}
                    </span>
                  </span>
                </label>

                <div className="space-y-2">
                  <div>
                    <label className="mb-1 block text-[11px] text-muted-foreground">
                      {t("monitor.alertCpuThreshold")}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={alertCfg.cpuThreshold}
                      onChange={(e) => {
                        const v = Math.max(
                          1,
                          Math.min(100, Number(e.target.value) || 0),
                        );
                        const next = { ...alertCfg, cpuThreshold: v };
                        setAlertCfg(next);
                        saveAlertConfig(next);
                      }}
                      className="h-7 w-full rounded border bg-background px-2 text-xs tabular-nums outline-none focus:border-primary"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-muted-foreground">
                      {t("monitor.alertMemThreshold")}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={alertCfg.memThreshold}
                      onChange={(e) => {
                        const v = Math.max(
                          1,
                          Math.min(100, Number(e.target.value) || 0),
                        );
                        const next = { ...alertCfg, memThreshold: v };
                        setAlertCfg(next);
                        saveAlertConfig(next);
                      }}
                      className="h-7 w-full rounded border bg-background px-2 text-xs tabular-nums outline-none focus:border-primary"
                    />
                  </div>

                  {/* P3-E：系统桌面通知开关 */}
                  <label className="mt-2 flex cursor-pointer items-start gap-2 rounded border bg-card/40 p-2">
                    <input
                      type="checkbox"
                      checked={alertCfg.systemNotify}
                      onChange={(e) => {
                        const next = { ...alertCfg, systemNotify: e.target.checked };
                        setAlertCfg(next);
                        saveAlertConfig(next);
                      }}
                      className="mt-0.5 h-3.5 w-3.5 accent-primary"
                    />
                    <span className="flex-1">
                      <span className="block text-xs font-medium">
                        {t("monitor.systemNotify")}
                      </span>
                      <span className="block text-[11px] text-muted-foreground">
                        {t("monitor.systemNotifyHint")}
                      </span>
                    </span>
                  </label>
                </div>

                <p className="mt-2 text-[10px] text-muted-foreground">
                  {t("monitor.alertHysteresis")}
                </p>
              </div>
            )}
          </div>

          <button
            onClick={() => void collectOnce()}
            disabled={!sessionId || loading}
            className="flex h-7 w-7 items-center justify-center rounded border bg-background text-muted-foreground hover:bg-accent disabled:opacity-40"
            title={t("common.refresh")}
          >
            <RefreshCw
              className={cn("h-3.5 w-3.5", loading && "animate-spin")}
            />
          </button>
          <button
            onClick={() => setRunning((r) => !r)}
            disabled={!sessionId}
            className={cn(
              "flex h-7 items-center gap-1 rounded border px-2 text-xs hover:bg-accent disabled:opacity-40",
              running
                ? "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400"
                : "bg-background",
            )}
            title={running ? t("monitor.pause") : t("monitor.resume")}
          >
            {running ? (
              <>
                <Pause className="h-3.5 w-3.5" />
                {t("monitor.pause")}
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" />
                {t("monitor.resume")}
              </>
            )}
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        {!sessionId ? (
          <div className="flex h-full items-center justify-center">
            <div className="max-w-md rounded-lg border bg-card p-6 text-center">
              <Activity className="mx-auto mb-3 h-10 w-10 text-primary" />
              <h2 className="mb-1 text-base font-semibold">
                {t("monitor.noSessionTitle")}
              </h2>
              <p className="mb-4 text-xs text-muted-foreground">
                {t("monitor.noSessionHint")}
              </p>
              <Link
                to="/"
                className="inline-flex h-8 items-center gap-1 rounded bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90"
              >
                <Server className="h-3.5 w-3.5" />
                {t("monitor.goConnect")}
              </Link>
            </div>
          </div>
        ) : (
          <>
            {/* 会话信息条 */}
            {session && (
              <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border bg-card/60 px-3 py-2 text-xs">
                <span className="font-medium">
                  {session.name}
                </span>
                <span className="text-muted-foreground">
                  {session.username}@{session.host}:{session.port}
                </span>
                {current?.hostname && (
                  <span className="font-mono text-muted-foreground">
                    host: {current.hostname}
                  </span>
                )}
                {lastError && (
                  <span
                    className="rounded bg-destructive/10 px-2 py-0.5 text-destructive"
                    title={lastError}
                  >
                    {t("monitor.lastError")}: {lastError.slice(0, 120)}
                    {lastError.length > 120 ? "…" : ""}
                  </span>
                )}
              </div>
            )}

            {/* 卡片：CPU / 内存 / 磁盘 / 网络 */}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-lg border bg-card p-4">
                <div className="mb-3 flex items-center gap-2">
                  <Cpu className="h-4 w-4 text-blue-500" />
                  <span className="text-xs font-semibold">
                    {t("monitor.cpu")}
                  </span>
                  {current && (
                    <span className="ml-auto text-[11px] text-muted-foreground">
                      load: {current.loadAvg.map((v) => v.toFixed(2)).join(" / ")}
                    </span>
                  )}
                </div>
                <Ring
                  value={current?.cpuPercent ?? 0}
                  color="hsl(217, 91%, 60%)"
                  label={t("monitor.usage")}
                />
                <div className="mt-3">
                  <Sparkline
                    series={[chart.cpu]}
                    colors={["hsl(217, 91%, 60%)"]}
                    yMax={100}
                    label="CPU %"
                    unit="%"
                    height={72}
                  />
                </div>
              </div>

              <div className="rounded-lg border bg-card p-4">
                <div className="mb-3 flex items-center gap-2">
                  <Activity className="h-4 w-4 text-emerald-500" />
                  <span className="text-xs font-semibold">
                    {t("monitor.memory")}
                  </span>
                  {current && (
                    <span className="ml-auto text-[11px] text-muted-foreground">
                      {formatBytes(current.memoryUsed)} /{" "}
                      {formatBytes(current.memoryTotal)}
                    </span>
                  )}
                </div>
                <Ring
                  value={
                    current && current.memoryTotal > 0
                      ? (current.memoryUsed / current.memoryTotal) * 100
                      : 0
                  }
                  color="hsl(142, 71%, 45%)"
                  label={t("monitor.usage")}
                  sub={
                    current
                      ? `${formatBytes(current.memoryTotal - current.memoryUsed)} ${t("monitor.free")}`
                      : undefined
                  }
                />
                <div className="mt-3">
                  <Sparkline
                    series={[chart.mem]}
                    colors={["hsl(142, 71%, 45%)"]}
                    yMax={100}
                    label="MEM %"
                    unit="%"
                    height={72}
                  />
                </div>
              </div>

              <div className="rounded-lg border bg-card p-4">
                <div className="mb-3 flex items-center gap-2">
                  <HardDrive className="h-4 w-4 text-violet-500" />
                  <span className="text-xs font-semibold">
                    {t("monitor.disk")}
                  </span>
                  {current && (
                    <span className="ml-auto text-[11px] text-muted-foreground">
                      {formatBytes(current.diskUsed)} /{" "}
                      {formatBytes(current.diskTotal)}
                    </span>
                  )}
                </div>
                <Ring
                  value={
                    current && current.diskTotal > 0
                      ? (current.diskUsed / current.diskTotal) * 100
                      : 0
                  }
                  color="hsl(262, 83%, 58%)"
                  label={t("monitor.usage")}
                  sub={
                    current
                      ? `${formatBytes(current.diskTotal - current.diskUsed)} ${t("monitor.free")}`
                      : undefined
                  }
                />
                {/* 磁盘使用量是累计数，不需要时间序列；放个 Bar 也没必要，留空即可 */}
                <div className="mt-3 h-[72px] rounded border border-dashed bg-muted/20 p-2 text-[11px] text-muted-foreground">
                  <div className="mb-1 font-semibold">
                    {t("monitor.diskSummary")}
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full bg-violet-500"
                        style={{
                          width: `${
                            current && current.diskTotal > 0
                              ? Math.min(
                                  100,
                                  (current.diskUsed / current.diskTotal) * 100,
                                )
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                    <span className="tabular-nums">
                      {current && current.diskTotal > 0
                        ? `${((current.diskUsed / current.diskTotal) * 100).toFixed(1)}%`
                        : "-"}
                    </span>
                  </div>
                </div>
              </div>

              <div className="rounded-lg border bg-card p-4">
                <div className="mb-3 flex items-center gap-2">
                  <RefreshCw className="h-4 w-4 text-rose-500" />
                  <span className="text-xs font-semibold">
                    {t("monitor.network")}
                  </span>
                </div>
                {(() => {
                  const last =
                    chart.net.rx.length > 0
                      ? chart.net.rx[chart.net.rx.length - 1]
                      : 0;
                  const lastTx =
                    chart.net.tx.length > 0
                      ? chart.net.tx[chart.net.tx.length - 1]
                      : 0;
                  return (
                    <div className="space-y-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-muted-foreground">
                          ↓ {t("monitor.rx")}
                        </span>
                        <span
                          className="font-mono tabular-nums"
                          style={{ color: "hsl(340, 82%, 57%)" }}
                        >
                          {formatBytes(last)}/s
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-muted-foreground">
                          ↑ {t("monitor.tx")}
                        </span>
                        <span
                          className="font-mono tabular-nums"
                          style={{ color: "hsl(38, 92%, 50%)" }}
                        >
                          {formatBytes(lastTx)}/s
                        </span>
                      </div>
                    </div>
                  );
                })()}
                <div className="mt-3">
                  <Sparkline
                    series={[chart.net.rx, chart.net.tx]}
                    colors={["hsl(340, 82%, 57%)", "hsl(38, 92%, 50%)"]}
                    label={`${t("monitor.rx")}(rose) / ${t("monitor.tx")}(amber)`}
                    unit="B/s"
                    height={72}
                  />
                </div>
              </div>
            </div>

            {/* 小卡片：LoadAvg / Uptime / 历史点数 */}
            <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
              <div className="rounded-lg border bg-card p-3">
                <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
                  <Gauge className="h-3.5 w-3.5" />
                  {t("monitor.loadAvg")}
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  {["1m", "5m", "15m"].map((k, i) => (
                    <div key={k}>
                      <div className="text-[10px] uppercase text-muted-foreground">
                        {k}
                      </div>
                      <div className="text-lg font-semibold tabular-nums">
                        {current ? current.loadAvg[i].toFixed(2) : "-"}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-lg border bg-card p-3">
                <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
                  <Clock className="h-3.5 w-3.5" />
                  {t("monitor.uptime")}
                </div>
                <div className="text-2xl font-semibold tabular-nums">
                  {current ? formatUptime(current.uptime) : "-"}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {current
                    ? `${current.uptime.toLocaleString()} ${t("monitor.seconds")}`
                    : ""}
                </div>
              </div>

              <div className="rounded-lg border bg-card p-3">
                <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
                  <RefreshCw className="h-3.5 w-3.5" />
                  {t("monitor.history")}
                </div>
                <div className="text-2xl font-semibold tabular-nums">
                  {history.length}
                  <span className="ml-1 text-xs font-medium text-muted-foreground">
                    / {HISTORY_LIMIT}
                  </span>
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {t("monitor.intervalLabel", {
                    ms: interval,
                  })}
                </div>
              </div>
            </div>

            <div className="mt-3 rounded-lg border bg-card/60 p-3 text-[11px] text-muted-foreground">
              {t("monitor.hint")}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
