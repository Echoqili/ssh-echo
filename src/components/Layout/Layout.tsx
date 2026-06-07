import { Outlet } from "react-router-dom";
import { Sidebar } from "./Sidebar";
import { StatusBar } from "./StatusBar";
import { TitleBar } from "./TitleBar";

/**
 * 主布局
 *
 * 设计：
 * - 三栏式：标题栏 + 侧边栏 + 主内容 + 状态栏
 * - 标题栏可拖动（macOS 隐藏原生标题）
 * - 侧边栏可折叠
 */
export function Layout() {
  return (
    <div className="flex h-screen w-screen flex-col bg-background text-foreground">
      <TitleBar />
      <div className="flex flex-1 overflow-hidden">
        <Sidebar />
        <main className="flex-1 overflow-hidden">
          <Outlet />
        </main>
      </div>
      <StatusBar />
    </div>
  );
}
