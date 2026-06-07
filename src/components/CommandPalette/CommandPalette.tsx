import { useState, useRef, useEffect } from "react";
import { Command, Hash, History, FolderOpen } from "lucide-react";
import { cn } from "@/lib/utils";

export interface Suggestion {
  text: string;
  description?: string;
  source: "history" | "remote" | "file" | "custom";
  frequency?: number;
}

interface CommandPaletteProps {
  open: boolean;
  suggestions: Suggestion[];
  onSelect: (suggestion: Suggestion) => void;
  onClose: () => void;
}

/**
 * 命令面板（智能提示 + 历史记录）
 *
 * 触发：Tab 键
 * 智能提示来源：
 * 1. 本地历史（按频率排序）
 * 2. 远程 Shell 命令
 * 3. 文件路径（基于当前 PWD）
 */
export function CommandPalette({
  open,
  suggestions,
  onSelect,
  onClose,
}: CommandPaletteProps) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSelectedIndex(0);
  }, [suggestions]);

  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((i) => Math.min(i + 1, suggestions.length - 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((i) => Math.max(i - 1, 0));
      } else if (e.key === "Enter") {
        e.preventDefault();
        const item = suggestions[selectedIndex];
        if (item) onSelect(item);
      } else if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, suggestions, selectedIndex, onSelect, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-x-0 top-1/3 z-50 mx-auto max-w-2xl px-4">
      <div className="overflow-hidden rounded-lg border bg-card shadow-2xl">
        <div className="flex items-center gap-2 border-b px-3 py-2 text-sm text-muted-foreground">
          <Command className="h-4 w-4" />
          <span>命令提示</span>
          <span className="ml-auto text-xs">{suggestions.length} 项</span>
        </div>
        <div ref={listRef} className="max-h-80 overflow-y-auto">
          {suggestions.length === 0 ? (
            <div className="p-4 text-center text-sm text-muted-foreground">
              暂无建议
            </div>
          ) : (
            suggestions.map((s, i) => (
              <button
                key={i}
                onClick={() => onSelect(s)}
                className={cn(
                  "flex w-full items-center gap-3 px-3 py-2 text-left text-sm transition-colors",
                  i === selectedIndex
                    ? "bg-accent text-accent-foreground"
                    : "hover:bg-accent/50"
                )}
              >
                <SourceIcon source={s.source} />
                <span className="flex-1 truncate font-mono">{s.text}</span>
                {s.description && (
                  <span className="truncate text-xs text-muted-foreground">
                    {s.description}
                  </span>
                )}
                {s.frequency && s.frequency > 1 && (
                  <span className="rounded bg-muted px-1.5 py-0.5 text-xs">
                    ×{s.frequency}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function SourceIcon({ source }: { source: Suggestion["source"] }) {
  switch (source) {
    case "history":
      return <History className="h-4 w-4 text-blue-500" />;
    case "remote":
      return <Command className="h-4 w-4 text-green-500" />;
    case "file":
      return <FolderOpen className="h-4 w-4 text-yellow-500" />;
    default:
      return <Hash className="h-4 w-4 text-muted-foreground" />;
  }
}
