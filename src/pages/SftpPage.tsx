import {
  type ChangeEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import Editor from "@monaco-editor/react";
import { save } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";
import {
  ArrowLeft,
  ChevronRight,
  ChevronUp,
  Download,
  FileText,
  Folder,
  FolderPlus,
  Home,
  Image,
  Loader2,
  Pencil,
  RefreshCw,
  Save,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { sftpApi, type SftpFileEntry } from "@/lib/tauri";
import { useSessionStore } from "@/stores/sessionStore";
import { cn, formatBytes } from "@/lib/utils";

const MAX_EDIT_SIZE = 1024 * 1024;
const PERMISSIONS_REGEX = /^[0-7]{3}$/;

const joinRemotePath = (base: string, name: string) =>
  base === "/" ? `/${name}` : `${base}/${name}`;

export function SftpPage() {
  const { sessionId } = useParams<{ sessionId?: string }>();
  const { sessions } = useSessionStore();
  const session = sessions.find((s) => s.id === sessionId);
  const { t } = useTranslation();

  const [path, setPath] = useState("/");
  const [entries, setEntries] = useState<SftpFileEntry[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [editorEntry, setEditorEntry] = useState<SftpFileEntry | null>(null);
  const [editorContent, setEditorContent] = useState("");
  const [editorOriginalContent, setEditorOriginalContent] = useState("");
  const [editorLoading, setEditorLoading] = useState(false);
  const [editorSaving, setEditorSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadDir = useCallback(
    async (targetPath: string) => {
      if (!sessionId) return;

      setLoading(true);
      try {
        const list = await sftpApi.listDir(sessionId, targetPath);
        list.sort((a, b) => {
          if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
          return a.name.localeCompare(b.name);
        });
        setEntries(list);
        setSelected(null);
      } catch (error) {
        const message = String(error);
        if (
          message.toLowerCase().includes("session not found") ||
          message.toLowerCase().includes("ssh")
        ) {
          toast.error(t("sftp.sessionDisconnected"));
        }
        // 其他错误已由底层 API 自动 toast
        setEntries([]);
      } finally {
        setLoading(false);
      }
    },
    [sessionId],
  );

  useEffect(() => {
    if (sessionId) {
      void loadDir(path);
    } else {
      setEntries([]);
      setSelected(null);
    }
  }, [loadDir, path, sessionId]);

  const selectedEntry =
    entries.find((entry) => entry.name === selected) ?? null;
  const editorDirty = editorContent !== editorOriginalContent;

  const goUp = () => {
    if (path === "/") return;

    const parts = path.split("/").filter(Boolean);
    parts.pop();
    setPath(parts.length === 0 ? "/" : `/${parts.join("/")}`);
  };

  const goSegment = (index: number) => {
    if (index < 0) {
      setPath("/");
      return;
    }

    const parts = path
      .split("/")
      .filter(Boolean)
      .slice(0, index + 1);
    setPath(`/${parts.join("/")}`);
  };

  const handleOpenEditor = async (entry: SftpFileEntry) => {
    if (!sessionId || entry.isDir) return;

    if (entry.size > MAX_EDIT_SIZE) {
      toast.error(t("sftp.fileTooLarge"));
      return;
    }

    setEditorEntry(entry);
    setEditorContent("");
    setEditorOriginalContent("");
    setEditorLoading(true);

    try {
      const bytes = await sftpApi.readFile(sessionId, entry.path);
      const text = new TextDecoder("utf-8", { fatal: true }).decode(
        new Uint8Array(bytes),
      );

      if (text.includes("\u0000")) {
        throw new Error(t("sftp.binaryContent"));
      }

      setEditorContent(text);
      setEditorOriginalContent(text);
    } catch (error) {
      setEditorEntry(null);
      toast.error(t("sftp.openFailed", { error: String(error) }));
    } finally {
      setEditorLoading(false);
    }
  };

  const handleDoubleClick = (entry: SftpFileEntry) => {
    if (entry.isDir) {
      setPath(joinRemotePath(path, entry.name));
    } else {
      void handleOpenEditor(entry);
    }
  };

  const handleDelete = async () => {
    if (!selectedEntry || !sessionId) return;

    const kind = selectedEntry.isDir ? t("common.directory") : t("common.file");
    if (!window.confirm(t("sftp.deleteConfirm", { kind, name: selectedEntry.name }))) return;

    try {
      if (selectedEntry.isDir) {
        await sftpApi.removeDir(sessionId, selectedEntry.path);
      } else {
        await sftpApi.removeFile(sessionId, selectedEntry.path);
      }
      toast.success(t("sftp.deleted"));
      await loadDir(path);
    } catch {
      // 错误已由底层 API 自动 toast
    }
  };

  const handleMkdir = async () => {
    if (!sessionId) return;

    const name = window.prompt(t("sftp.newDirName"));
    if (!name) return;

    try {
      await sftpApi.createDir(sessionId, joinRemotePath(path, name));
      toast.success(t("sftp.created", { name }));
      await loadDir(path);
    } catch {
      // 错误已由底层 API 自动 toast
    }
  };

  const handleUpload = () => {
    fileInputRef.current?.click();
  };

  const uploadFiles = async (files: FileList | null) => {
    if (!sessionId || !files || files.length === 0) return;

    const fileList = Array.from(files);
    setTransferring(true);
    try {
      for (const file of fileList) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        await sftpApi.writeFile(
          sessionId,
          joinRemotePath(path, file.name),
          Array.from(bytes),
        );
      }
      toast.success(t("sftp.uploaded", { count: fileList.length }));
      await loadDir(path);
    } catch {
      // 错误已由底层 API 自动 toast
    } finally {
      setTransferring(false);
    }
  };

  const handleUploadFiles = (event: ChangeEvent<HTMLInputElement>) => {
    void uploadFiles(event.target.files);
    event.target.value = "";
  };

  const handleDragEnter = (event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setDragOver(true);
  };

  const handleDragOver = (event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };

  const handleDragLeave = (event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setDragOver(false);
  };

  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setDragOver(false);
    void uploadFiles(event.dataTransfer.files);
  };

  const handleRename = async () => {
    if (!selectedEntry || !sessionId) return;

    const newName = window.prompt(t("sftp.renamePrompt"), selectedEntry.name);
    if (!newName || newName === selectedEntry.name) return;

    try {
      const newPath = joinRemotePath(path, newName);
      await sftpApi.rename(sessionId, selectedEntry.path, newPath);
      toast.success(t("sftp.renamed"));
      await loadDir(path);
    } catch {
      // 错误已由底层 API 自动 toast
    }
  };

  const handleChmod = async (value: string) => {
    if (!selectedEntry || !sessionId) return;

    if (!PERMISSIONS_REGEX.test(value)) {
      toast.error(t("sftp.permissionsInvalid"));
      return;
    }

    const permissions = parseInt(value, 8);
    try {
      await sftpApi.setPermissions(sessionId, selectedEntry.path, permissions);
      toast.success(t("sftp.permissionsUpdated"));
      await loadDir(path);
    } catch {
      // 错误已由底层 API 自动 toast
    }
  };

  const handleDownload = async () => {
    if (!sessionId || !selectedEntry || selectedEntry.isDir) return;

    const target = await save({
      title: t("sftp.downloadTitle", { name: selectedEntry.name }),
      defaultPath: selectedEntry.name,
    });
    if (!target) return;

    setTransferring(true);
    try {
      const bytes = await sftpApi.readFile(sessionId, selectedEntry.path);
      await writeFile(target, new Uint8Array(bytes));
      toast.success(t("sftp.downloaded", { name: selectedEntry.name }));
    } catch (error) {
      toast.error(t("sftp.downloadFailed", { error: String(error) }));
    } finally {
      setTransferring(false);
    }
  };

  const handleCloseEditor = () => {
    if (editorDirty && !window.confirm(t("sftp.discardChanges"))) return;
    setEditorEntry(null);
    setEditorContent("");
    setEditorOriginalContent("");
  };

  const handleSaveEditor = useCallback(async () => {
    if (!sessionId || !editorEntry) return;

    setEditorSaving(true);
    try {
      const bytes = new TextEncoder().encode(editorContent);
      await sftpApi.writeFile(sessionId, editorEntry.path, Array.from(bytes));
      setEditorOriginalContent(editorContent);
      toast.success(t("sftp.saved", { name: editorEntry.name }));
      await loadDir(path);
    } catch (error) {
      toast.error(t("sftp.saveFailed", { error: String(error) }));
    } finally {
      setEditorSaving(false);
    }
  }, [editorContent, editorEntry, loadDir, path, sessionId]);

  useEffect(() => {
    if (!editorEntry) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        !(event.ctrlKey || event.metaKey) ||
        event.key.toLowerCase() !== "s"
      ) {
        return;
      }

      event.preventDefault();
      if (!editorDirty || editorLoading || editorSaving) return;
      void handleSaveEditor();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [editorDirty, editorEntry, editorLoading, editorSaving, handleSaveEditor]);

  return (
    <div className="flex h-full flex-col">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={handleUploadFiles}
      />

      <div className="flex h-10 shrink-0 items-center gap-2 border-b bg-card/50 px-3">
        <Link
          to="/"
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent"
          title={t("common.back")}
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <button
          onClick={() => setPath("/")}
          disabled={!sessionId}
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent disabled:opacity-40"
          title={t("sftp.root")}
        >
          <Home className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={goUp}
          disabled={!sessionId || path === "/"}
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent disabled:opacity-40"
          title={t("sftp.up")}
        >
          <ChevronUp className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={() => void loadDir(path)}
          disabled={!sessionId || loading}
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent disabled:opacity-40"
          title={t("common.refresh")}
        >
          {loading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
        </button>

        <div className="ml-2 flex h-7 flex-1 items-center gap-1 overflow-x-auto rounded border bg-background px-2 font-mono text-xs">
          <button
            onClick={() => goSegment(-1)}
            className="shrink-0 rounded px-1 text-muted-foreground hover:bg-accent"
          >
            /
          </button>
          {path
            .split("/")
            .filter(Boolean)
            .map((segment, index, segments) => (
              <div
                key={`${segment}-${index}`}
                className="flex shrink-0 items-center"
              >
                <ChevronRight className="h-3 w-3 text-muted-foreground" />
                <button
                  onClick={() => goSegment(index)}
                  className="rounded px-1 hover:bg-accent"
                >
                  {segment}
                </button>
                {index === segments.length - 1 && (
                  <span className="ml-1 text-[10px] text-muted-foreground">
                    ({entries.length})
                  </span>
                )}
              </div>
            ))}
        </div>

        <div className="flex items-center gap-1">
          <button
            onClick={handleMkdir}
            disabled={!sessionId}
            className="flex h-7 items-center gap-1 rounded border bg-background px-2 text-xs hover:bg-accent disabled:opacity-40"
            title={t("sftp.newFolder")}
          >
            <FolderPlus className="h-3 w-3" />
          </button>
          <button
            onClick={() => void handleDelete()}
            disabled={!selectedEntry || !sessionId}
            className="flex h-7 items-center gap-1 rounded border bg-background px-2 text-xs text-muted-foreground hover:bg-destructive/20 hover:text-destructive disabled:opacity-40"
            title={t("sftp.deleteSelected")}
          >
            <Trash2 className="h-3 w-3" />
          </button>
          <button
            onClick={() => void handleRename()}
            disabled={!selectedEntry || !sessionId}
            className="flex h-7 items-center gap-1 rounded border bg-background px-2 text-xs hover:bg-accent disabled:opacity-40"
            title={t("sftp.rename")}
          >
            <Pencil className="h-3 w-3" />
            {t("sftp.rename")}
          </button>
          <button
            onClick={() =>
              selectedEntry && void handleOpenEditor(selectedEntry)
            }
            disabled={!selectedEntry || selectedEntry.isDir || !sessionId}
            className="flex h-7 items-center gap-1 rounded border bg-background px-2 text-xs hover:bg-accent disabled:opacity-40"
            title={t("sftp.editSelected")}
          >
            <FileText className="h-3 w-3" />
            {t("common.edit")}
          </button>
          <button
            onClick={handleUpload}
            disabled={!sessionId || transferring}
            className="flex h-7 items-center gap-1 rounded border bg-background px-2 text-xs hover:bg-accent disabled:opacity-40"
            title={t("sftp.uploadFile")}
          >
            <Upload className="h-3 w-3" />
            {t("sftp.upload")}
          </button>
          <button
            onClick={() => void handleDownload()}
            disabled={
              !selectedEntry ||
              selectedEntry.isDir ||
              !sessionId ||
              transferring
            }
            className="flex h-7 items-center gap-1 rounded border bg-background px-2 text-xs hover:bg-accent disabled:opacity-40"
            title={t("sftp.downloadSelected")}
          >
            <Download className="h-3 w-3" />
            {t("sftp.download")}
          </button>
        </div>
      </div>

      <div className="flex flex-1 overflow-hidden">
        <div
          className={cn(
            "relative flex-1 overflow-y-auto",
            dragOver && "bg-primary/5 ring-2 ring-inset ring-primary",
          )}
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          {dragOver && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-primary/10">
              <div className="rounded-lg border bg-card px-4 py-2 text-sm font-medium shadow-lg">
                {t("sftp.dropHint")}
              </div>
            </div>
          )}
          {session ? (
            <div className="border-b bg-card/30 px-3 py-1.5 text-xs text-muted-foreground">
              {t("sftp.remote", { user: session.username, host: session.host, port: session.port })}
            </div>
          ) : (
            <div className="p-2 text-xs text-muted-foreground">
              {t("sftp.noSession")}{" "}
              <Link to="/" className="text-primary underline">
                {t("sftp.createConnection")}
              </Link>
            </div>
          )}

          {!sessionId ? (
            <div className="px-2 py-8 text-center text-xs text-muted-foreground">
              {t("sftp.emptyHint")}
            </div>
          ) : loading && entries.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {t("common.loading")}
            </div>
          ) : entries.length === 0 ? (
            <div className="px-2 py-8 text-center text-xs text-muted-foreground">
              {t("sftp.emptyDir")}
            </div>
          ) : (
            <table className="w-full table-fixed text-sm">
              <thead>
                <tr className="sticky top-0 border-b bg-card/80 text-left text-xs text-muted-foreground backdrop-blur">
                  <th className="px-3 py-2 font-medium">{t("common.name")}</th>
                  <th className="w-24 px-3 py-2 text-right font-medium">
                    {t("common.size")}
                  </th>
                  <th className="w-32 px-3 py-2 font-medium">{t("sftp.modified")}</th>
                  <th className="w-20 px-3 py-2 font-medium">{t("sftp.permissions")}</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr
                    key={entry.path}
                    onClick={() => setSelected(entry.name)}
                    onDoubleClick={() => handleDoubleClick(entry)}
                    className={cn(
                      "cursor-pointer border-b border-border/50 transition-colors hover:bg-accent/50",
                      selected === entry.name && "bg-accent",
                    )}
                  >
                    <td className="px-3 py-1.5">
                      <div className="flex min-w-0 items-center gap-2">
                        {entry.isDir ? (
                          <Folder className="h-4 w-4 shrink-0 text-blue-500" />
                        ) : isImageName(entry.name) ? (
                          <Image className="h-4 w-4 shrink-0 text-purple-500" />
                        ) : (
                          <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                        )}
                        <span className="truncate font-mono text-xs">
                          {entry.name}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono text-xs text-muted-foreground">
                      {entry.isDir ? "-" : formatBytes(entry.size)}
                    </td>
                    <td className="px-3 py-1.5 font-mono text-xs text-muted-foreground">
                      {formatMtime(entry.modified)}
                    </td>
                    <td className="px-3 py-1.5 font-mono text-xs text-muted-foreground">
                      {entry.permissions}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="w-64 shrink-0 overflow-y-auto border-l bg-card/30 p-4 text-sm">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t("sftp.details")}
          </h3>
          {selectedEntry ? (
            <>
              <dl className="space-y-2">
                <div>
                  <dt className="text-xs text-muted-foreground">{t("common.name")}</dt>
                  <dd className="truncate font-mono text-xs">
                    {selectedEntry.name}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">{t("common.type")}</dt>
                  <dd>{selectedEntry.isDir ? t("common.directory") : t("common.file")}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">{t("sftp.fullPath")}</dt>
                  <dd className="break-all font-mono text-xs">
                    {selectedEntry.path}
                  </dd>
                </div>
                {!selectedEntry.isDir && (
                  <div>
                    <dt className="text-xs text-muted-foreground">{t("common.size")}</dt>
                    <dd>{formatBytes(selectedEntry.size)}</dd>
                  </div>
                )}
                <div>
                  <dt className="text-xs text-muted-foreground">{t("sftp.modified")}</dt>
                  <dd className="font-mono text-xs">
                    {formatMtime(selectedEntry.modified, true)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    {t("sftp.permissions")}
                  </dt>
                  <dd className="font-mono text-xs">
                    <input
                      key={selectedEntry.path}
                      type="text"
                      defaultValue={selectedEntry.permissions}
                      maxLength={3}
                      disabled={!sessionId}
                      className="w-16 rounded border bg-transparent px-1 py-0.5 text-center font-mono text-xs outline-none focus:border-primary disabled:opacity-40"
                      onBlur={(e) => void handleChmod(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          void handleChmod(e.currentTarget.value);
                        }
                      }}
                    />
                  </dd>
                </div>
              </dl>
              {!selectedEntry.isDir && (
                <button
                  onClick={() => void handleOpenEditor(selectedEntry)}
                  className="mt-3 flex h-7 w-full items-center justify-center gap-1 rounded border bg-background px-2 text-xs hover:bg-accent"
                >
                  <FileText className="h-3 w-3" />
                  {t("common.edit")}
                </button>
              )}
            </>
          ) : (
            <p className="text-xs text-muted-foreground">{t("sftp.noFileSelected")}</p>
          )}

          <h3 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t("sftp.implemented")}
          </h3>
          <ul className="space-y-1 text-xs text-muted-foreground">
            <li>{t("sftp.feature.browseDir")}</li>
            <li>{t("sftp.feature.createDeleteDir")}</li>
            <li>{t("sftp.feature.uploadDownload")}</li>
            <li>{t("sftp.feature.deleteFile")}</li>
            <li>{t("sftp.feature.remoteTextEdit")}</li>
            <li>{t("sftp.feature.dragDropUpload")}</li>
            <li>{t("common.rename")}</li>
            <li>{t("sftp.feature.permissionModify")}</li>
          </ul>
          <h3 className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t("sftp.todo")}
          </h3>
          <ul className="space-y-1 text-xs text-muted-foreground">
            <li>{t("sftp.resume")}</li>
          </ul>
        </div>
      </div>

      {editorEntry && (
        <div className="fixed inset-0 z-50 flex flex-col bg-background">
          <div className="flex h-10 shrink-0 items-center gap-3 border-b bg-card/70 px-3">
            <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <div className="truncate font-mono text-xs">
                {editorEntry.path}
              </div>
              <div className="text-[10px] text-muted-foreground">
                {formatBytes(editorEntry.size)}
                {editorDirty ? t("sftp.unsaved") : ""}
              </div>
            </div>
            <button
              onClick={() => void handleSaveEditor()}
              disabled={editorLoading || editorSaving || !editorDirty}
              className="flex h-7 items-center gap-1 rounded border bg-background px-2 text-xs hover:bg-accent disabled:opacity-40"
              title={t("common.save")}
            >
              {editorSaving ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Save className="h-3 w-3" />
              )}
              {t("common.save")}
            </button>
            <button
              onClick={handleCloseEditor}
              disabled={editorSaving}
              className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent disabled:opacity-40"
              title={t("common.close")}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex-1 overflow-hidden">
            {editorLoading ? (
              <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                {t("sftp.opening")}
              </div>
            ) : (
              <Editor
                height="100%"
                language={languageForFile(editorEntry.name)}
                value={editorContent}
                onChange={(value) => setEditorContent(value ?? "")}
                theme="vs-dark"
                options={{
                  minimap: { enabled: false },
                  fontSize: 13,
                  fontFamily:
                    "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
                  scrollBeyondLastLine: false,
                  wordWrap: "on",
                  automaticLayout: true,
                }}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function isImageName(name: string): boolean {
  return /\.(png|jpe?g|gif|webp|svg)$/i.test(name);
}

function formatMtime(sec: number, withTime = false): string {
  if (!sec) return "-";

  const date = new Date(sec * 1000);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  if (!withTime) return `${year}-${month}-${day}`;

  const hour = String(date.getHours()).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  return `${year}-${month}-${day} ${hour}:${minute}`;
}

function languageForFile(name: string): string {
  const ext = name.split(".").pop()?.toLowerCase();

  switch (ext) {
    case "js":
    case "mjs":
    case "cjs":
      return "javascript";
    case "ts":
    case "tsx":
      return "typescript";
    case "json":
      return "json";
    case "md":
    case "markdown":
      return "markdown";
    case "yml":
    case "yaml":
      return "yaml";
    case "html":
    case "htm":
      return "html";
    case "css":
      return "css";
    case "sh":
    case "bash":
    case "zsh":
      return "shell";
    case "py":
      return "python";
    case "rs":
      return "rust";
    case "sql":
      return "sql";
    case "xml":
      return "xml";
    default:
      return "plaintext";
  }
}
