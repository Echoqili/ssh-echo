import { Link } from "react-router-dom";
import { ArrowLeft, Container, Box, Layers, Activity } from "lucide-react";

/**
 * 容器管理（占位）
 *
 * 通过 SSH 连接远程 Docker daemon / K8s API
 * 零本地 Docker 依赖
 */
export function DockerPage() {
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b bg-card/50 px-3">
        <Link
          to="/"
          className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent"
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <h1 className="text-sm font-medium">容器管理</h1>
      </div>

      <div className="flex flex-1 overflow-hidden">
        <div className="w-48 shrink-0 overflow-y-auto border-r bg-card/30 p-2">
          <div className="space-y-1 text-sm">
            {[
              { icon: Container, label: "容器", count: 0 },
              { icon: Box, label: "镜像", count: 0 },
              { icon: Layers, label: "Compose", count: 0 },
              { icon: Activity, label: "监控", count: 0 },
            ].map((item) => (
              <div
                key={item.label}
                className="flex items-center gap-2 rounded px-2 py-1.5 transition-colors hover:bg-accent"
              >
                <item.icon className="h-3.5 w-3.5 text-blue-500" />
                <span className="flex-1">{item.label}</span>
                <span className="text-[10px] text-muted-foreground">{item.count}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-1 items-center justify-center">
          <div className="text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
              <Container className="h-6 w-6 text-muted-foreground" />
            </div>
            <h2 className="text-lg font-medium">容器管理</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              通过 SSH 远程管理 Docker / K8s
              <br />
              实时日志、资源监控、镜像管理
            </p>
            <div className="mt-4 inline-flex items-center gap-1 rounded-full border bg-card px-3 py-1 text-xs text-muted-foreground">
              <span className="h-1.5 w-1.5 rounded-full bg-yellow-500" />
              计划在 v0.6 实现
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
