import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Plus,
  Server,
  Clock,
  FolderOpen,
  Sparkles,
  Zap,
  Shield,
  Bot,
  Terminal as TerminalIcon,
  Database as DatabaseIcon,
  Container,
  Trash2,
} from "lucide-react";
import { useSessionStore, type Session } from "@/stores/sessionStore";
import { sshApi, type SshConnectConfig } from "@/lib/tauri";
import { uuid } from "@/lib/utils";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/Skeleton/Skeleton";

/**
 * 首页 - 极简风格
 *
 * 设计理念（对比竞品优化）：
 * - 不同于 Xshell：开源免费，跨平台，无广告
 * - 不同于 electerm：体积小 10 倍，启动快 5 倍
 * - 不同于 Tabby：无 Electron 包袱，原生体验
 */
export function HomePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { sessions, addSession, removeSession } = useSessionStore();
  const [open, setOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [loading, setLoading] = useState(true);

  // 首次加载 Skeleton 展示（store 同步读取，短延迟让用户感知加载态）
  useEffect(() => {
    const t = setTimeout(() => setLoading(false), 600);
    return () => clearTimeout(t);
  }, []);

  // 表单状态
  const [form, setForm] = useState<SshConnectConfig>({
    name: "",
    host: "",
    port: 22,
    user: "",
    auth_method: "password",
    password: "",
  });

  const handleConnect = async () => {
    if (!form.host || !form.user || !form.name) {
      toast.error("请填写连接名、主机和用户名");
      return;
    }
    try {
      const sessionId = await sshApi.connect(form);
      const session: Session = {
        id: sessionId,
        name: form.name || `${form.user}@${form.host}`,
        host: form.host,
        port: form.port,
        username: form.user,
        authMethod: form.auth_method,
        status: "connected",
        createdAt: Date.now(),
        lastActiveAt: Date.now(),
      };
      addSession(session);
      setOpen(false);
      toast.success(`已连接到 ${form.host}`);
      navigate(`/terminal/${sessionId}`);
    } catch (e) {
      toast.error(`连接失败: ${e}`);
    }
  };

  const handleImport = async () => {
    setImporting(true);
    try {
      const hosts = await sshApi.importFromConfig();
      for (const h of hosts) {
        addSession({
          id: uuid(),
          name: h.name,
          host: h.host,
          port: h.port,
          username: h.user,
          authMethod: h.identityFile ? "publickey" : "password",
          status: "disconnected",
          createdAt: Date.now(),
        });
      }
      toast.success(`已导入 ${hosts.length} 个主机`);
    } catch (e) {
      toast.error(`导入失败: ${e}`);
    } finally {
      setImporting(false);
    }
  };

  const recent = [...sessions]
    .sort((a, b) => (b.lastActiveAt ?? 0) - (a.lastActiveAt ?? 0))
    .slice(0, 6);

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl space-y-10 p-8">
        {/* Hero */}
        <section className="space-y-3 pt-6 text-center">
          <div className="mx-auto inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs text-muted-foreground">
            <Sparkles className="h-3 w-3" />
            <span>SSH ECHO v0.1.0 · MIT License</span>
          </div>
          <h1 className="bg-gradient-to-br from-foreground to-muted-foreground bg-clip-text text-5xl font-bold tracking-tight text-transparent">
            {t("home.title")}
          </h1>
          <p className="mx-auto max-w-xl text-base text-muted-foreground">
            {t("home.subtitle")}
          </p>
        </section>

        {/* Actions */}
        <section className="flex flex-wrap items-center justify-center gap-3">
          <button
            onClick={() => setOpen(true)}
            className="inline-flex h-10 items-center gap-2 rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            <Plus className="h-4 w-4" />
            {t("home.newConnection")}
          </button>
          <button
            onClick={handleImport}
            disabled={importing}
            className="inline-flex h-10 items-center gap-2 rounded-md border bg-background px-5 text-sm font-medium transition-colors hover:bg-accent disabled:opacity-50"
          >
            <FolderOpen className="h-4 w-4" />
            {importing ? "导入中..." : t("home.importFromSshConfig")}
          </button>
        </section>

        {/* Features */}
        <section className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <Feature
            icon={<Zap className="h-5 w-5 text-yellow-500" />}
            title={t("home.features.lightweight.title")}
            desc={t("home.features.lightweight.desc")}
            tag="8 MB"
          />
          <Feature
            icon={<Shield className="h-5 w-5 text-green-500" />}
            title={t("home.features.secure.title")}
            desc={t("home.features.secure.desc")}
            tag="Zero Trust"
          />
          <Feature
            icon={<Bot className="h-5 w-5 text-blue-500" />}
            title={t("home.features.mcp.title")}
            desc={t("home.features.mcp.desc")}
            tag="MCP"
          />
        </section>

        {/* Recent */}
        <section className="space-y-3">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Clock className="h-4 w-4 text-muted-foreground" />
            <span>{t("home.recentConnections")}</span>
            <span className="text-muted-foreground">({recent.length})</span>
          </div>
          {loading ? (
            <div
              className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3"
              role="list"
              aria-label="加载中"
            >
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} variant="card" />
              ))}
            </div>
          ) : recent.length === 0 ? (
            <EmptyState />
          ) : (
            <div
              className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3"
              role="list"
              aria-label="最近会话"
            >
              {recent.map((s) => (
                <SessionCard
                  key={s.id}
                  session={s}
                  onOpen={(path) => navigate(path)}
                  onRemove={() => {
                    if (confirm(`删除「${s.name}」?`)) removeSession(s.id);
                  }}
                />
              ))}
            </div>
          )}
        </section>
      </div>

      {/* 新建连接对话框（自定义轻量） */}
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-[460px] rounded-lg border bg-card p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 space-y-1">
              <h2 className="text-lg font-semibold">{t("home.newConnection")}</h2>
              <p className="text-xs text-muted-foreground">
                支持密码、公钥、Agent 认证
              </p>
            </div>
            <div className="grid gap-3">
              <div className="space-y-1.5">
                <label htmlFor="name" className="text-xs font-medium">
                  连接名
                </label>
                <input
                  id="name"
                  placeholder="我的服务器"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2 space-y-1.5">
                  <label htmlFor="host" className="text-xs font-medium">
                    主机
                  </label>
                  <input
                    id="host"
                    placeholder="192.168.1.1 或 example.com"
                    value={form.host}
                    onChange={(e) => setForm({ ...form, host: e.target.value })}
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="port" className="text-xs font-medium">
                    端口
                  </label>
                  <input
                    id="port"
                    type="number"
                    value={form.port}
                    onChange={(e) =>
                      setForm({ ...form, port: parseInt(e.target.value) || 22 })
                    }
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="user" className="text-xs font-medium">
                  用户名
                </label>
                <input
                  id="user"
                  placeholder="root"
                  value={form.user}
                    onChange={(e) => setForm({ ...form, user: e.target.value })}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="auth" className="text-xs font-medium">
                  认证方式
                </label>
                <select
                  id="auth"
                  value={form.auth_method}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      auth_method: e.target.value as SshConnectConfig["auth_method"],
                    })
                  }
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
                >
                  <option value="password">密码</option>
                  <option value="publickey">私钥</option>
                  <option value="agent">SSH Agent</option>
                </select>
              </div>
              {form.auth_method === "password" && (
                <div className="space-y-1.5">
                  <label htmlFor="pwd" className="text-xs font-medium">
                    密码
                  </label>
                  <input
                    id="pwd"
                    type="password"
                    value={form.password ?? ""}
                    onChange={(e) =>
                      setForm({ ...form, password: e.target.value })
                    }
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
                  />
                </div>
              )}
              {form.auth_method === "publickey" && (
                <div className="space-y-1.5">
                  <label htmlFor="key" className="text-xs font-medium">
                    私钥路径
                  </label>
                  <input
                    id="key"
                    placeholder="~/.ssh/id_ed25519"
                    value={form.identity_file ?? ""}
                    onChange={(e) =>
                      setForm({ ...form, identity_file: e.target.value })
                    }
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
                  />
                </div>
              )}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => setOpen(false)}
                className="inline-flex h-9 items-center rounded-md border px-4 text-sm transition-colors hover:bg-accent"
              >
                取消
              </button>
              <button
                onClick={handleConnect}
                className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
              >
                连接
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Feature({
  icon,
  title,
  desc,
  tag,
}: {
  icon: React.ReactNode;
  title: string;
  desc: string;
  tag: string;
}) {
  return (
    <div className="group relative overflow-hidden rounded-lg border bg-card p-4">
      <div className="mb-2 flex items-center justify-between">
        {icon}
        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
          {tag}
        </span>
      </div>
      <div className="text-sm font-medium">{title}</div>
      <div className="mt-0.5 text-xs text-muted-foreground">{desc}</div>
    </div>
  );
}

