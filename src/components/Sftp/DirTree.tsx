import { useCallback, useEffect, useState } from "react";
import { ChevronRight, ChevronDown, Folder, FolderOpen, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { sftpApi } from "@/lib/tauri";
import { cn } from "@/lib/utils";

interface DirTreeNode {
  name: string;
  path: string;
  /** 已加载子节点（仅目录）；undefined 表示尚未懒加载 */
  children?: DirTreeNode[];
  loading?: boolean;
  error?: string;
}

interface DirTreeProps {
  sessionId: string | undefined;
  /** 当前所在路径，用于高亮和初始展开 */
  currentPath: string;
  /** 点击目录时回调（通常是切换主列表到该目录） */
  onNavigate: (path: string) => void;
}

/** 仅列出目录（过滤掉文件） */
async function listDirsOnly(sessionId: string, path: string) {
  const list = await sftpApi.listDir(sessionId, path);
  return list
    .filter((e) => e.isDir)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map<DirTreeNode>((e) => ({ name: e.name, path: e.path }));
}

/** 把 currentPath 拆分成从根开始的层级，用于自动展开到当前目录 */
function splitPath(absPath: string): string[] {
  // "/a/b/c" -> ["/", "/a", "/a/b", "/a/b/c"]
  if (absPath === "/" || absPath === "") return ["/"];
  const parts = absPath.split("/").filter(Boolean);
  const result: string[] = ["/"];
  let acc = "";
  for (const p of parts) {
    acc += `/${p}`;
    result.push(acc);
  }
  return result;
}

export function DirTree({ sessionId, currentPath, onNavigate }: DirTreeProps) {
  const { t } = useTranslation();
  const [root, setRoot] = useState<DirTreeNode>({
    name: "/",
    path: "/",
    children: undefined,
  });

  /** 递归在树中找到指定路径的节点 */
  const findNode = useCallback((node: DirTreeNode, target: string): DirTreeNode | null => {
    if (node.path === target) return node;
    if (!node.children) return null;
    for (const c of node.children) {
      const found = findNode(c, target);
      if (found) return found;
    }
    return null;
  }, []);

  /** 懒加载某个目录的子目录 */
  const loadChildren = useCallback(
    async (target: DirTreeNode) => {
      if (!sessionId || target.children || target.loading) return;
      // 标记 loading
      setRoot((prev) => {
        const next = structuredClone(prev) as DirTreeNode;
        const n = findNode(next, target.path);
        if (n) n.loading = true;
        return next;
      });
      try {
        const dirs = await listDirsOnly(sessionId, target.path);
        setRoot((prev) => {
          const next = structuredClone(prev) as DirTreeNode;
          const n = findNode(next, target.path);
          if (n) {
            n.children = dirs;
            n.loading = false;
            n.error = undefined;
          }
          return next;
        });
      } catch (err) {
        setRoot((prev) => {
          const next = structuredClone(prev) as DirTreeNode;
          const n = findNode(next, target.path);
          if (n) {
            n.loading = false;
            n.error = String(err);
            n.children = [];
          }
          return next;
        });
      }
    },
    [sessionId, findNode],
  );

  /** 自动展开到当前路径 */
  useEffect(() => {
    if (!sessionId) return;
    const chain = splitPath(currentPath);
    // 串行逐层加载（避免并发对同一父节点的 race）
    void (async () => {
      for (const p of chain) {
        const node = findNode(root, p);
        if (node && node.children === undefined && !node.loading) {
          await loadChildren(node);
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, currentPath]);

  /** 切换展开/折叠 */
  const toggleExpand = (node: DirTreeNode) => {
    if (node.children === undefined) {
      void loadChildren(node);
    } else {
      // 折叠 -> 清空子节点（下次展开重新懒加载）
      setRoot((prev) => {
        const next = structuredClone(prev) as DirTreeNode;
        const n = findNode(next, node.path);
        if (n) n.children = undefined;
        return next;
      });
    }
  };

  if (!sessionId) {
    return null;
  }

  return (
    <div className="max-h-[40%] overflow-y-auto rounded border bg-background/40 p-1">
      <DirNode
        node={root}
        depth={0}
        currentPath={currentPath}
        onToggle={toggleExpand}
        onNavigate={onNavigate}
        t={t}
      />
    </div>
  );
}

interface DirNodeProps {
  node: DirTreeNode;
  depth: number;
  currentPath: string;
  onToggle: (node: DirTreeNode) => void;
  onNavigate: (path: string) => void;
  t: (key: string) => string;
}

function DirNode({ node, depth, currentPath, onToggle, onNavigate, t }: DirNodeProps) {
  const expanded = node.children !== undefined;
  const isActive = node.path === currentPath;
  const hasChildren = (node.children?.length ?? 0) > 0;

  return (
    <div>
      <div
        className={cn(
          "group flex h-6 cursor-pointer items-center gap-1 rounded px-1 text-xs transition-colors hover:bg-accent/60",
          isActive && "bg-accent font-medium text-accent-foreground",
        )}
        style={{ paddingLeft: depth * 10 + 4 }}
        onClick={() => onNavigate(node.path)}
      >
        <button
          onClick={(e) => {
            e.stopPropagation();
            onToggle(node);
          }}
          className="flex h-4 w-4 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground"
          aria-label={expanded ? t("sftp.dirTreeCollapse") : t("sftp.dirTreeExpand")}
        >
          {node.loading ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : hasChildren || node.children === undefined ? (
            expanded ? (
              <ChevronDown className="h-3 w-3" />
            ) : (
              <ChevronRight className="h-3 w-3" />
            )
          ) : (
            <span className="h-3 w-3" />
          )}
        </button>
        {expanded ? (
          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-blue-500" />
        ) : (
          <Folder className="h-3.5 w-3.5 shrink-0 text-blue-500" />
        )}
        <span className="truncate font-mono">{node.name === "/" ? "root" : node.name}</span>
      </div>

      {expanded && node.children && node.children.length === 0 && !node.loading && (
        <div
          className="text-[10px] text-muted-foreground/70"
          style={{ paddingLeft: (depth + 1) * 10 + 20 }}
        >
          {t("sftp.dirTreeEmpty")}
        </div>
      )}

      {expanded && node.error && (
        <div
          className="text-[10px] text-destructive"
          style={{ paddingLeft: (depth + 1) * 10 + 20 }}
          title={node.error}
        >
          {t("sftp.dirTreeError")}
        </div>
      )}

      {expanded &&
        node.children?.map((child) => (
          <DirNode
            key={child.path}
            node={child}
            depth={depth + 1}
            currentPath={currentPath}
            onToggle={onToggle}
            onNavigate={onNavigate}
            t={t}
          />
        ))}
    </div>
  );
}
