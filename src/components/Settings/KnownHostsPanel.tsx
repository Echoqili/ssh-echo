import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { RefreshCw, Trash2, Loader2, ShieldCheck } from "lucide-react";
import { sshApi, type KnownHost } from "@/lib/tauri";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

/** 已知主机管理面板（嵌入 SettingsPage security 区） */
export function KnownHostsPanel() {
  const { t } = useTranslation();
  const [hosts, setHosts] = useState<KnownHost[]>([]);
  const [loading, setLoading] = useState(true);
  const [removing, setRemoving] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await sshApi.listKnownHosts();
      list.sort((a, b) => a.host.localeCompare(b.host) || a.port - b.port);
      setHosts(list);
    } catch (err) {
      toast.error(t("settings.knownHostsLoadFailed"), { description: String(err) });
      setHosts([]);
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRemove = async (host: KnownHost) => {
    const key = `${host.host}:${host.port}`;
    if (
      !window.confirm(
        t("settings.knownHostsRemoveConfirm", { host: host.host, port: host.port }),
      )
    ) {
      return;
    }
    setRemoving(key);
    try {
      await sshApi.removeKnownHost(host.host, host.port);
      toast.success(t("settings.knownHostsRemoved", { host: host.host, port: host.port }));
      setHosts((prev) =>
        prev.filter((h) => !(h.host === host.host && h.port === host.port)),
      );
    } catch {
      // 错误已由底层 API 自动 toast
    } finally {
      setRemoving(null);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <p className="flex-1 text-xs text-muted-foreground">
          {t("settings.knownHostsHint")}
        </p>
        <button
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded border bg-background px-2 text-xs hover:bg-accent disabled:opacity-50"
          title={t("settings.knownHostsRefresh")}
        >
          {loading ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <RefreshCw className="h-3 w-3" />
          )}
          {loading ? t("settings.knownHostsRefreshing") : t("settings.knownHostsRefresh")}
        </button>
      </div>

      {loading && hosts.length === 0 ? (
        <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {t("common.loading")}
        </div>
      ) : hosts.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded border border-dashed py-8 text-xs text-muted-foreground">
          <ShieldCheck className="h-6 w-6 opacity-50" />
          {t("settings.knownHostsEmpty")}
        </div>
      ) : (
        <div className="overflow-hidden rounded-md border">
          <table className="w-full text-xs">
            <thead className="bg-muted/40 text-left text-muted-foreground">
              <tr>
                <th className="px-2 py-1.5 font-medium">
                  {t("settings.knownHostsHost")}
                </th>
                <th className="px-2 py-1.5 font-medium">
                  {t("settings.knownHostsKeyType")}
                </th>
                <th className="px-2 py-1.5 font-medium">
                  {t("settings.knownHostsFingerprint")}
                </th>
                <th className="px-2 py-1.5 font-medium">
                  {t("settings.knownHostsAddedAt")}
                </th>
                <th className="w-12 px-2 py-1.5" />
              </tr>
            </thead>
            <tbody>
              {hosts.map((h) => {
                const key = `${h.host}:${h.port}`;
                const isRemoving = removing === key;
                return (
                  <tr
                    key={key}
                    className="border-t border-border/50 hover:bg-accent/30"
                  >
                    <td className="px-2 py-1.5 font-mono">
                      <span className="text-foreground">{h.host}</span>
                      <span className="text-muted-foreground">:{h.port}</span>
                    </td>
                    <td className="px-2 py-1.5 font-mono text-muted-foreground">
                      {h.keyType}
                    </td>
                    <td
                      className="max-w-[220px] truncate px-2 py-1.5 font-mono text-muted-foreground"
                      title={h.fingerprintSha256}
                    >
                      {h.fingerprintSha256}
                    </td>
                    <td className="px-2 py-1.5 tabular-nums text-muted-foreground">
                      {formatAddedAt(h.addedAt)}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      <button
                        onClick={() => void handleRemove(h)}
                        disabled={isRemoving}
                        className={cn(
                          "inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-destructive/20 hover:text-destructive disabled:opacity-40",
                        )}
                        title={t("settings.knownHostsRemove")}
                        aria-label={t("settings.knownHostsRemove")}
                      >
                        {isRemoving ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Trash2 className="h-3 w-3" />
                        )}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function formatAddedAt(unixSec: number): string {
  if (!unixSec) return "-";
  const d = new Date(unixSec * 1000);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hour = String(d.getHours()).padStart(2, "0");
  const minute = String(d.getMinutes()).padStart(2, "0");
  return `${year}-${month}-${day} ${hour}:${minute}`;
}
