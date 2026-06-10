/**
 * SSH ECHO Logo 组件
 *
 * 设计理念：终端窗口 + 信号波纹，传达"SSH 连接"的核心意象
 * - 左侧：圆角终端窗口（暗色底 + 绿色光标闪烁线）
 * - 右侧：两道弧形信号波纹（代表 echo/回声）
 */
export function AppLogo({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
    >
      {/* 终端窗口 */}
      <rect x="2" y="6" width="20" height="20" rx="3" className="fill-foreground" opacity="0.9" />
      {/* 标题栏三个点 */}
      <circle cx="6.5" cy="9.5" r="1" className="fill-red-400" />
      <circle cx="10" cy="9.5" r="1" className="fill-yellow-400" />
      <circle cx="13.5" cy="9.5" r="1" className="fill-green-400" />
      {/* 光标行 */}
      <rect x="6" y="14" width="8" height="2" rx="0.5" className="fill-green-400" opacity="0.9" />
      <rect x="6" y="18" width="5" height="2" rx="0.5" className="fill-green-400" opacity="0.5" />
      {/* 信号波纹（echo） */}
      <path
        d="M24 14a6 6 0 0 1 0 8"
        className="stroke-primary"
        strokeWidth="1.8"
        strokeLinecap="round"
        opacity="0.7"
      />
      <path
        d="M27 11a10 10 0 0 1 0 14"
        className="stroke-primary"
        strokeWidth="1.8"
        strokeLinecap="round"
        opacity="0.4"
      />
    </svg>
  );
}
