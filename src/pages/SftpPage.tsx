import { useState } from "react";
import { useParams, Link } from "react-router-dom";
import {
  ArrowLeft,
  Upload,
  Download,
  Folder,
  ChevronRight,
  RefreshCw,
  Home,
  FileText,
  Image,
} from "lucide-react";
import { useSessionStore } from "@/stores/sessionStore";
import { cn, formatBytes } from "@/lib/utils";

/**
 * SFTP 文件管理
 *
 * 设计目标（与竞品优化）：
 * - 极简双栏布局（参考 WinSCP / electerm）
 * - 原生 HTML5 拖拽（无需额外库）
 * - 零依赖的虚拟列表（轻量）
 *
 * 后续将通过 russh-sftp 实现真实功能
 */
export function SftpPage() {
  const { sessionId } = useParams<{ sessionId?: string }>();
  const { sessions } = useSessionStore();
  const session = sessions.find((s) => s.id === sessionId);

  const [path, setPath] = useState("/");
  const [selected, setSelected] = useState<string | null>(null);

  // 占位文件列表（待 SFTP 通道实现）
  const items = [
    { name: "..", type: "dir", size: 0 },
    { name: "etc", type: "dir", size: 0 },
    { name: "var", type: "dir", size: 0 },
    { name: "usr", type: "dir", size: 0 },
    { name: "tmp", type: "dir", size: 0 },
    { name: "README.md", type: "file", size: 2048 },
    { name: "package.json", type: "file", size: 1024 },
    { name: "logo.png", type: "file", size: 102400 },
  ] as const;

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="flex h-10 shrink-0 items-center gap-2 border-b bg-card/50 px-3">
        <Link
          to="/"
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent"
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <button
          onClick={() => setPath("/")}
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent"
        >
          <Home className="h-3.5 w-3.5" />
        </button>
        <button className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent">
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
        <div className="ml-2 flex h-7 flex-1 items-center gap-1 rounded border bg-background px-2 text-sm">
          {path.split("/").filter(Boolean).map((seg, i, arr) => (
            <div key={i} className="flex items-center">
              <button
                onClick={() => setPath("/" + arr.slice(0, i + 1).join("/"))}
                className="rounded px-1 text-muted-foreground hover:bg-accent"
              >
                {seg}
              </button>
              {i < arr.length - 1 && (
                <ChevronRight className="h-3 w-3 text-muted-foreground" />
              )}
            </div>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <button className="flex h-7 items-center gap-1 rounded border bg-background px-2 text-xs hover:bg-accent">
            <Upload className="h-3 w-3" /> 上传
          </button>
          <button className="flex h-7 items-center gap-1 rounded border bg-background px-2 text-xs hover:bg-accent">
            <Download className="h-3 w-3" /> 下载
          </button>
        </div>
      </div>

      {/* Content */}
      <div className="flex flex-1 overflow-hidden">
        {/* Main panel */}
        <div className="flex-1 overflow-y-auto">
          {session ? (
            <div className="p-2 text-xs text-muted-foreground">
              远程：{session.username}@{session.host}
            </div>
          ) : (
            <div className="p-2 text-xs text-muted-foreground">
              未选择会话 ·{" "}
              <Link to="/" className="text-primary underline">
                新建连接
              </Link>
            </div>
          )}

          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-card/50 text-left text-xs text-muted-foreground">
                <th className="px-3 py-2 font-medium">名称</th>
                <th className="px-3 py-2 font-medium">大小</th>
                <th className="px-3 py-2 font-medium">修改时间</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr
                  key={item.name}
                  onClick={() => setSelected(item.name)}
                  onDoubleClick={() => item.type === "dir" && setPath(path + "/" + item.name)}
                  className={cn(
                    "cursor-pointer border-b border-border/50 transition-colors hover:bg-accent/50",
                    selected === item.name && "bg-accent"
                  )}
                >
                  <td className="px-3 py-1.5">
                    <div className="flex items-center gap-2">
                      {item.type === "dir" ? (
                        <Folder className="h-4 w-4 text-blue-500" />
                      ) : item.name.endsWith(".png") ? (
                        <Image className="h-4 w-4 text-purple-500" />
                      ) : (
                        <FileText className="h-4 w-4 text-muted-foreground" />
                      )}
                      <span className="truncate">{item.name}</span>
                    </div>
                  </td>
                  <td className="px-3 py-1.5 text-xs text-muted-foreground">
                    {item.type === "dir" ? "—" : formatBytes(item.size)}
                  </td>
                  <td className="px-3 py-1.5 text-xs text-muted-foreground">
                    2026-06-06
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Right info panel */}
        <div className="w-64 shrink-0 overflow-y-auto border-l bg-card/30 p-4 text-sm">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            详情
          </h3>
          {selected ? (
            <dl className="space-y-2">
              <div>
                <dt className="text-xs text-muted-foreground">名称</dt>
                <dd className="font-mono">{selected}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">类型</dt>
                <dd>文件</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">权限</dt>
                <dd className="font-mono text-xs">-rw-r--r--</dd>
              </div>
            </dl>
          ) : (
            <p className="text-xs text-muted-foreground">未选择文件</p>
          )}

          <h3 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            待实现
          </h3>
          <ul className="space-y-1 text-xs text-muted-foreground">
            <li>• SFTP 通道（russh-sftp）</li>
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
