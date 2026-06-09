import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RefreshCw, Home, Bug } from "lucide-react";
import { Link } from "react-router-dom";
import { reportError } from "@/lib/telemetry";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
  showDetails: boolean;
}

/**
 * 全局 ErrorBoundary
 *
 * - 捕获子组件 render 期间的未处理异常
 * - 显示可恢复的 fallback UI（不白屏）
 * - 自动通过 telemetry 上报
 * - "重载" 按钮重置组件树，Zustand 状态保留
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, showDetails: false };

  static getDerivedStateFromError(error: Error): State {
    return { error, showDetails: false };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    reportError(error, {
      componentStack: info.componentStack,
      url: typeof window !== "undefined" ? window.location.href : undefined,
    });
  }

  reset = (): void => {
    this.setState({ error: null, showDetails: false });
  };

  render(): ReactNode {
    const { error, showDetails } = this.state;
    if (!error) return this.props.children;

    return (
      <div
        role="alert"
        className="flex min-h-screen flex-col items-center justify-center bg-background p-6"
      >
        <div className="w-full max-w-lg space-y-4 rounded-lg border bg-card p-6 shadow-lg">
          <div className="flex items-center gap-3">
            <AlertTriangle className="h-6 w-6 text-destructive" />
            <h1 className="text-lg font-semibold">出现了一个未处理的错误</h1>
          </div>
          <p className="text-sm text-muted-foreground">
            应用遇到意外问题，已阻止崩溃。请尝试重载界面；若反复出现，请重启应用。
          </p>

          {showDetails && (
            <pre className="max-h-48 overflow-auto rounded bg-muted p-3 font-mono text-xs">
              {error.name}: {error.message}
              {"\n\n"}
              {error.stack}
            </pre>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={this.reset}
              className="flex h-9 items-center gap-1.5 rounded bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              重载
            </button>
            <Link
              to="/"
              onClick={this.reset}
              className="flex h-9 items-center gap-1.5 rounded border bg-background px-3 text-sm hover:bg-accent"
            >
              <Home className="h-3.5 w-3.5" />
              回首页
            </Link>
            <button
              onClick={() => this.setState((s) => ({ showDetails: !s.showDetails }))}
              className="flex h-9 items-center gap-1.5 rounded border bg-background px-3 text-sm hover:bg-accent"
            >
              <Bug className="h-3.5 w-3.5" />
              {showDetails ? "隐藏" : "查看"}详情
            </button>
          </div>
        </div>
      </div>
    );
  }
}
