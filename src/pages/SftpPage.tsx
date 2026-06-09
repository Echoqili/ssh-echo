import { useCallback, useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import {
  ArrowLeft,
  Upload,
  Download,
  Folder,
  ChevronRight,
  ChevronUp,
  RefreshCw,
  Home,
  FileText,
  Image,
  Loader2,
  Trash2,
  FolderPlus,
} from "lucide-react";
import { toast } from "sonner";
import { useSessionStore } from "@/stores/sessionStore";
import { sftpApi, type SftpFileEntry } from "@/lib/tauri";
import { cn, formatBytes } from "@/lib/utils";

/**
 * SFTP 文件管理
 *
 * 真实接入 russh-sftp 通道：
 * - 双击进入目录 / 上行按钮返回上级
 * - 删除/新建/刷新
 * - 容错：会话断开自动提示
 */
export function SftpPage() {
  const { sessionId } = useParams<{ sessionId?: string }>();
  const { sessions } = useSessionStore();
  const session = sessions.find((s) => s.id === sessionId);

  const [path, setPath] = useState("/");
  const [entries, setEntries] = useState<SftpFileEntry[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  /** 加载目录 */
  const loadDir = useCallback(
    async (p: string) => {
      if (!sessionId) return;
      setLoading(true);
      try {
        const list = await sftpApi.listDir(sessionId, p);
        // 排序：目录在前，字母升序
        list.sort((a, b) => {
          if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
          return a.name.localeCompare(b.name);
        });
        setEntries(list);
        setSelected(null);
      } catch (e) {
        const msg = String(e);
        if (
          msg.toLowerCase().includes("session not found") ||
          msg.toLowerCase().includes("ssh")
        ) {
          toast.error("SSH 会话已断开，请重新连接");
        } else {
          toast.error(`读取目录失败: ${msg}`);
        }
        setEntries([]);
      } finally {
        setLoading(false);
      }
    },
    [sessionId]
  );

  useEffect(() => {
    if (sessionId) {
      loadDir(path);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, sessionId]);

  /** 双击进入子目录 */
  const handleDoubleClick = (entry: SftpFileEntry) => {
    if (entry.isDir) {
      // 规范化路径：避免 // 出现
      const next =
        path === "/" ? `/${entry.name}` : `${path}/${entry.name}`;
      setPath(next);
    }
  };

  /** 返回上级 */
  const goUp = () => {
    if (path === "/") return;
    const parts = path.split("/").filter(Boolean);
    parts.pop();
    setPath(parts.length === 0 ? "/" : "/" + parts.join("/"));
  };

  /** 进入某一级（面包屑点击） */
  const goSegment = (i: number) => {
    if (i < 0) {
      setPath("/");
    } else {
      const parts = path.split("/").filter(Boolean).slice(0, i + 1);
      setPath("/" + parts.join("/"));
    }
  };

  /** 删除选中 */
  const handleDelete = async () => {
    if (!selected || !sessionId) return;
    const entry = entries.find((e) => e.name === selected);
    if (!entry) return;
    if (!confirm(`确认删除 ${entry.isDir ? "目录" : "文件"}「${entry.name}」?`))
      return;
    try {
      if (entry.isDir) {
        await sftpApi.removeDir(sessionId, entry.path);
      } else {
        await sftpApi.removeFile(sessionId, entry.path);
      }
      toast.success("已删除");
      loadDir(path);
    } catch (e) {
      toast.error(`删除失败: ${e}`);
    }
  };

  /** 新建目录 */
  const handleMkdir = async () => {
    if (!sessionId) return;
    const name = prompt("新目录名:");
    if (!name) return;
    const newPath = path === "/" ? `/${name}` : `${path}/${name}`;
    try {
      await sftpApi.createDir(sessionId, newPath);
      toast.success(`已创建 ${name}`);
      loadDir(path);
    } catch (e) {
      toast.error(`创建失败: ${e}`);
    }
  };

  const selectedEntry = entries.find((e) => e.name === selected) ?? null;

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="flex h-10 shrink-0 items-center gap-2 border-b bg-card/50 px-3">
        <Link
          to="/"
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent"
          title="返回"
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <button
          onClick={() => setPath("/")}
          disabled={!sessionId}
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent disabled:opacity-40"
          title="根目录"
        >
          <Home className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={goUp}
          disabled={!sessionId || path === "/"}
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent disabled:opacity-40"
          title="上一级"
        >
          <ChevronUp className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={() => loadDir(path)}
          disabled={!sessionId || loading}
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent disabled:opacity-40"
          title="刷新"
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
            .map((seg, i, arr) => (
              <div key={i} className="flex shrink-0 items-center">
                <ChevronRight className="h-3 w-3 text-muted-foreground" />
                <button
                  onClick={() => goSegment(i)}
                  className="rounded px-1 hover:bg-accent"
                >
                  {seg}
                </button>
                {i === arr.length - 1 && (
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
            title="新建目录"
          >
            <FolderPlus className="h-3 w-3" />
          </button>
          <button
            onClick={handleDelete}
            disabled={!selected || !sessionId}
            className="flex h-7 items-center gap-1 rounded border bg-background px-2 text-xs text-muted-foreground hover:bg-destructive/20 hover:text-destructive disabled:opacity-40"
            title="删除选中"
          >
            <Trash2 className="h-3 w-3" />
          </button>
          <button
            disabled
            className="flex h-7 items-center gap-1 rounded border bg-background px-2 text-xs hover:bg-accent disabled:opacity-40"
            title="上传（v0.3+）"
          >
            <Upload className="h-3 w-3" /> 上传
          </button>
          <button
            disabled
            className="flex h-7 items-center gap-1 rounded border bg-background px-2 text-xs hover:bg-accent disabled:opacity-40"
            title="下载（v0.3+）"
          >
            <Download className="h-3 w-3" /> 下载
          </button>
        </div>
      </div>

      {/* Content */}
      <div className="flex flex-1 overflow-hidden">
        {/* Main panel */}
        <div className="flex-1 overflow-y-auto">
          {session ? (
            <div className="border-b bg-card/30 px-3 py-1.5 text-xs text-muted-foreground">
              远程：{session.username}@{session.host}:{session.port}
            </div>
          ) : (
            <div className="p-2 text-xs text-muted-foreground">
              未选择会话 ·{" "}
              <Link to="/" className="text-primary underline">
                新建连接
              </Link>
            </div>
          )}

          {!sessionId ? (
            <div className="px-2 py-8 text-center text-xs text-muted-foreground">
              请先在首页建立 SSH 会话，再通过 SFTP 按钮进入
            </div>
          ) : loading && entries.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              加载中…
            </div>
          ) : entries.length === 0 ? (
            <div className="px-2 py-8 text-center text-xs text-muted-foreground">
              空目录
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="sticky top-0 border-b bg-card/80 text-left text-xs text-muted-foreground backdrop-blur">
                  <th className="px-3 py-2 font-medium">名称</th>
                  <th className="w-24 px-3 py-2 text-right font-medium">大小</th>
                  <th className="w-32 px-3 py-2 font-medium">修改时间</th>
                  <th className="w-20 px-3 py-2 font-medium">权限</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr
                    key={e.name}
                    onClick={() => setSelected(e.name)}
                    onDoubleClick={() => handleDoubleClick(e)}
                    className={cn(
                      "cursor-pointer border-b border-border/50 transition-colors hover:bg-accent/50",
                      selected === e.name && "bg-accent"
                    )}
                  >
                    <td className="px-3 py-1.5">
                      <div className="flex items-center gap-2">
                        {e.isDir ? (
                          <Folder className="h-4 w-4 text-blue-500" />
                        ) : e.name.match(/\.(png|jpe?g|gif|webp|svg)$/i) ? (
                          <Image className="h-4 w-4 text-purple-500" />
                        ) : (
                          <FileText className="h-4 w-4 text-muted-foreground" />
                        )}
                        <span className="truncate font-mono text-xs">
                          {e.name}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono text-xs text-muted-foreground">
                      {e.isDir ? "—" : formatBytes(e.size)}
                    </td>
                    <td className="px-3 py-1.5 font-mono text-xs text-muted-foreground">
                      {formatMtime(e.modified)}
                    </td>
                    <td className="px-3 py-1.5 font-mono text-xs text-muted-foreground">
                      {e.permissions}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Right info panel */}
        <div className="w-64 shrink-0 overflow-y-auto border-l bg-card/30 p-4 text-sm">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            详情
          </h3>
          {selectedEntry ? (
            <dl className="space-y-2">
              <div>
                <dt className="text-xs text-muted-foreground">名称</dt>
                <dd className="truncate font-mono text-xs">
                  {selectedEntry.name}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">类型</dt>
                <dd>{selectedEntry.isDir ? "目录" : "文件"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">完整路径</dt>
                <dd className="break-all font-mono text-xs">
                  {selectedEntry.path}
                </dd>
              </div>
              {!selectedEntry.isDir && (
                <div>
                  <dt className="text-xs text-muted-foreground">大小</dt>
                  <dd>{formatBytes(selectedEntry.size)}</dd>
                </div>
              )}
              <div>
                <dt className="text-xs text-muted-foreground">修改时间</dt>
                <dd className="font-mono text-xs">
                  {formatMtime(selectedEntry.modified, true)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">权限</dt>
                <dd className="font-mono text-xs">{selectedEntry.permissions}</dd>
              </div>
            </dl>
          ) : (
            <p className="text-xs text-muted-foreground">未选择文件</p>
          )}

          <h3 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            已实现
          </h3>
          <ul className="space-y-1 text-xs text-muted-foreground">
            <li>✓ 浏览目录</li>
            <li>✓ 新建 / 删除目录</li>
            <li>✓ 删除文件</li>
          </ul>
          <h3 className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            待实现
          </h3>
          <ul className="space-y-1 text-xs text-muted-foreground">
            <li>• 拖拽上传 / 下载</li>
            <li>• 远程编辑（Monaco）</li>
            <li>• 断点续传</li>
            <li>• 权限修改</li>
          </ul>
        </div>
      </div>
    </div>
  );
}

/** 把 Unix 秒格式化为 YYYY-MM-DD HH:MM */
function formatMtime(sec: number, withTime = false): string {
  if (!sec) return "—";
  const d = new Date(sec * 1000);
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const da = String(d.getDate()).padStart(2, "0");
  if (!withTime) return `${y}-${mo}-${da}`;
  const h = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${y}-${mo}-${da} ${h}:${mi}`;
}
