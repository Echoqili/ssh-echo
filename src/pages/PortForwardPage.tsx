import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Network,
  Plus,
  Trash2,
  RefreshCw,
  Shield,
  Globe,
  ArrowRightLeft,
} from "lucide-react";
import { sshApi } from "@/lib/tauri";
import type { ForwardRule } from "@/lib/tauri";
import { useSessionStore } from "@/stores/sessionStore";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

export function PortForwardPage() {
  const { sessionId } = useParams<{ sessionId?: string }>();
  const { sessions } = useSessionStore();

  const [rules, setRules] = useState<ForwardRule[]>([]);
  const [loading, setLoading] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [kind, setKind] = useState<"local" | "remote" | "dynamic">("local");

  const [localBind, setLocalBind] = useState("127.0.0.1:0");
  const [remoteHost, setRemoteHost] = useState("127.0.0.1");
  const [remotePort, setRemotePort] = useState("3306");
  const [remoteBind, setRemoteBind] = useState("0.0.0.0:8080");
  const [localTargetHost, setLocalTargetHost] = useState("127.0.0.1");
  const [localTargetPort, setLocalTargetPort] = useState("3000");

  const session = sessions.find((s) => s.id === sessionId);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const list = await sshApi.listPortForwards();
      setRules(list);
    } catch (e) {
      toast.error(`加载失败: ${e}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 3000);
    return () => clearInterval(timer);
  }, [refresh]);

  const handleAdd = async () => {
    if (!sessionId) {
      toast.error("请先从首页连接 SSH 会话");
      return;
    }
    try {
      if (kind === "local") {
        await sshApi.addLocalForward(
          sessionId,
          localBind,
          remoteHost,
          parseInt(remotePort, 10),
        );
      } else if (kind === "remote") {
        await sshApi.addRemoteForward(
          sessionId,
          remoteBind,
          localTargetHost,
          parseInt(localTargetPort, 10),
        );
      } else {
        await sshApi.addDynamicForward(sessionId, localBind);
      }
      toast.success("转发规则已创建");
      setShowAdd(false);
      refresh();
    } catch (e) {
      toast.error(`创建失败: ${e}`);
    }
  };

  const handleStop = async (rule: ForwardRule) => {
    try {
      await sshApi.stopPortForward(rule.id);
      toast.success("已停止");
      refresh();
    } catch (e) {
      toast.error(`停止失败: ${e}`);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b bg-card/50 px-3">
        <Link
          to="/"
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent"
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <h1 className="text-sm font-medium">端口转发</h1>
        {session?.name && (
          <span className="text-xs text-muted-foreground">· {session.name}</span>
        )}
        <div className="ml-auto flex items-center gap-1">
          <button
            onClick={() => setShowAdd(true)}
            className="flex h-7 items-center gap-1 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
          >
            <Plus className="h-3 w-3" />
            添加
          </button>
          <button
            onClick={refresh}
            disabled={loading}
            className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent disabled:opacity-50"
            title="刷新"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          </button>
        </div>
      </div>

      <div className="flex flex-1 overflow-hidden">
        <div className="flex flex-1 flex-col overflow-hidden">
          {rules.length === 0 ? (
            <div className="flex flex-1 items-center justify-center">
              <div className="text-center">
                <Network className="mx-auto mb-2 h-10 w-10 text-muted-foreground opacity-30" />
                <p className="text-sm text-muted-foreground">没有端口转发规则</p>
              </div>
            </div>
          ) : (
            <div className="flex-1 overflow-auto">
              <table className="w-full text-xs">
                <thead className="sticky top-0 border-b bg-card/80 backdrop-blur">
                  <tr className="text-left text-muted-foreground">
                    <th className="py-2 pl-3 pr-2 font-medium">类型</th>
                    <th className="py-2 pr-2 font-medium">源地址</th>
                    <th className="py-2 pr-2 font-medium">目标地址</th>
                    <th className="py-2 pr-2 font-medium">会话</th>
                    <th className="py-2 pr-2 font-medium">状态</th>
                    <th className="py-2 pr-6 text-right font-medium">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {rules.map((r) => (
                    <tr key={r.id} className="border-b transition-colors hover:bg-accent/30">
                      <td className="py-2 pl-3 pr-2">
                        <KindBadge kind={r.kind} />
                      </td>
                      <td className="py-2 pr-2 font-mono">
                        {r.kind === "remote" ? r.remoteAddr : r.localAddr}
                      </td>
                      <td className="py-2 pr-2 font-mono text-muted-foreground">
                        {r.kind === "remote" ? r.localAddr : r.remoteAddr}
                      </td>
                      <td className="py-2 pr-2">
                        <span className="max-w-[120px] truncate text-muted-foreground">
                          {r.sessionId.slice(0, 8)}
                        </span>
                      </td>
                      <td className="py-2 pr-2">
                        <span
                          className={cn(
                            "rounded px-1.5 py-0.5 text-[10px] font-medium",
                            r.active
                              ? "bg-green-500/15 text-green-600 dark:text-green-400"
                              : "bg-muted text-muted-foreground",
                          )}
                        >
                          {r.active ? "运行中" : "已停止"}
                        </span>
                      </td>
                      <td className="py-2 pr-6 text-right">
                        <button
                          onClick={() => handleStop(r)}
                          className="rounded p-1 text-red-600 transition-colors hover:bg-red-500/10"
                          title="停止"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {showAdd && (
          <div className="flex w-80 shrink-0 flex-col border-l bg-card/30 p-3">
            <h3 className="mb-3 text-sm font-medium">添加转发</h3>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs text-muted-foreground">类型</label>
                <div className="flex rounded-md border">
                  <button
                    onClick={() => setKind("local")}
                    className={cn(
                      "flex flex-1 items-center justify-center gap-1 py-1.5 text-xs",
                      kind === "local"
                        ? "bg-accent text-accent-foreground"
                        : "text-muted-foreground hover:bg-accent/50",
                    )}
                  >
                    <ArrowRightLeft className="h-3 w-3" />
                    本地
                  </button>
                  <button
                    onClick={() => setKind("remote")}
                    className={cn(
                      "flex flex-1 items-center justify-center gap-1 py-1.5 text-xs",
                      kind === "remote"
                        ? "bg-accent text-accent-foreground"
                        : "text-muted-foreground hover:bg-accent/50",
                    )}
                  >
                    <Globe className="h-3 w-3" />
                    远程
                  </button>
                  <button
                    onClick={() => setKind("dynamic")}
                    className={cn(
                      "flex flex-1 items-center justify-center gap-1 py-1.5 text-xs",
                      kind === "dynamic"
                        ? "bg-accent text-accent-foreground"
                        : "text-muted-foreground hover:bg-accent/50",
                    )}
                  >
                    <Shield className="h-3 w-3" />
                    动态
                  </button>
                </div>
              </div>

              {kind !== "remote" && (
                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">本地绑定</label>
                  <input
                    value={localBind}
                    onChange={(e) => setLocalBind(e.target.value)}
                    className="w-full rounded-md border bg-transparent px-2 py-1.5 text-xs outline-none focus:border-primary"
                    placeholder="127.0.0.1:0"
                  />
                  <p className="mt-1 text-[10px] text-muted-foreground">
                    端口填 0 表示自动分配
                  </p>
                </div>
              )}

              {kind === "local" && (
                <>
                  <div>
                    <label className="mb-1 block text-xs text-muted-foreground">远程主机</label>
                    <input
                      value={remoteHost}
                      onChange={(e) => setRemoteHost(e.target.value)}
                      className="w-full rounded-md border bg-transparent px-2 py-1.5 text-xs outline-none focus:border-primary"
                      placeholder="127.0.0.1"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-muted-foreground">远程端口</label>
                    <input
                      type="number"
                      value={remotePort}
                      onChange={(e) => setRemotePort(e.target.value)}
                      className="w-full rounded-md border bg-transparent px-2 py-1.5 text-xs outline-none focus:border-primary"
                      placeholder="3306"
                    />
                  </div>
                </>
              )}

              {kind === "remote" && (
                <>
                  <div>
                    <label className="mb-1 block text-xs text-muted-foreground">远程绑定</label>
                    <input
                      value={remoteBind}
                      onChange={(e) => setRemoteBind(e.target.value)}
                      className="w-full rounded-md border bg-transparent px-2 py-1.5 text-xs outline-none focus:border-primary"
                      placeholder="0.0.0.0:8080"
                    />
                    <p className="mt-1 text-[10px] text-muted-foreground">
                      SSH 服务器上监听的地址和端口
                    </p>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-muted-foreground">本地目标主机</label>
                    <input
                      value={localTargetHost}
                      onChange={(e) => setLocalTargetHost(e.target.value)}
                      className="w-full rounded-md border bg-transparent px-2 py-1.5 text-xs outline-none focus:border-primary"
                      placeholder="127.0.0.1"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-muted-foreground">本地目标端口</label>
                    <input
                      type="number"
                      value={localTargetPort}
                      onChange={(e) => setLocalTargetPort(e.target.value)}
                      className="w-full rounded-md border bg-transparent px-2 py-1.5 text-xs outline-none focus:border-primary"
                      placeholder="3000"
                    />
                  </div>
                </>
              )}

              {!sessionId && (
                <div className="flex items-start gap-1.5 rounded bg-yellow-500/10 p-2 text-[10px] text-yellow-600 dark:text-yellow-400">
                  <Shield className="h-3 w-3 shrink-0" />
                  尚未选择 SSH 会话，请从首页连接后再添加转发
                </div>
              )}

              <div className="flex gap-2 pt-2">
                <button
                  onClick={() => setShowAdd(false)}
                  className="flex-1 rounded-md border py-1.5 text-xs hover:bg-accent"
                >
                  取消
                </button>
                <button
                  onClick={handleAdd}
                  disabled={!sessionId}
                  className="flex-1 rounded-md bg-primary py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                >
                  创建
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function KindBadge({ kind }: { kind: string }) {
  const icon = kind === "dynamic" ? Shield : kind === "remote" ? Globe : ArrowRightLeft;
  const label = kind === "dynamic" ? "动态" : kind === "remote" ? "远程" : "本地";
  const Icon = icon;
  return (
    <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium">
      <Icon className="h-3 w-3" />
      {label}
    </span>
  );
}
