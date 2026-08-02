import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import {
  Code2,
  Copy,
  Pencil,
  Plus,
  Search,
  Tag,
  Trash2,
  X,
  TerminalSquare,
} from "lucide-react";
import { useSnippetStore, type Snippet } from "@/stores/snippetStore";
import { useSessionStore } from "@/stores/sessionStore";
import { cn } from "@/lib/utils";

/**
 * Snippet 管理页
 *
 * 三栏布局：
 * - 顶部：标题 + 新建按钮 + 搜索框
 * - 左侧：标签筛选
 * - 主区域：Snippet 卡片网格
 */
export function SnippetPage() {
  const { t } = useTranslation();
  const { snippets, add, update, remove, search } = useSnippetStore();
  const { sessions } = useSessionStore();
  const navigate = useNavigate();

  const [query, setQuery] = useState("");
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const connectedCount = sessions.filter((s) => s.status === "connected").length;

  // 聚合所有 tags
  const allTags = useMemo(() => {
    const set = new Set<string>();
    snippets.forEach((s) => s.tags.forEach((tag) => set.add(tag)));
    return Array.from(set).sort();
  }, [snippets]);

  // 过滤后的列表：先按搜索词，再按标签
  const filtered = useMemo(() => {
    let list = query.trim() ? search(query) : snippets;
    if (activeTag) {
      list = list.filter((s) => s.tags.includes(activeTag));
    }
    return list;
  }, [query, activeTag, snippets, search]);

  const handleOpenNew = () => {
    setEditingId(null);
    setDialogOpen(true);
  };

  const handleOpenEdit = (snippet: Snippet) => {
    setEditingId(snippet.id);
    setDialogOpen(true);
  };

  const handleDelete = (snippet: Snippet) => {
    if (!confirm(t("snippets.confirmDelete"))) return;
    remove(snippet.id);
    toast.success(t("common.success"));
  };

  const handleCopy = async (snippet: Snippet) => {
    try {
      await navigator.clipboard.writeText(snippet.command);
      toast.success(t("common.success"));
    } catch {
      toast.error(t("common.error"));
    }
  };

  // P3-F：Snippet → 批量执行联动
  const handleRunOnBatch = (snippet: Snippet) => {
    if (connectedCount === 0) {
      toast.warning(t("snippets.batchNoConnected"));
      return;
    }
    navigate("/batch", {
      state: { command: snippet.command, snippetName: snippet.name },
    });
  };

  return (
    <div className="flex h-full flex-col bg-background">
      {/* 顶部工具栏 */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b bg-card/50 px-4">
        <div className="flex items-center gap-2">
          <Code2 className="h-4 w-4 text-primary" />
          <h1 className="text-sm font-semibold">{t("snippets.title")}</h1>
          <span className="hidden text-xs text-muted-foreground sm:inline">
            {t("snippets.subtitle")}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("snippets.search")}
              className="h-8 w-48 rounded-md border bg-background pl-8 pr-3 text-xs outline-none focus:border-primary sm:w-64"
            />
          </div>
          <button
            onClick={handleOpenNew}
            className="inline-flex h-8 items-center gap-1 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            <Plus className="h-3.5 w-3.5" />
            {t("snippets.new")}
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* 左侧标签筛选 */}
        <aside className="w-48 shrink-0 overflow-y-auto border-r bg-card/30 p-2">
          <div className="mb-2 flex items-center gap-1.5 px-2 text-[11px] font-medium uppercase text-muted-foreground">
            <Tag className="h-3 w-3" />
            {t("home.tags")}
          </div>
          <button
            onClick={() => setActiveTag(null)}
            className={cn(
              "mb-0.5 flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs transition-colors",
              activeTag === null
                ? "bg-accent text-accent-foreground"
                : "hover:bg-accent/50",
            )}
          >
            <span>{t("common.all")}</span>
            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
              {snippets.length}
            </span>
          </button>
          {allTags.map((tag) => {
            const count = snippets.filter((s) => s.tags.includes(tag)).length;
            return (
              <button
                key={tag}
                onClick={() => setActiveTag(tag === activeTag ? null : tag)}
                className={cn(
                  "mb-0.5 flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs transition-colors",
                  activeTag === tag
                    ? "bg-accent text-accent-foreground"
                    : "hover:bg-accent/50",
                )}
              >
                <span className="truncate">
                  <span className="text-muted-foreground">#</span>
                  {tag}
                </span>
                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                  {count}
                </span>
              </button>
            );
          })}
          {allTags.length === 0 && (
            <p className="px-2 py-1.5 text-[11px] text-muted-foreground">
              {t("common.empty")}
            </p>
          )}
        </aside>

        {/* 主区域：卡片网格 */}
        <main className="min-h-0 flex-1 overflow-auto p-4">
          {filtered.length === 0 ? (
            <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
              {t("snippets.empty")}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {filtered.map((snippet) => (
                <SnippetCard
                  key={snippet.id}
                  snippet={snippet}
                  onEdit={() => handleOpenEdit(snippet)}
                  onDelete={() => handleDelete(snippet)}
                  onCopy={() => handleCopy(snippet)}
                  onRunOnBatch={() => handleRunOnBatch(snippet)}
                  connectedCount={connectedCount}
                />
              ))}
            </div>
          )}
        </main>
      </div>

      {/* 新建/编辑对话框 */}
      {dialogOpen && (
        <SnippetDialog
          snippet={editingId ? snippets.find((s) => s.id === editingId) ?? null : null}
          onClose={() => setDialogOpen(false)}
          onSave={(data) => {
            if (editingId) {
              update(editingId, data);
              toast.success(t("common.success"));
            } else {
              add(data);
              toast.success(t("common.success"));
            }
            setDialogOpen(false);
          }}
        />
      )}
    </div>
  );
}

