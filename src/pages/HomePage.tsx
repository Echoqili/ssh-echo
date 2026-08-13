import { useState, useEffect, useMemo } from "react";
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
  Lock,
  Save,
  Search,
  Pencil,
  Key,
  Download,
  Upload,
  Folder,
  ChevronRight,
  ChevronDown,
  Star,
  FolderPlus,
  FolderSearch,
} from "lucide-react";
import { useSessionStore, type Session } from "@/stores/sessionStore";
import { useConnectionStore } from "@/stores/connectionStore";
import { useGroupStore } from "@/stores/groupStore";
import { sshApi, friendlySshError, type SshConnectConfig, type SavedConnection } from "@/lib/tauri";
import { uuid } from "@/lib/utils";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/Skeleton/Skeleton";
import { save as saveDialog, open as openDialog } from "@tauri-apps/plugin-dialog";
import { ImportMultiSourceDialog } from "@/components/Home/ImportMultiSourceDialog";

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
  const {
    connections,
    loaded,
    masterPassword: storeMasterPassword,
    rememberMasterPassword,
    load,
    save,
    add,
    update,
    remove,
    search,
    changeMasterPassword,
    exportTo,
    importFrom,
    setRememberMasterPassword,
  } = useConnectionStore();
  const { groups: connectionGroups, add: addGroup, toggleCollapse } = useGroupStore();
  const [dialog, setDialog] = useState<"closed" | "create" | "edit">("closed");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [multiImportOpen, setMultiImportOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [connectingId, setConnectingId] = useState<string | null>(null);

  // 主密码解锁
  const [masterPasswordInput, setMasterPasswordInput] = useState("");
  const [showUnlock, setShowUnlock] = useState(false);
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [changePasswordForm, setChangePasswordForm] = useState({
    oldPassword: "",
    newPassword: "",
    confirmPassword: "",
  });

  // 搜索
  const [searchQuery, setSearchQuery] = useState("");
  const filteredConnections = search(searchQuery);

  // 首次加载：尝试自动解锁，否则显示解锁对话框
  useEffect(() => {
    const init = async () => {
      const has = await useConnectionStore.getState().hasStore();
      if (has && !loaded) {
        const autoUnlocked = await useConnectionStore.getState().tryAutoUnlock();
        if (!autoUnlocked) {
          setShowUnlock(true);
        }
      }
      setTimeout(() => setLoading(false), 600);
    };
    init();
  }, [loaded]);

  // 表单状态
  const [form, setForm] = useState<SshConnectConfig>({
    name: "",
    host: "",
    port: 22,
    user: "",
    auth_method: "password",
    password: "",
  });
  const [tagsInput, setTagsInput] = useState("");
  const [groupIdInput, setGroupIdInput] = useState<string | null>(null);
  const [favoriteInput, setFavoriteInput] = useState(false);
  const [saveConnection, setSaveConnection] = useState(true);

  const toSshConfig = (input: SavedConnection | SshConnectConfig): SshConnectConfig => {
    if ("auth_method" in input) return input;
    return {
      name: input.name,
      host: input.host,
      port: input.port,
      user: input.user,
      auth_method: input.authMethod,
      password: input.password,
      identity_file: input.identityFile,
    };
  };

  const resetForm = () => {
    setForm({
      name: "",
      host: "",
      port: 22,
      user: "",
      auth_method: "password",
      password: "",
      identity_file: undefined,
    });
    setTagsInput("");
    setGroupIdInput(null);
    setFavoriteInput(false);
    setSaveConnection(true);
    setEditingId(null);
  };

  const openCreateDialog = () => {
    resetForm();
    setDialog("create");
  };

  const openEditDialog = (conn: SavedConnection) => {
    setForm(toSshConfig(conn));
    setTagsInput(conn.tags?.join(", ") ?? "");
    setGroupIdInput(conn.groupId ?? null);
    setFavoriteInput(conn.favorite ?? false);
    setEditingId(conn.id);
    setDialog("edit");
  };

  const closeDialog = () => {
    setDialog("closed");
    resetForm();
  };

  const handleSaveConnection = async () => {
    if (!form.host || !form.user || !form.name) {
      toast.error(t("home.fillRequired"));
      return;
    }

    const tags = tagsInput
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);

    if (dialog === "edit" && editingId) {
      if (!storeMasterPassword) {
        toast.error(t("home.unlockFirst"));
        return;
      }
      update(editingId, {
        name: form.name,
        host: form.host,
        port: form.port,
        user: form.user,
        authMethod: form.auth_method as SavedConnection["authMethod"],
        password: form.auth_method === "password" ? form.password : undefined,
        identityFile: form.auth_method === "publickey" ? form.identity_file : undefined,
        tags,
        groupId: groupIdInput,
        favorite: favoriteInput,
      });
      await save(storeMasterPassword);
      toast.success(t("home.connectionUpdated"));
      closeDialog();
      return;
    }

    // 创建连接
    setConnecting(true);
    try {
      toast.info(t("home.connectingTo", { host: form.host }));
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

      // 连接建立后异步同步远端 shell 命令到自动补全引擎（best-effort，不阻塞连接流程）
      void sshApi.syncRemoteCommands(sessionId).catch(() => {});

      if (saveConnection && storeMasterPassword) {
        const saved: SavedConnection = {
          id: uuid(),
          name: form.name,
          host: form.host,
          port: form.port,
          user: form.user,
          authMethod: form.auth_method as SavedConnection["authMethod"],
          password: form.auth_method === "password" ? form.password : undefined,
          identityFile: form.auth_method === "publickey" ? form.identity_file : undefined,
          tags,
          groupId: groupIdInput,
          favorite: favoriteInput,
        };
        add(saved);
        await save(storeMasterPassword);
      }

      closeDialog();
      toast.success(t("home.connectedTo", { host: form.host }));
      navigate(`/terminal/${sessionId}`);
    } catch (err) {
      const message = friendlySshError(err);
      toast.error(t("home.connectionFailed", { host: form.host, error: message }));
    } finally {
      setConnecting(false);
    }
  };

  const handleToggleFavorite = async (conn: SavedConnection) => {
    if (!storeMasterPassword) {
      toast.error(t("home.unlockFirst"));
      return;
    }
    update(conn.id, { favorite: !conn.favorite });
    await save(storeMasterPassword);
  };

  const handleNewGroup = () => {
    const name = prompt(t("home.groupName"));
    if (name?.trim()) {
      addGroup(name.trim());
      toast.success(t("home.groupCreated"));
    }
  };

  const groupedConnections = useMemo(() => {
    const list = filteredConnections;
    const favorites = list.filter((c) => c.favorite);
    const ungrouped = list.filter((c) => !c.favorite && !c.groupId);
    const grouped = connectionGroups
      .map((g) => ({
        group: g,
        items: list.filter((c) => !c.favorite && c.groupId === g.id),
      }))
      .filter((g) => g.items.length > 0);
    return { favorites, ungrouped, grouped };
  }, [filteredConnections, connectionGroups]);

  const handleConnect = async (conn: SavedConnection) => {
    setConnectingId(conn.id);
    try {
      toast.info(t("home.connectingTo", { host: conn.host }));
      const sessionId = await sshApi.connect(toSshConfig(conn));
      const session: Session = {
        id: sessionId,
        name: conn.name || `${conn.user}@${conn.host}`,
        host: conn.host,
        port: conn.port,
        username: conn.user,
        authMethod: conn.authMethod,
        status: "connected",
        createdAt: Date.now(),
        lastActiveAt: Date.now(),
      };
      addSession(session);
      // 连接建立后异步同步远端 shell 命令到自动补全引擎（best-effort，不阻塞连接流程）
      void sshApi.syncRemoteCommands(sessionId).catch(() => {});
      toast.success(t("home.connectedTo", { host: conn.host }));
      navigate(`/terminal/${sessionId}`);
    } catch (err) {
      const message = friendlySshError(err);
      toast.error(t("home.connectionFailed", { host: conn.host, error: message }));
    } finally {
      setConnectingId(null);
    }
  };

  const handleUnlock = async () => {
    if (!masterPasswordInput) return;
    try {
      await load(masterPasswordInput);
      setShowUnlock(false);
      toast.success(t("home.vaultUnlocked"));
    } catch {
      // 错误已由底层 API 自动 toast
    }
  };

  const handleToggleRemember = async (checked: boolean) => {
    await setRememberMasterPassword(checked);
  };

  const handleChangePassword = async () => {
    const { oldPassword, newPassword, confirmPassword } = changePasswordForm;
    if (!oldPassword || !newPassword) {
      toast.error(t("home.enterOldAndNewPassword"));
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error(t("home.passwordMismatch"));
      return;
    }
    try {
      await changeMasterPassword(oldPassword, newPassword);
      setShowChangePassword(false);
      setChangePasswordForm({ oldPassword: "", newPassword: "", confirmPassword: "" });
    } catch {
      // 错误已由底层 API 自动 toast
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
      toast.success(t("home.importedHosts", { count: hosts.length }));
    } catch {
      // 错误已由底层 API 自动 toast
    } finally {
      setImporting(false);
    }
  };

  /** 多源导入：把扫描结果中的连接添加到 store */
  const handleMultiImportApply = (configs: SshConnectConfig[]) => {
    for (const h of configs) {
      addSession({
        id: uuid(),
        name: h.name,
        host: h.host,
        port: h.port,
        username: h.user,
        authMethod: h.identity_file ? "publickey" : "password",
        status: "disconnected",
        createdAt: Date.now(),
      });
    }
  };

  /** 计算已存在连接的去重键，供多源导入过滤使用 */
  const existingKeys = useMemo(() => {
    const set = new Set<string>();
    for (const c of connections) {
      set.add(`${c.host}:${c.port}:${c.user}`);
    }
    return set;
  }, [connections]);

  const handleExport = async () => {
    if (!storeMasterPassword) {
      toast.error("请先解锁连接库");
      return;
    }
    try {
      const filePath = await saveDialog({
        title: t("home.exportTooltip"),
        defaultPath: `ssh-echo-connections-${Date.now()}.json`,
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (!filePath) return;
      await exportTo(storeMasterPassword, filePath);
    } catch {
      // 错误已由底层 API 自动 toast
    }
  };

  const handleImportEncrypted = async () => {
    if (!storeMasterPassword) {
      toast.error("请先解锁连接库");
      return;
    }
    try {
      const filePath = await openDialog({
        title: t("home.importTooltip"),
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (!filePath || Array.isArray(filePath)) return;
      const mode = confirm(t("home.importModeConfirm"))
        ? "replace"
        : "merge";
      await importFrom(storeMasterPassword, filePath, mode);
    } catch {
      // 错误已由底层 API 自动 toast
    }
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl space-y-10 p-8">
        {/* Hero */}
        <section className="space-y-3 pt-6 text-center">
          <div className="mx-auto inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs text-muted-foreground">
            <Sparkles className="h-3 w-3" />
            <span>SSH ECHO v{import.meta.env.VITE_APP_VERSION} · MIT License</span>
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
            onClick={openCreateDialog}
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
            {importing ? t("home.importing") : t("home.importFromSshConfig")}
          </button>
          <button
            onClick={() => setMultiImportOpen(true)}
            className="inline-flex h-10 items-center gap-2 rounded-md border bg-background px-5 text-sm font-medium transition-colors hover:bg-accent"
            title={t("settings.importMultiSourceHint")}
          >
            <FolderSearch className="h-4 w-4" />
            {t("settings.importMultiSource")}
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

        {/* Saved Connections */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm font-medium">
              <Server className="h-4 w-4 text-muted-foreground" />
              <span>{t("home.savedConnections")}</span>
              <span className="text-muted-foreground">({filteredConnections.length})</span>
            </div>
            <div className="flex items-center gap-2">
              {loaded && (
                <button
                  onClick={() => void handleImportEncrypted()}
                  className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs hover:bg-accent"
                  title={t("home.importTooltip")}
                >
                  <Upload className="h-3 w-3" />
                  {t("home.import")}
                </button>
              )}
              {connections.length > 0 && (
                <>
                  <button
                    onClick={handleNewGroup}
                    className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs hover:bg-accent"
                    title={t("home.newGroup")}
                  >
                    <FolderPlus className="h-3 w-3" />
                    {t("home.newGroup")}
                  </button>
                  <button
                    onClick={() => void handleExport()}
                    className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs hover:bg-accent"
                    title={t("home.exportTooltip")}
                  >
                    <Download className="h-3 w-3" />
                    {t("home.export")}
                  </button>
                  <button
                    onClick={() => setShowChangePassword(true)}
                    className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs hover:bg-accent"
                    title={t("home.changeMasterPassword")}
                  >
                    <Key className="h-3 w-3" />
                    {t("home.changeMasterPassword")}
                  </button>
                </>
              )}
            </div>
          </div>

          {loaded && connections.length > 0 && (
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                placeholder={t("home.searchPlaceholder")}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-8 w-full rounded-md border bg-background pl-8 pr-3 text-xs outline-none focus:border-primary"
              />
            </div>
          )}

          {loading ? (
            <div
              className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3"
              role="list"
              aria-label="Loading"
            >
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} variant="card" />
              ))}
            </div>
          ) : filteredConnections.length === 0 ? (
            <EmptyState message={connections.length === 0 ? t("home.noSavedConnectionsEmpty") : t("home.noMatchingConnections")} />
          ) : (
            <div className="space-y-4">
              {/* 收藏 */}
              {groupedConnections.favorites.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <Star className="h-3.5 w-3.5 text-yellow-500" />
                    {t("home.favorites")}
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {groupedConnections.favorites.map((conn) => (
                      <ConnectionCard
                        key={conn.id}
                        connection={conn}
                        isConnecting={connectingId === conn.id}
                        onConnect={() => void handleConnect(conn)}
                        onEdit={() => openEditDialog(conn)}
                        onRemove={() => {
                          if (confirm(t("home.deleteConfirm", { name: conn.name }))) remove(conn.id);
                        }}
                        onToggleFavorite={() => void handleToggleFavorite(conn)}
                      />
                    ))}
                  </div>
                </div>
              )}

              {/* 分组 */}
              {groupedConnections.grouped.map(({ group, items }) => {
                const collapsed = group.collapsed;
                return (
                  <div key={group.id} className="space-y-2">
                    <button
                      onClick={() => toggleCollapse(group.id)}
                      className="flex w-full items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                    >
                      {collapsed ? (
                        <ChevronRight className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                      <Folder className="h-3.5 w-3.5" />
                      {group.name}
                      <span className="text-muted-foreground/60">({items.length})</span>
                    </button>
                    {!collapsed && (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {items.map((conn) => (
                          <ConnectionCard
                            key={conn.id}
                            connection={conn}
                            isConnecting={connectingId === conn.id}
                            onConnect={() => void handleConnect(conn)}
                            onEdit={() => openEditDialog(conn)}
                            onRemove={() => {
                              if (confirm(t("home.deleteConfirm", { name: conn.name }))) remove(conn.id);
                            }}
                            onToggleFavorite={() => void handleToggleFavorite(conn)}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}

              {/* 未分组 */}
              {groupedConnections.ungrouped.length > 0 && (
                <div className="space-y-2">
                  {groupedConnections.favorites.length > 0 || groupedConnections.grouped.length > 0 ? (
                    <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      <Server className="h-3.5 w-3.5" />
                      {t("home.ungrouped")}
                    </div>
                  ) : null}
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {groupedConnections.ungrouped.map((conn) => (
                      <ConnectionCard
                        key={conn.id}
                        connection={conn}
                        isConnecting={connectingId === conn.id}
                        onConnect={() => void handleConnect(conn)}
                        onEdit={() => openEditDialog(conn)}
                        onRemove={() => {
                          if (confirm(t("home.deleteConfirm", { name: conn.name }))) remove(conn.id);
                        }}
                        onToggleFavorite={() => void handleToggleFavorite(conn)}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Active Sessions */}
        {sessions.length > 0 && (
          <section className="space-y-3">
            <div className="flex items-center gap-2 text-sm font-medium">
              <Clock className="h-4 w-4 text-muted-foreground" />
              <span>{t("home.activeSessions")}</span>
              <span className="text-muted-foreground">({sessions.length})</span>
            </div>
            <div
              className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3"
              role="list"
              aria-label={t("home.activeSessions")}
            >
              {sessions.map((s) => (
                <SessionCard
                  key={s.id}
                  session={s}
                  onOpen={() => navigate(`/terminal/${s.id}`)}
                  onRemove={() => {
                    if (confirm(t("home.deleteSession", { name: s.name }))) removeSession(s.id);
                  }}
                />
              ))}
            </div>
          </section>
        )}
      </div>

      {/* 解锁对话框 */}
      {showUnlock && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setShowUnlock(false)}
        >
          <div
            className="w-full max-w-[360px] rounded-lg border bg-card p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center gap-2">
              <Lock className="h-5 w-5 text-primary" />
              <h2 className="text-lg font-semibold">{t("home.unlockVault")}</h2>
            </div>
            <p className="mb-3 text-xs text-muted-foreground">
              {t("home.unlockDescription")}
            </p>
            <input
              type="password"
              placeholder={t("home.masterPassword")}
              value={masterPasswordInput}
              onChange={(e) => setMasterPasswordInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleUnlock()}
              className="mb-3 flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
            />
            <label className="mb-4 flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={rememberMasterPassword}
                onChange={(e) => void handleToggleRemember(e.target.checked)}
                className="h-4 w-4 rounded border-muted"
              />
              {t("home.rememberMasterPassword")}
            </label>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowUnlock(false)}
                className="inline-flex h-9 items-center rounded-md border px-4 text-sm transition-colors hover:bg-accent"
              >
                {t("home.skip")}
              </button>
              <button
                onClick={handleUnlock}
                className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
              >
                {t("home.unlock")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 修改主密码对话框 */}
      {showChangePassword && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setShowChangePassword(false)}
        >
          <div
            className="w-full max-w-[360px] rounded-lg border bg-card p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center gap-2">
              <Key className="h-5 w-5 text-primary" />
              <h2 className="text-lg font-semibold">{t("home.changeMasterPassword")}</h2>
            </div>
            <div className="grid gap-3">
              <input
                type="password"
                placeholder={t("home.oldPassword")}
                value={changePasswordForm.oldPassword}
                onChange={(e) =>
                  setChangePasswordForm({
                    ...changePasswordForm,
                    oldPassword: e.target.value,
                  })
                }
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
              />
              <input
                type="password"
                placeholder={t("home.newPassword")}
                value={changePasswordForm.newPassword}
                onChange={(e) =>
                  setChangePasswordForm({
                    ...changePasswordForm,
                    newPassword: e.target.value,
                  })
                }
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
              />
              <input
                type="password"
                placeholder={t("home.confirmPassword")}
                value={changePasswordForm.confirmPassword}
                onChange={(e) =>
                  setChangePasswordForm({
                    ...changePasswordForm,
                    confirmPassword: e.target.value,
                  })
                }
                onKeyDown={(e) => e.key === "Enter" && void handleChangePassword()}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => setShowChangePassword(false)}
                className="inline-flex h-9 items-center rounded-md border px-4 text-sm transition-colors hover:bg-accent"
              >
                {t("home.cancel")}
              </button>
              <button
                onClick={() => void handleChangePassword()}
                disabled={
                  !changePasswordForm.oldPassword ||
                  !changePasswordForm.newPassword ||
                  changePasswordForm.newPassword !== changePasswordForm.confirmPassword
                }
                className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
              >
                {t("home.confirmChange")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 多源连接导入对话框（DBeaver / DataGrip / 自动扫描） */}
      {multiImportOpen && (
        <ImportMultiSourceDialog
          existingKeys={existingKeys}
          onClose={() => setMultiImportOpen(false)}
          onApply={handleMultiImportApply}
        />
      )}

      {/* 新建/编辑连接对话框（自定义轻量） */}
      {dialog !== "closed" && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={closeDialog}
        >
          <div
            className="w-full max-w-[460px] rounded-lg border bg-card p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 space-y-1">
              <h2 className="text-lg font-semibold">
                {dialog === "edit" ? t("home.editConnection") : t("home.newConnection")}
              </h2>
              <p className="text-xs text-muted-foreground">
                {t("home.authHint")}
              </p>
            </div>
            <div className="grid gap-3">
              <div className="space-y-1.5">
                <label htmlFor="name" className="text-xs font-medium">
                  {t("home.connectionName")}
                </label>
                <input
                  id="name"
                  placeholder={t("home.connectionNamePlaceholder")}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2 space-y-1.5">
                  <label htmlFor="host" className="text-xs font-medium">
                    {t("home.host")}
                  </label>
                  <input
                    id="host"
                    placeholder={t("home.hostPlaceholder")}
                    value={form.host}
                    onChange={(e) => setForm({ ...form, host: e.target.value })}
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="port" className="text-xs font-medium">
                    {t("home.port")}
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
                  {t("home.username")}
                </label>
                <input
                  id="user"
                  placeholder={t("home.usernamePlaceholder")}
                  value={form.user}
                    onChange={(e) => setForm({ ...form, user: e.target.value })}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="auth" className="text-xs font-medium">
                  {t("home.authMethod")}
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
                  <option value="password">{t("home.authPassword")}</option>
                  <option value="publickey">{t("home.authPublickey")}</option>
                  <option value="agent">SSH Agent</option>
                </select>
              </div>
              {form.auth_method === "password" && (
                <div className="space-y-1.5">
                  <label htmlFor="pwd" className="text-xs font-medium">
                    {t("home.authPassword")}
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
                    {t("home.privateKeyPath")}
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
              <div className="space-y-1.5">
                <label htmlFor="tags" className="text-xs font-medium">
                  {t("home.tagsLabel")}
                </label>
                <input
                  id="tags"
                  placeholder={t("home.tagsPlaceholder")}
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1.5">
                  <label htmlFor="group" className="text-xs font-medium">
                    {t("home.group")}
                  </label>
                  <select
                    id="group"
                    value={groupIdInput ?? ""}
                    onChange={(e) => setGroupIdInput(e.target.value || null)}
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
                  >
                    <option value="">{t("home.noGroup")}</option>
                    {connectionGroups.map((g) => (
                      <option key={g.id} value={g.id}>{g.name}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium">{t("home.favorite")}</label>
                  <button
                    type="button"
                    onClick={() => setFavoriteInput(!favoriteInput)}
                    className={cn(
                      "flex h-9 w-full items-center gap-2 rounded-md border px-3 text-sm transition-colors",
                      favoriteInput ? "border-yellow-500/50 bg-yellow-500/5" : "hover:bg-accent"
                    )}
                  >
                    <Star className={cn("h-3.5 w-3.5", favoriteInput ? "fill-yellow-500 text-yellow-500" : "text-muted-foreground")} />
                    {favoriteInput ? t("home.favorited") : t("home.notFavorited")}
                  </button>
                </div>
              </div>
            </div>

            {dialog === "create" && (
              <div className="mt-4 space-y-3 rounded-md border bg-muted/30 p-3">
                <div className="flex items-center gap-2">
                  <input
                    id="save"
                    type="checkbox"
                    checked={saveConnection}
                    onChange={(e) => setSaveConnection(e.target.checked)}
                    className="h-4 w-4 rounded border-muted"
                  />
                  <label htmlFor="save" className="flex items-center gap-1 text-xs">
                    <Save className="h-3 w-3" />
                    {t("home.saveToVault")}
                  </label>
                </div>
                {saveConnection && (
                  <div className="space-y-1.5">
                    <label htmlFor="master" className="text-xs font-medium">
                      {t("home.masterPasswordEncrypt")}
                    </label>
                    <input
                      id="master"
                      type="password"
                      placeholder={t("home.masterPasswordPlaceholder")}
                      value={masterPasswordInput}
                      onChange={(e) => setMasterPasswordInput(e.target.value)}
                      className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
                    />
                    <p className="text-[10px] text-muted-foreground">
                      {t("home.masterPasswordHint")}
                    </p>
                  </div>
                )}
              </div>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={closeDialog}
                className="inline-flex h-9 items-center rounded-md border px-4 text-sm transition-colors hover:bg-accent"
              >
                {t("home.cancel")}
              </button>
              <button
                onClick={() => void handleSaveConnection()}
                disabled={
                  connecting ||
                  (dialog === "create" && saveConnection && !masterPasswordInput)
                }
                className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
              >
                {dialog === "edit"
                  ? t("home.save")
                  : connecting
                    ? t("home.connecting")
                    : t("home.connect")}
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
  onOpen: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (
    <div className="group rounded-lg border bg-card p-3 transition-colors hover:border-primary/50">
      <button
        onClick={onOpen}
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
          label={t("home.terminal")}
          onClick={() => navigate(`/terminal/${s.id}`)}
          ariaLabel={`${t("home.terminal")} ${s.name}`}
        />
        <ActionBtn
          icon={<FolderOpen className="h-3 w-3" />}
          label="SFTP"
          onClick={() => navigate(`/sftp/${s.id}`)}
          ariaLabel={`SFTP ${s.name}`}
        />
        <ActionBtn
          icon={<DatabaseIcon className="h-3 w-3" />}
          label={t("home.database")}
          onClick={() => navigate(`/database`)}
          ariaLabel={`${t("home.database")} ${s.name}`}
        />
        <ActionBtn
          icon={<Container className="h-3 w-3" />}
          label={t("home.docker")}
          onClick={() => navigate(`/docker/${s.id}`)}
          ariaLabel={`${t("home.docker")} ${s.name}`}
        />
        <div className="flex-1" />
        <button
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-destructive/20 hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`${t("home.delete")} ${s.name}`}
          title={t("home.delete")}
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

function EmptyState({ message }: { message: string }) {
  return (
    <div className="rounded-lg border border-dashed bg-card/50 p-8 text-center">
      <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-muted">
        <Server className="h-5 w-5 text-muted-foreground" />
      </div>
      <p className="text-sm text-muted-foreground">{message}</p>
    </div>
  );
}

/**
 * 已保存连接卡片
 */
function ConnectionCard({
  connection: c,
  isConnecting,
  onConnect,
  onEdit,
  onRemove,
  onToggleFavorite,
}: {
  connection: SavedConnection;
  isConnecting?: boolean;
  onConnect: () => void;
  onEdit: () => void;
  onRemove: () => void;
  onToggleFavorite?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className={cn("group rounded-lg border bg-card p-3 transition-colors", isConnecting ? "border-primary/50" : "hover:border-primary/50")}>
      <button
        onClick={onConnect}
        disabled={isConnecting}
        className="flex w-full items-center gap-3 text-left disabled:opacity-50"
      >
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-muted">
          <Server className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <span className="truncate text-sm font-medium">{c.name}</span>
            {c.favorite && (
              <Star className="h-3 w-3 shrink-0 fill-yellow-500 text-yellow-500" />
            )}
          </div>
          <div className="truncate text-xs text-muted-foreground">
            {c.user}@{c.host}:{c.port}
          </div>
        </div>
      </button>
      {c.tags && c.tags.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {c.tags.map((tag) => (
            <span
              key={tag}
              className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground"
            >
              {tag}
            </span>
          ))}
        </div>
      )}
      <div className="mt-2 flex items-center gap-1">
        <ActionBtn
          icon={<TerminalIcon className={cn("h-3 w-3", isConnecting && "animate-pulse")} />}
          label={isConnecting ? t("home.connecting") : t("home.connect")}
          onClick={onConnect}
          ariaLabel={`${isConnecting ? t("home.connecting") : t("home.connect")} ${c.name}`}
        />
        <div className="flex-1" />
        {onToggleFavorite && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onToggleFavorite();
            }}
            className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={`${t("home.favorite")} ${c.name}`}
            title={t("home.favorite")}
          >
            <Star className={cn("h-3 w-3", c.favorite ? "fill-yellow-500 text-yellow-500" : "")} />
          </button>
        )}
        <button
          onClick={(e) => {
            e.stopPropagation();
            onEdit();
          }}
          className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`${t("home.edit")} ${c.name}`}
          title={t("home.edit")}
        >
          <Pencil className="h-3 w-3" />
        </button>
        <button
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-destructive/20 hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`${t("home.delete")} ${c.name}`}
          title={t("home.delete")}
        >
          <Trash2 className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}
