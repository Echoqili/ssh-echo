import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, FolderSearch, Database, Server, Terminal, Network, X, CheckCircle2, AlertTriangle } from "lucide-react";
import { sshApi, type ImportResult, type SshConnectConfig } from "@/lib/tauri";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

type Source = "auto" | "dbeaver" | "datagrip" | "mobaxterm" | "winscp";

interface Props {
  /** 已存在连接的 (host, port, user) 去重键集合，避免重复导入 */
  existingKeys?: Set<string>;
  onClose: () => void;
  onApply: (configs: SshConnectConfig[]) => void;
}

/** 多源连接导入对话框：扫描 DBeaver / DataGrip / 自动检测 */
export function ImportMultiSourceDialog({ existingKeys, onClose, onApply }: Props) {
  const { t } = useTranslation();
  const [scanning, setScanning] = useState<Source | null>(null);
  const [results, setResults] = useState<ImportResult[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [applied, setApplied] = useState(false);

  /** 执行扫描 */
  const doScan = async (source: Source) => {
    setScanning(source);
    setResults([]);
    setSelected(new Set());
    try {
      let list: ImportResult[];
      if (source === "auto") {
        list = await sshApi.autoImport();
      } else if (source === "dbeaver") {
        const r = await sshApi.importDbeaver();
        list = r ? [r] : [];
      } else if (source === "mobaxterm") {
        const r = await sshApi.importMobaxterm();
        list = r ? [r] : [];
      } else {
        const r = await sshApi.importWinscp();
        list = r ? [r] : [];
      }

      // 过滤：去重（已存在连接 + 已扫描结果内部去重）
      const seen = new Set(existingKeys ?? []);
      const deduped: ImportResult[] = list.map((r) => ({
        ...r,
        hosts: r.hosts.filter((h) => {
          const key = `${h.host}:${h.port}:${h.user}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        }),
      }));
      setResults(deduped);

      const totalHosts = deduped.reduce((acc, r) => acc + r.hosts.length, 0);
      if (totalHosts === 0) {
        toast.info(t("settings.importResultNoHosts"));
      } else {
        // 默认全部选中
        const allKeys = new Set<string>();
        for (const r of deduped) {
          for (const h of r.hosts) {
            allKeys.add(`${h.host}:${h.port}:${h.user}`);
          }
        }
        setSelected(allKeys);
      }
    } catch (err) {
      toast.error(t("settings.importResultScanFailed", { error: String(err) }));
    } finally {
      setScanning(null);
    }
  };

  /** 应用选中的连接 */
  const handleApply = () => {
    const picked: SshConnectConfig[] = [];
    for (const r of results) {
      for (const h of r.hosts) {
        if (selected.has(`${h.host}:${h.port}:${h.user}`)) {
          picked.push(h);
        }
      }
    }
    onApply(picked);
    setApplied(true);
    toast.success(t("settings.importResultAdded", { count: picked.length }));
    // 短暂延迟后关闭，让用户看到反馈
    setTimeout(() => onClose(), 800);
  };

  const toggleSelect = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const totalHosts = results.reduce((acc, r) => acc + r.hosts.length, 0);
  const totalErrors = results.reduce((acc, r) => acc + r.errors.length, 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
      onClick={(e) => {
        if (e.target === e.currentTarget && !scanning) onClose();
      }}
    >
      <div className="flex max-h-[85vh] w-[640px] flex-col overflow-hidden rounded-lg border bg-card shadow-2xl">
        {/* Header */}
        <div className="flex items-center gap-2 border-b px-4 py-3">
          <FolderSearch className="h-4 w-4 text-primary" />
          <h2 className="flex-1 text-sm font-semibold">
            {t("settings.importMultiSource")}
          </h2>
          <button
            onClick={onClose}
            disabled={scanning !== null}
            className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent disabled:opacity-40"
            aria-label="close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4">
          <p className="mb-3 text-xs text-muted-foreground">
            {t("settings.importMultiSourceHint")}
          </p>

          {/* 扫描按钮组 */}
          <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-3">
            <ScanButton
              active={scanning === "auto"}
              disabled={scanning !== null}
              icon={FolderSearch}
              label={t("settings.importAutoScan")}
              onClick={() => void doScan("auto")}
            />
            <ScanButton
              active={scanning === "dbeaver"}
              disabled={scanning !== null}
              icon={Database}
              label={t("settings.importFromDbeaver")}
              onClick={() => void doScan("dbeaver")}
            />
            <ScanButton
              active={scanning === "datagrip"}
              disabled={scanning !== null}
              icon={Server}
              label={t("settings.importFromDatagrip")}
              onClick={() => void doScan("datagrip")}
            />
            <ScanButton
              active={scanning === "mobaxterm"}
              disabled={scanning !== null}
              icon={Terminal}
              label={t("settings.importFromMobaxterm")}
              onClick={() => void doScan("mobaxterm")}
            />
            <ScanButton
              active={scanning === "winscp"}
              disabled={scanning !== null}
              icon={Network}
              label={t("settings.importFromWinscp")}
              onClick={() => void doScan("winscp")}
            />
          </div>

          {/* 结果区 */}
          {scanning && (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {t("settings.importScanning")}
            </div>
          )}

          {!scanning && results.length > 0 && (
            <div className="space-y-3">
              {/* 结果汇总 */}
              <div className="flex items-center gap-3 rounded border bg-muted/30 px-3 py-2 text-xs">
                <span className="flex items-center gap-1">
                  <CheckCircle2 className="h-3.5 w-3.5 text-green-500" />
                  {t("settings.importResultFound", { count: totalHosts })}
                </span>
                {totalErrors > 0 && (
                  <span className="flex items-center gap-1 text-amber-600">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    {t("settings.importResultErrors")}: {totalErrors}
                  </span>
                )}
                {selected.size > 0 && (
                  <span className="ml-auto text-muted-foreground">
                    {selected.size} / {totalHosts}
                  </span>
                )}
              </div>

              {/* 各来源分组 */}
              {results.map((r, idx) => (
                <div key={idx} className="rounded border">
                  <div className="flex items-center gap-2 border-b bg-card/40 px-3 py-1.5 text-xs font-medium">
                    <span>{sourceLabel(r.source, t)}</span>
                    <span className="text-muted-foreground">
                      ({r.hosts.length})
                    </span>
                    {r.errors.length > 0 && (
                      <span className="ml-auto text-amber-600" title={r.errors.join("\n")}>
                        ⚠ {r.errors.length}
                      </span>
                    )}
                  </div>
                  {r.hosts.length === 0 ? (
                    <div className="px-3 py-2 text-[11px] text-muted-foreground">
                      {t("settings.importResultNoHosts")}
                    </div>
                  ) : (
                    <ul className="divide-y">
                      {r.hosts.map((h) => {
                        const key = `${h.host}:${h.port}:${h.user}`;
                        const checked = selected.has(key);
                        return (
                          <li key={key}>
                            <label
                              className={cn(
                                "flex cursor-pointer items-center gap-2 px-3 py-1.5 text-xs transition-colors hover:bg-accent/50",
                                checked && "bg-accent/30",
                              )}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleSelect(key)}
                                className="h-3.5 w-3.5 accent-primary"
                              />
                              <span className="min-w-0 flex-1 truncate font-medium">
                                {h.name}
                              </span>
                              <span className="shrink-0 font-mono text-muted-foreground">
                                {h.user}@{h.host}:{h.port}
                              </span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        {results.length > 0 && (
          <div className="flex items-center justify-end gap-2 border-t px-4 py-2">
            <button
              onClick={onClose}
              disabled={scanning !== null || applied}
              className="h-8 rounded border bg-background px-3 text-xs hover:bg-accent disabled:opacity-40"
            >
              {t("common.cancel")}
            </button>
            <button
              onClick={handleApply}
              disabled={selected.size === 0 || scanning !== null || applied}
              className="inline-flex h-8 items-center gap-1 rounded bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-40"
            >
              {applied ? (
                <>
                  <CheckCircle2 className="h-3 w-3" />
                  {t("common.success")}
                </>
              ) : (
                <>
                  {t("settings.importResultAdded", { count: selected.size })}
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function ScanButton({
  active,
  disabled,
  icon: Icon,
  label,
  onClick,
}: {
  active: boolean;
  disabled: boolean;
  icon: typeof Database;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex h-16 flex-col items-center justify-center gap-1.5 rounded-md border text-xs transition-colors",
        "hover:bg-accent disabled:opacity-50",
        active && "border-primary bg-primary/5",
      )}
    >
      {active ? (
        <Loader2 className="h-4 w-4 animate-spin text-primary" />
      ) : (
        <Icon className="h-4 w-4 text-muted-foreground" />
      )}
      <span>{label}</span>
    </button>
  );
}

function sourceLabel(
  source: ImportResult["source"],
  t: (key: string) => string,
): string {
  const map: Record<ImportResult["source"], string> = {
    "ssh-config": t("settings.sourceSshConfig"),
    dbeaver: t("settings.sourceDbeaver"),
    datagrip: t("settings.sourceDatagrip"),
    mobaxterm: t("settings.sourceMobaxterm"),
    winscp: t("settings.sourceWinscp"),
  };
  return map[source] ?? source;
}