/** Snippet 卡片 */
function SnippetCard({
  snippet,
  onEdit,
  onDelete,
  onCopy,
  onRunOnBatch,
  connectedCount,
}: {
  snippet: Snippet;
  onEdit: () => void;
  onDelete: () => void;
  onCopy: () => void;
  onRunOnBatch: () => void;
  connectedCount: number;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-2 rounded-lg border bg-card p-3 transition-shadow hover:shadow-md">
      <div className="flex items-start justify-between gap-2">
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">
          {snippet.name}
        </h3>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            onClick={onCopy}
            className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            title={t("common.copy")}
          >
            <Copy className="h-3.5 w-3.5" />
          </button>
          {/* P3-F：Snippet → 批量执行按钮 */}
          <button
            onClick={onRunOnBatch}
            className={cn(
              "flex h-6 w-6 items-center justify-center rounded transition-colors",
              connectedCount === 0
                ? "text-muted-foreground/50 hover:bg-accent hover:text-muted-foreground"
                : "text-primary hover:bg-primary/10",
            )}
            title={t("snippets.runOnBatch")}
          >
            <TerminalSquare className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={onEdit}
            className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            title={t("snippets.edit")}
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={onDelete}
            className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
            title={t("snippets.delete")}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <pre className="max-h-32 overflow-auto rounded-md bg-muted/40 p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all">
        {snippet.command}
      </pre>

      {snippet.description && (
        <p className="line-clamp-2 text-[11px] text-muted-foreground">
          {snippet.description}
        </p>
      )}

      {snippet.tags.length > 0 && (
        <div className="mt-auto flex flex-wrap gap-1 pt-1">
          {snippet.tags.map((tag) => (
            <span
              key={tag}
              className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary"
            >
              #{tag}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** 新建/编辑对话框 */
function SnippetDialog({
  snippet,
  onClose,
  onSave,
}: {
  snippet: Snippet | null;
  onClose: () => void;
  onSave: (data: { name: string; command: string; description?: string; tags: string[] }) => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(snippet?.name ?? "");
  const [command, setCommand] = useState(snippet?.command ?? "");
  const [description, setDescription] = useState(snippet?.description ?? "");
  const [tagsInput, setTagsInput] = useState(snippet?.tags.join(", ") ?? "");

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    const trimmedCommand = command.trim();
    if (!trimmedName || !trimmedCommand) {
      toast.error(t("common.error"));
      return;
    }
    const tags = tagsInput
      .split(",")
      .map((tag) => tag.trim())
      .filter(Boolean);
    onSave({
      name: trimmedName,
      command: trimmedCommand,
      description: description.trim() || undefined,
      tags,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-lg border bg-card p-4 shadow-lg"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold">
            {snippet ? t("snippets.edit") : t("snippets.new")}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">
              {t("snippets.name")}
            </label>
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
              placeholder={t("snippets.name")}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">
              {t("snippets.command")}
            </label>
            <textarea
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              rows={5}
              className="flex w-full rounded-md border border-input bg-background p-3 font-mono text-xs outline-none focus:border-primary"
              placeholder={t("snippets.command")}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">
              {t("snippets.tags")}
            </label>
            <input
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:border-primary"
              placeholder={t("snippets.tags")}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">
              {t("snippets.description")}
            </label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              className="flex w-full rounded-md border border-input bg-background p-3 text-xs outline-none focus:border-primary"
              placeholder={t("snippets.description")}
            />
          </div>
        </div>

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 items-center rounded-md border bg-background px-4 text-sm transition-colors hover:bg-accent"
          >
            {t("snippets.cancel")}
          </button>
          <button
            type="submit"
            className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            {t("snippets.save")}
          </button>
        </div>
      </form>
    </div>
  );
}