/**
 * SSH 会话卡片 - 一键四开（终端/SFTP/DB/Docker）
 */
function SessionCard({
  session: s,
  onOpen,
  onRemove,
}: {
  session: Session;
  onOpen: (path: string) => void;
  onRemove: () => void;
}) {
  return (
    <div className="group rounded-lg border bg-card p-3 transition-colors hover:border-primary/50">
      <button
        onClick={() => onOpen(`/terminal/${s.id}`)}
        className="flex w-full items-center gap-3 text-left"
      >
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-muted">
          <Server className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{s.name}</div>
          <div className="truncate text-xs text-muted-foreground">
            {s.username}@{s.host}:{s.port}
          </div>
        </div>
      </button>
      {/* 四个动作按钮 */}
      <div className="mt-2 flex items-center gap-1">
        <ActionBtn
          icon={<TerminalIcon className="h-3 w-3" />}
          label="终端"
          onClick={() => onOpen(`/terminal/${s.id}`)}
          ariaLabel={`打开 ${s.name} 的终端`}
        />
        <ActionBtn
          icon={<FolderOpen className="h-3 w-3" />}
          label="SFTP"
          onClick={() => onOpen(`/sftp/${s.id}`)}
          ariaLabel={`打开 ${s.name} 的 SFTP`}
        />
        <ActionBtn
          icon={<DatabaseIcon className="h-3 w-3" />}
          label="数据库"
          onClick={() => onOpen(`/database`)}
          ariaLabel={`打开 ${s.name} 的数据库`}
        />
        <ActionBtn
          icon={<Container className="h-3 w-3" />}
          label="容器"
          onClick={() => onOpen(`/docker/${s.id}`)}
          ariaLabel={`打开 ${s.name} 的容器`}
        />
        <div className="flex-1" />
        <button
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-destructive/20 hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`删除会话 ${s.name}`}
          title="删除"
        >
          <Trash2 className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}

function ActionBtn({
  icon,
  label,
  onClick,
  ariaLabel,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  ariaLabel?: string;
}) {
  return (
    <button
      onClick={onClick}
      aria-label={ariaLabel ?? label}
      className={cn(
        "flex h-6 items-center gap-1 rounded border bg-background px-1.5 text-[10px]",
        "text-muted-foreground transition-colors hover:border-primary/50 hover:bg-accent hover:text-foreground",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      )}
    >
      {icon}
      {label}
    </button>
  );
}

function EmptyState() {
  const { t } = useTranslation();
  return (
    <div className="rounded-lg border border-dashed bg-card/50 p-8 text-center">
      <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-muted">
        <Server className="h-5 w-5 text-muted-foreground" />
      </div>
      <p className="text-sm text-muted-foreground">{t("home.noConnections")}</p>
    </div>
  );
}
