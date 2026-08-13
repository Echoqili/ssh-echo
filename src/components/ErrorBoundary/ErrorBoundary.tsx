import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RefreshCw, Home, Bug } from "lucide-react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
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
      <ErrorFallback
        error={error}
        showDetails={showDetails}
        onToggleDetails={() => this.setState((s) => ({ showDetails: !s.showDetails }))}
        onReset={this.reset}
      />
    );
  }
}

// 与 ErrorBoundary 同文件并列定义辅助展示组件；react-refresh 对「类组件 + 函数组件」同文件会误报，
// 该警告为良性，显式关闭以免阻塞 --max-warnings 0 的 lint CI 门禁。
// eslint-disable-next-line react-refresh/only-export-components
function ErrorFallback({
  error,
  showDetails,
  onToggleDetails,
  onReset,
}: {
  error: Error;
  showDetails: boolean;
  onToggleDetails: () => void;
  onReset: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div
      role="alert"
      className="flex min-h-screen flex-col items-center justify-center bg-background p-6"
    >
      <div className="w-full max-w-lg space-y-4 rounded-lg border bg-card p-6 shadow-lg">
        <div className="flex items-center gap-3">
          <AlertTriangle className="h-6 w-6 text-destructive" />
          <h1 className="text-lg font-semibold">{t("errorBoundary.title")}</h1>
        </div>
        <p className="text-sm text-muted-foreground">
          {t("errorBoundary.description")}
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
            onClick={onReset}
            className="flex h-9 items-center gap-1.5 rounded bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {t("errorBoundary.reload")}
          </button>
          <Link
            to="/"
            onClick={onReset}
            className="flex h-9 items-center gap-1.5 rounded border bg-background px-3 text-sm hover:bg-accent"
          >
            <Home className="h-3.5 w-3.5" />
            {t("errorBoundary.backHome")}
          </Link>
          <button
            onClick={onToggleDetails}
            className="flex h-9 items-center gap-1.5 rounded border bg-background px-3 text-sm hover:bg-accent"
          >
            <Bug className="h-3.5 w-3.5" />
            {showDetails ? t("errorBoundary.hideDetails") : t("errorBoundary.showDetails")}
            {t("errorBoundary.details")}
          </button>
        </div>
      </div>
    </div>
  );
}
