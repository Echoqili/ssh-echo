import { cn } from "@/lib/utils";

interface SkeletonProps {
  variant?: "text" | "card" | "row" | "circle";
  className?: string;
  /** 行数（text/row 变体） */
  lines?: number;
  width?: string;
  height?: string;
}

/**
 * 骨架屏 — 加载占位
 * 使用 Tailwind animate-pulse，不引入额外依赖
 */
export function Skeleton({
  variant = "text",
  className,
  lines = 1,
  width,
  height,
}: SkeletonProps) {
  const base = "animate-pulse rounded bg-muted";

  if (variant === "circle") {
    return (
      <div
        className={cn(base, "h-9 w-9 rounded-full", className)}
        style={width || height ? { width, height } : undefined}
        aria-label="加载中"
      />
    );
  }

  if (variant === "card") {
    return (
      <div
        className={cn("space-y-2 rounded-lg border bg-card p-3", className)}
        aria-label="加载中"
      >
        <div className="flex items-center gap-3">
          <div className={cn(base, "h-9 w-9")} />
          <div className="flex-1 space-y-1.5">
            <div className={cn(base, "h-3.5 w-2/3")} />
            <div className={cn(base, "h-3 w-1/2")} />
          </div>
        </div>
      </div>
    );
  }

  if (variant === "row") {
    return (
      <div className={cn("space-y-1.5 py-1.5", className)} aria-label="加载中">
        <div className={cn(base, "h-3 w-full")} />
        <div className={cn(base, "h-3 w-5/6")} />
      </div>
    );
  }

  // text
  return (
    <div className={cn("space-y-1.5", className)} aria-label="加载中">
      {Array.from({ length: lines }).map((_, i) => (
        <div
          key={i}
          className={cn(base, "h-3")}
          style={{
            width:
              i === lines - 1 && lines > 1 ? "60%" : width ?? "100%",
            height,
          }}
        />
      ))}
    </div>
  );
}
