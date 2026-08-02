import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { open } from "@tauri-apps/plugin-dialog";
import {
  ArrowLeft,
  Check,
  Copy,
  KeyRound,
  Loader2,
  Lock,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { Link } from "react-router-dom";
import { useSshKeyStore } from "@/stores/sshKeyStore";
import { sshKeyApi, type SshKey } from "@/lib/tauri";
import { cn } from "@/lib/utils";

/**
 * SSH 密钥管理页
 *
 * 设计（引用模式）：
 * - 仅记录已存在私钥文件的元数据（路径+指纹+公钥文本），不复制/加密私钥本体
 * - 与连接表单兼容：连接时仍按 path 加载私钥
 * - passphrase 不落盘，仅导入/测试时临时使用
 *
 * 参考：SnippetPage / AuditPage 的页面骨架
 */
export function SshKeysPage() {
  const { t } = useTranslation();
  const { keys, loaded, loading, list, import: importKey, remove } = useSshKeyStore();

  const [query, setQuery] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [detailKey, setDetailKey] = useState<SshKey | null>(null);

  useEffect(() => {
    if (!loaded) void list();
  }, [loaded, list]);

  const filtered = query.trim()
    ? keys.filter(
        (k) =>
          k.name.toLowerCase().includes(query.toLowerCase()) ||
          k.keyType.toLowerCase().includes(query.toLowerCase()) ||
          k.fingerprint.toLowerCase().includes(query.toLowerCase()) ||
          k.path.toLowerCase().includes(query.toLowerCase()),
      )
    : keys;

  const handleDelete = async (key: SshKey) => {
    if (!confirm(t("sshKeys.deleteConfirm", { name: key.name }))) return;
    try {
      await remove(key.id);
      toast.success(t("sshKeys.deleted"));
      if (detailKey?.id === key.id) setDetailKey(null);
    } catch {
      /* toast 已由 invokeToast 触发 */
    }
  };

  const handleCopyPublicKey = async (key: SshKey) => {
    try {
      await navigator.clipboard.writeText(key.publicKey);
      toast.success(t("sshKeys.copied"));
    } catch {
      toast.error(t("common.error"));
    }
  };

  return (
    <div className="flex h-full flex-col bg-background">
      {/* 顶部工具栏 */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b bg-card/50 px-4">
        <div className="flex items-center gap-2">
          <Link
            to="/"
            className="flex h-8 w-8 items-center justify-center rounded text-muted-foreground hover:bg-accent"
            aria-label={t("common.back")}
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <KeyRound className="h-4 w-4 text-primary" />
          <h1 className="text-sm font-medium">{t("sshKeys.title")}</h1>
          <span className="text-xs text-muted-foreground">({keys.length})</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("sshKeys.search")}
              className="h-8 w-48 rounded-md border border-input bg-background pl-7 pr-2 text-xs outline-none focus:border-primary"
            />
          </div>
          <button
            onClick={() => setDialogOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90"
          >
            <Plus className="h-3.5 w-3.5" />
            {t("sshKeys.import")}
          </button>
        </div>
      </header>

      {/* 主内容 */}
      <div className="flex-1 overflow-y-auto p-4">
        {loading && !loaded ? (
          <div className="flex h-32 items-center justify-center text-muted-foreground">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            {t("common.loading")}
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            hasKeys={keys.length > 0}
            onImport={() => setDialogOpen(true)}
          />
        ) : (
          <div className="mx-auto max-w-4xl overflow-hidden rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">{t("sshKeys.name")}</th>
                  <th className="px-3 py-2 text-left font-medium">{t("sshKeys.type")}</th>
                  <th className="px-3 py-2 text-left font-medium">{t("sshKeys.fingerprint")}</th>
                  <th className="px-3 py-2 text-left font-medium">{t("sshKeys.path")}</th>
                  <th className="px-3 py-2 text-right font-medium">{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {filtered.map((key) => (
                  <tr
                    key={key.id}
                    className="cursor-pointer hover:bg-accent/30"
                    onClick={() => setDetailKey(key)}
                  >
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium">{key.name}</span>
                        {key.hasPassphrase && (
                          <Lock
                            className="h-3 w-3 text-amber-500"
                            aria-label={t("sshKeys.encrypted")}
                          />
                        )}
                      </div>
                      {key.comment && (
                        <div className="text-xs text-muted-foreground">{key.comment}</div>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <span className="inline-flex items-center rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">
                        {key.keyType}
                        {key.bits ? `·${key.bits}` : ""}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {truncateFp(key.fingerprint)}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {truncatePath(key.path)}
                      </span>
                    </td>
                    <td
                      className="px-3 py-2 text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex justify-end gap-1">
                        <button
                          onClick={() => handleCopyPublicKey(key)}
                          className="rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                          title={t("sshKeys.copyPublicKey")}
                          aria-label={t("sshKeys.copyPublicKey")}
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => void handleDelete(key)}
                          className="rounded p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          title={t("common.delete")}
                          aria-label={t("common.delete")}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 导入对话框 */}
      {dialogOpen && (
        <ImportDialog
          onClose={() => setDialogOpen(false)}
          onImported={(key) => {
            setDialogOpen(false);
            toast.success(t("sshKeys.imported", { name: key.name }));
          }}
          importFn={importKey}
        />
      )}

      {/* 详情抽屉 */}
      {detailKey && (
        <DetailDrawer
          sshKey={detailKey}
          onClose={() => setDetailKey(null)}
          onCopyPublicKey={handleCopyPublicKey}
        />
      )}
    </div>
  );
}

/** 空状态 */
function EmptyState({ hasKeys, onImport }: { hasKeys: boolean; onImport: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex h-full flex-col items-center justify-center text-center">
      <KeyRound className="mb-3 h-12 w-12 text-muted-foreground/40" />
      <p className="text-sm text-muted-foreground">
        {hasKeys ? t("sshKeys.noMatching") : t("sshKeys.empty")}
      </p>
      {!hasKeys && (
        <button
          onClick={onImport}
          className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90"
        >
          <Plus className="h-3.5 w-3.5" />
          {t("sshKeys.importFirst")}
        </button>
      )}
    </div>
  );
}

/** 导入对话框 */
function ImportDialog({
  onClose,
  onImported,
  importFn,
}: {
  onClose: () => void;
  onImported: (key: SshKey) => void;
  importFn: (name: string, path: string, passphrase?: string) => Promise<SshKey>;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [usePassphrase, setUsePassphrase] = useState(false);
  const [testing, setTesting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [testResult, setTestResult] = useState<"idle" | "success" | "error">("idle");
  const [testMsg, setTestMsg] = useState("");

  const canSubmit = name.trim() && path.trim() && !importing;

  const pickFile = async () => {
    try {
      const selected = await open({
        title: t("sshKeys.selectKeyFile"),
        multiple: false,
        directory: false,
      });
      if (typeof selected === "string" && selected) {
        setPath(selected);
        // 自动填充名称（若空）
        if (!name.trim()) {
          const base = selected.split(/[\\/]/).pop() ?? "";
          setName(base);
        }
      }
    } catch {
      /* 用户取消 */
    }
  };

  const handleTest = async () => {
    if (!path.trim()) return;
    setTesting(true);
    setTestResult("idle");
    setTestMsg("");
    try {
      const info = await sshKeyApi.test(path.trim(), usePassphrase ? passphrase || undefined : undefined);
      setTestResult("success");
      setTestMsg(`${info.keyType} · ${truncateFp(info.fingerprint)}`);
    } catch (err) {
      setTestResult("error");
      setTestMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setImporting(true);
    try {
      const key = await importFn(
        name.trim(),
        path.trim(),
        usePassphrase ? passphrase || undefined : undefined,
      );
      onImported(key);
    } catch {
      /* toast 已触发 */
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" role="dialog">
      <div className="w-[480px] max-w-[90vw] rounded-lg border bg-card shadow-lg">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <h2 className="text-sm font-medium">{t("sshKeys.importTitle")}</h2>
          <button
            onClick={onClose}
            className="rounded p-1 text-muted-foreground hover:bg-accent"
            aria-label={t("common.close")}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-3 p-4">
          {/* 路径 */}
          <div>
            <label className="mb-1 block text-xs text-muted-foreground">
              {t("sshKeys.pathLabel")}
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={path}
                onChange={(e) => {
                  setPath(e.target.value);
                  setTestResult("idle");
                }}
                placeholder="~/.ssh/id_ed25519"
                className="flex h-9 flex-1 rounded-md border border-input bg-background px-3 font-mono text-xs outline-none focus:border-primary"
              />
              <button
                onClick={pickFile}
                className="inline-flex h-9 shrink-0 items-center rounded-md border bg-background px-3 text-xs hover:bg-accent"
              >
                {t("sshKeys.browse")}
              </button>
            </div>
          </div>

          {/* 名称 */}
          <div>
            <label className="mb-1 block text-xs text-muted-foreground">
              {t("sshKeys.nameLabel")}
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("sshKeys.namePlaceholder")}
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
            />
          </div>

          {/* Passphrase */}
          <div>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={usePassphrase}
                onChange={(e) => setUsePassphrase(e.target.checked)}
                className="h-3.5 w-3.5"
              />
              {t("sshKeys.usePassphrase")}
            </label>
            {usePassphrase && (
              <input
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder={t("sshKeys.passphrasePlaceholder")}
                className="mt-1.5 flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
              />
            )}
            <p className="mt-1 text-[11px] text-muted-foreground">
              {t("sshKeys.passphraseHint")}
            </p>
          </div>

          {/* 测试结果 */}
          {testResult !== "idle" && (
            <div
              className={cn(
                "flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-xs",
                testResult === "success"
                  ? "border-green-500/30 bg-green-500/5 text-green-700 dark:text-green-400"
                  : "border-destructive/30 bg-destructive/5 text-destructive",
              )}
            >
              {testResult === "success" ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <X className="h-3.5 w-3.5" />
              )}
              <span className="font-mono">{testMsg}</span>
            </div>
          )}
        </div>
        <div className="flex items-center justify-between gap-2 border-t px-4 py-3">
          <button
            onClick={handleTest}
            disabled={!path.trim() || testing}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border bg-background px-3 text-xs hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
            {t("sshKeys.test")}
          </button>
          <div className="flex gap-2">
            <button
              onClick={onClose}
              className="inline-flex h-9 items-center rounded-md border bg-background px-3 text-xs hover:bg-accent"
            >
              {t("common.cancel")}
            </button>
            <button
              onClick={handleSubmit}
              disabled={!canSubmit}
              className="inline-flex h-9 items-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {importing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {t("sshKeys.import")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** 详情抽屉 */
function DetailDrawer({
  sshKey,
  onClose,
  onCopyPublicKey,
}: {
  sshKey: SshKey;
  onClose: () => void;
  onCopyPublicKey: (key: SshKey) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40" role="dialog">
      <div
        className="h-full w-[420px] max-w-[90vw] overflow-y-auto border-l bg-card shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b px-4 py-3">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-medium">{sshKey.name}</h2>
          </div>
          <button
            onClick={onClose}
            className="rounded p-1 text-muted-foreground hover:bg-accent"
            aria-label={t("common.close")}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-4 p-4">
          <Field label={t("sshKeys.type")}>
            <span className="font-mono text-xs">
              {sshKey.keyType}
              {sshKey.bits ? ` · ${sshKey.bits} bits` : ""}
            </span>
          </Field>
          <Field label={t("sshKeys.fingerprint")}>
            <span className="break-all font-mono text-[11px] text-muted-foreground">
              {sshKey.fingerprint}
            </span>
          </Field>
          <Field label={t("sshKeys.path")}>
            <span className="break-all font-mono text-[11px] text-muted-foreground">
              {sshKey.path}
            </span>
          </Field>
          {sshKey.comment && (
            <Field label={t("sshKeys.comment")}>
              <span className="text-xs">{sshKey.comment}</span>
            </Field>
          )}
          <Field label={t("sshKeys.encrypted")}>
            <span className={cn("text-xs", sshKey.hasPassphrase ? "text-amber-600" : "text-muted-foreground")}>
              {sshKey.hasPassphrase ? t("common.yes") : t("common.no")}
            </span>
          </Field>
          <Field label={t("sshKeys.addedAt")}>
            <span className="text-xs text-muted-foreground">
              {new Date(sshKey.addedAt * 1000).toLocaleString()}
            </span>
          </Field>
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="text-xs text-muted-foreground">{t("sshKeys.publicKey")}</label>
              <button
                onClick={() => onCopyPublicKey(sshKey)}
                className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
              >
                <Copy className="h-3 w-3" />
                {t("sshKeys.copyPublicKey")}
              </button>
            </div>
            <pre className="max-h-40 overflow-auto rounded-md bg-muted/50 p-2 text-[11px] leading-relaxed">
              {sshKey.publicKey}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1 text-xs text-muted-foreground">{label}</div>
      <div>{children}</div>
    </div>
  );
}

function truncateFp(fp: string): string {
  // SHA256:base64... → 取前 24 字符
  return fp.length > 24 ? `${fp.slice(0, 24)}…` : fp;
}

function truncatePath(p: string): string {
  if (p.length <= 40) return p;
  const parts = p.split(/[\\/]/);
  if (parts.length <= 2) return p;
  return `…/${parts.slice(-2).join("/")}`;
}
