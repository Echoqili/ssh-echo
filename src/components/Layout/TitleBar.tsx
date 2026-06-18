import { getCurrentWindow } from "@tauri-apps/api/window";
import { AppLogo } from "./AppLogo";

/**
 * 标题栏
 *
 * 自定义标题栏（macOS 上使用 traffic light buttons，Windows/Linux 全自定义）
 * 支持窗口拖动
 */
export function TitleBar() {
  const appWindow = (() => {
    try {
      return getCurrentWindow();
    } catch {
      return null;
    }
  })();

  const startDragging = () => {
    appWindow?.startDragging();
  };

  return (
    <header
      data-tauri-drag-region
      onMouseDown={startDragging}
      className="flex h-9 shrink-0 items-center justify-between border-b bg-card px-3 select-none"
    >
      <div className="flex items-center gap-2 text-sm font-medium">
        <AppLogo className="h-5 w-5" />
        <span>SSH ECHO</span>
      </div>
      <div className="flex items-center gap-1">
        {/* 系统窗口控制由 Tauri 处理 */}
      </div>
    </header>
  );
}
