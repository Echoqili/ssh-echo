import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, RefreshCw, CheckCircle2, AlertTriangle, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { check as checkUpdater, Update, type DownloadEvent } from "@tauri-apps/plugin-updater";
import { getVersion } from "@tauri-apps/api/app";
import { relaunch } from "@tauri-apps/plugin-process";

type Status = "idle" | "checking" | "available" | "notAvailable" | "downloading" | "ready" | "error";

interface ReleaseInfo {
  version: string;
  body?: string;
  date?: string;
}

/**
 * P3-D：自动更新面板
 *
 * 说明：
 * - 使用 tauri-plugin-updater，已在 Rust 端启用 + capability 授权。
 * - check() 返回 null 表示无更新，返回 Update 对象表示有可用更新。
 * - 进度计算：基于 chunkLength 累加（tauri v2 API 不再在 Progress 里带 total，
 *   用 Started 的 contentLength 作为分母，没有就退化为"已下载 MB 数"文本）。
 */
export function UpdaterPanel() {
  const { t } = useTranslation();
  const [current, setCurrent] = useState<string>("");
  const [status, setStatus] = useState<Status>("idle");
  const [release, setRelease] = useState<ReleaseInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progressText, setProgressText] = useState<string>("0 MB");
  const [progressPct, setProgressPct] = useState<number | null>(null);
  const updateRef = useRef<Update | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        setCurrent(await getVersion());
      } catch {
        setCurrent(import.meta.env.VITE_APP_VERSION || "unknown");
      }
    })();
  }, []);

  const fmtMB = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(2)} MB`;

  const check = useCallback(async () => {
    setStatus("checking");
    setError(null);
    setRelease(null);
    updateRef.current = null;
    try {
      const update = await checkUpdater();
      if (update) {
        updateRef.current = update;
        setRelease({
          version: update.version,
          body: update.body ?? undefined,
          date: update.date ? new Date(update.date).toLocaleString() : undefined,
        });
        setStatus("available");
        toast.message(t("updater.newAvailable", { version: update.version }));
      } else {
        setStatus("notAvailable");
        toast.success(t("updater.latest"));
      }
    } catch (err) {
      const msg = String(err);
      setError(msg);
      setStatus("error");
      if (msg.toLowerCase().includes("signature") || msg.toLowerCase().includes("pubkey")) {
        toast.warning(t("updater.needSignature"));
      } else {
        toast.error(t("updater.checkFailed", { error: msg }));
      }
    }
  }, [t]);

  const downloadAndInstall = useCallback(async () => {
    let target = updateRef.current;
    if (!target) {
      // 如果没有缓存，重新 check 一次
      setStatus("checking");
      try {
        const recheck = await checkUpdater();
        if (!recheck) {
          setStatus("notAvailable");
          return;
        }
        updateRef.current = recheck;
        target = recheck;
      } catch (err) {
        const msg = String(err);
        setError(msg);
        setStatus("error");
        toast.error(t("updater.checkFailed", { error: msg }));
        return;
      }
    }

    setStatus("downloading");
    setProgressText("0 MB");
    setProgressPct(null);
    setError(null);
    let total: number | null = null;
    let downloaded = 0;
    try {
      await target.downloadAndInstall((event: DownloadEvent) => {
        if (event.event === "Started") {
          total = event.data?.contentLength ?? null;
          setProgressPct(total ? 0 : null);
          setProgressText(total ? `0 / ${fmtMB(total)}` : "0 MB");
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          if (total) {
            const pct = Math.min(100, Math.round((downloaded / total) * 100));
            setProgressPct(pct);
            setProgressText(`${fmtMB(downloaded)} / ${fmtMB(total)}`);
          } else {
            setProgressText(fmtMB(downloaded));
          }
        } else if (event.event === "Finished") {
          setProgressPct(100);
        }
      });
      setStatus("ready");
      toast.success(t("updater.installed"));
    } catch (err) {
      const msg = String(err);
      setError(msg);
      setStatus("error");
      toast.error(t("updater.installFailed", { error: msg }));
    }
  }, [t]);

  return (
    <div className="space-y-4 text-sm">
      <div className="flex items-center justify-between rounded-md border bg-muted/30 px-3 py-2">
        <div>
          <p className="text-xs text-muted-foreground">{t("updater.currentVersion")}</p>
          <p className="font-mono text-sm">{current || "—"}</p>
        </div>
        <button
          onClick={() => void check()}
          disabled={status === "checking" || status === "downloading"}
          className={cn(
            "inline-flex h-9 items-center gap-2 rounded-md border bg-background px-3 text-xs hover:bg-accent disabled:opacity-50",
          )}
        >
          <RefreshCw
            className={cn(
              "h-3.5 w-3.5",
              (status === "checking" || status === "downloading") && "animate-spin",
            )}
          />
          {t("updater.checkNow")}
        </button>
      </div>

      <div className="rounded-md border px-3 py-2 text-xs text-muted-foreground">
        <p>
          {t("updater.source")}:{" "}
          <a
            className="text-primary underline"
            href="https://github.com/Echoqili/ssh-echo/releases"
            target="_blank"
            rel="noreferrer"
          >
            GitHub Releases
          </a>
        </p>
        <p className="mt-1">{t("updater.hint")}</p>
      </div>

      {status === "checking" && (
        <div className="flex items-center gap-2 rounded-md border bg-background px-3 py-2 text-xs">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
          {t("updater.checking")}
        </div>
      )}

      {status === "notAvailable" && (
        <div className="flex items-center gap-2 rounded-md border bg-green-50 px-3 py-2 text-xs text-green-700 dark:bg-green-500/10 dark:text-green-400">
          <CheckCircle2 className="h-3.5 w-3.5" />
          {t("updater.isLatest", { version: current })}
        </div>
      )}

      {status === "available" && release && (
        <div className="space-y-3 rounded-md border bg-amber-50 p-3 text-xs dark:bg-amber-500/10">
          <div className="flex items-center gap-2 font-medium text-amber-700 dark:text-amber-400">
            <AlertTriangle className="h-3.5 w-3.5" />
            {t("updater.foundNew", { version: release.version })}
            {release.date && <span className="text-[10px] text-muted-foreground">({release.date})</span>}
          </div>
          {release.body && (
            <pre className="max-h-32 overflow-auto whitespace-pre-wrap rounded bg-background/70 p-2 text-[11px] text-foreground/80">
              {release.body}
            </pre>
          )}
          <button
            onClick={() => void downloadAndInstall()}
            className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-3 text-xs text-primary-foreground hover:bg-primary/90"
          >
            <Download className="h-3.5 w-3.5" />
            {t("updater.downloadInstall")}
          </button>
        </div>
      )}

      {status === "downloading" && (
        <div className="space-y-2 rounded-md border bg-background p-3 text-xs">
          <div className="flex items-center justify-between">
            <span>{t("updater.downloading")}…</span>
            <span className="font-mono">
              {progressPct !== null ? `${progressPct}% · ` : ""}
              {progressText}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full bg-primary transition-all"
              style={{ width: progressPct !== null ? `${progressPct}%` : "30%" }}
            />
          </div>
        </div>
      )}

      {status === "ready" && (
        <div className="space-y-2 rounded-md border bg-green-50 px-3 py-2 text-xs text-green-700 dark:bg-green-500/10 dark:text-green-400">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-3.5 w-3.5" />
            {t("updater.restartRequired")}
          </div>
          <button
            onClick={() => void relaunch()}
            className="inline-flex h-8 items-center gap-2 rounded-md bg-green-600 px-3 text-xs text-white hover:bg-green-700 dark:bg-green-500 dark:hover:bg-green-600"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {t("updater.restartNow")}
          </button>
        </div>
      )}

      {status === "error" && error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive">
          <p className="font-medium">{t("updater.errorTitle")}</p>
          <p className="mt-1 break-all font-mono text-[11px] opacity-80">{error}</p>
        </div>
      )}
    </div>
  );
}
