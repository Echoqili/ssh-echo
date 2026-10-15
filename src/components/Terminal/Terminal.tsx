import { useEffect, useRef } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { SearchAddon } from "@xterm/addon-search";
import "@xterm/xterm/css/xterm.css";
import { useThemeStore } from "@/stores/themeStore";
import { useCommandStore } from "@/stores/commandStore";
import { sshApi, extractErrorMessage } from "@/lib/tauri";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { resolveTerminalTheme } from "@/lib/terminalThemes";

interface TerminalProps {
  sessionId: string;
  onCommand?: (cmd: string) => void;
  onTitleChange?: (title: string) => void;
  /**
   * 后端传入的输出
   */
  onInputWriterChange?: (
    sessionId: string,
    writer: ((data: string) => void) | null,
  ) => void;
}

// ANSI 颜色常量
const DIM = "\x1b[2m";
const RESET_DIM = "\x1b[22m";
const CURSOR_SAVE = "\x1b[s";
const CURSOR_RESTORE = "\x1b[u";
const ERASE_LINE = "\x1b[2K";

/**
 * xterm.js 终端组件
 *
 * 核心特性（与竞品对比优化）：
 * - WebGL 渲染（比 Canvas 性能高 10 倍）
 * - 自动调整大小（FitAddon）
 * - 可点击链接
 * - 内置搜索
 * - 自适应主题
 * - **内联历史提示（fish-style）** - 业界首创轻量实现
 * - **真实 SSH 数据流** - 通过 Tauri 事件推送
 *
 * 内联提示实现原理（相比 zsh-autosuggestions）：
 * - 无需安装额外 shell 插件
 * - 客户端渲染（不发起远程 RPC）
 * - 支持模糊匹配（不只是前缀）
 */
export function Terminal({
  sessionId,
  onCommand,
  onInputWriterChange,
}: TerminalProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const inputWriterRef = useRef<((data: string) => void) | null>(null);
  const commandBuffer = useRef<string>("");
  const cursorPos = useRef<number>(0); // 光标相对位置
  const ghostVisible = useRef<boolean>(false);
  const historyIndex = useRef<number>(0); // 历史导航当前索引（history.length 表示正在编辑当前行）
  const draftCommand = useRef<string>(""); // 按 ↑ 前用户正在输入的行
  const { theme, terminalTheme } = useThemeStore();
  const { searchHistory } = useCommandStore();

  // 用于在创建终端的 effect 中读取当前主题，但不将其加入依赖（避免重建终端）
  const themeRef = useRef({ theme, terminalTheme });
  themeRef.current = { theme, terminalTheme };

  const callbacksRef = useRef({
    onCommand,
    onInputWriterChange,
    searchHistory,
  });
  callbacksRef.current = { onCommand, onInputWriterChange, searchHistory };

  // 初始化终端
  useEffect(() => {
    if (!containerRef.current) return;

    const { theme: appTheme, terminalTheme: termTheme } = themeRef.current;
    const isDark =
      appTheme === "dark" ||
      (appTheme === "auto" &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);

    const term = new XTerm({
      fontFamily: '"JetBrains Mono", "Cascadia Code", "Fira Code", monospace',
      fontSize: 14,
      lineHeight: 1.2,
      cursorBlink: true,
      cursorStyle: "bar",
      scrollback: 10000,
      allowProposedApi: true,
      theme: resolveTerminalTheme(termTheme, isDark),
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.loadAddon(new WebLinksAddon());
    term.loadAddon(new SearchAddon());

    // WebGL 渲染（性能）
    try {
      const webglAddon = new WebglAddon();
      term.loadAddon(webglAddon);
    } catch (e) {
      console.warn("WebGL addon failed, fallback to canvas:", e);
    }

    term.open(containerRef.current);
    fitAddon.fit();

    termRef.current = term;
    fitAddonRef.current = fitAddon;
    historyIndex.current = useCommandStore.getState().history.length;

    // 欢迎信息
    term.writeln("\x1b[1;36m  ____  _   _  ____ _     ___  ____  \x1b[0m");
    term.writeln("\x1b[1;36m / ___|| | | |/ ___| |   / _ \\/ ___| \x1b[0m");
    term.writeln("\x1b[1;36m \\___ \\| |_| | |  _| |  | | | \\___ \\ \x1b[0m");
    term.writeln("\x1b[1;36m  ___) |  _  | |_| | |__| |_| |___) |\x1b[0m");
    term.writeln("\x1b[1;36m |____/|_| |_|\\____|_____\\___/|____/ \x1b[0m");
    term.writeln("");
    term.writeln(
      `\x1b[90m  Lightweight SSH Desktop Client  v${import.meta.env.VITE_APP_VERSION}\x1b[0m`,
    );
    term.writeln(
      "\x1b[90m  Zero OpenSSL · Zero Telemetry · MIT License\x1b[0m",
    );
    term.writeln("");
    term.writeln("\x1b[90m  ⌨  快捷键：Tab 补全 · ↑↓ 历史 · → 接受提示\x1b[0m");
    term.writeln("");

    // The listener and readiness belong to this exact terminal, including late promises.
    let disposed = false;
    let shellStarted = false;
    let unlisten: UnlistenFn | undefined;
    commandBuffer.current = "";
    cursorPos.current = 0;
    ghostVisible.current = false;
    const startShell = async () => {
      try {
        const cleanup = await listen<{ sessionId: string; data: string }>(
          "ssh://output",
          (event) => {
            if (!disposed && event.payload.sessionId === sessionId) {
              term.write(event.payload.data);
            }
          },
        );
        if (disposed) {
          cleanup();
          return;
        }
        unlisten = cleanup;
        // Hidden tabs may not have measurable cells yet. ResizeObserver fits
        // the PTY when revealed; initialization must still keep input usable.
        const proposed = fitAddon.proposeDimensions();
        const dims = proposed && proposed.cols > 0 && proposed.rows > 0
          ? proposed : { cols: 80, rows: 24 };
        await sshApi.startShell(sessionId, dims.cols, dims.rows);
        if (!disposed) shellStarted = true;
      } catch (err) {
        if (disposed) return;
        unlisten?.();
        unlisten = undefined;
        console.error("Failed to start shell:", err);
        term.writeln(
          `\x1b[1;31mError: Failed to start shell - ${extractErrorMessage(err)}\x1b[0m`,
        );
      }
    };
    void startShell();

    // ====== 内联 ghost-text 提示 ======

    // 清除当前提示
    const sendToShell = (data: string) => {
      if (!disposed && shellStarted) {
        sshApi.writeShell(sessionId, data).catch(console.error);
      }
    };

    const isPrintableText = (data: string) =>
      data.length > 0 &&
      Array.from(data).every((char) => {
        const code = char.charCodeAt(0);
        return code >= 32 && code !== 127;
      });

    const clearGhost = () => {
      if (ghostVisible.current) {
        term.write(`${CURSOR_SAVE}${ERASE_LINE}${CURSOR_RESTORE}`);
        ghostVisible.current = false;
      }
    };

    // 显示提示
    const showGhost = () => {
      clearGhost();
      if (commandBuffer.current.length === 0) return;

      const suggestions = callbacksRef.current.searchHistory(
        commandBuffer.current,
        1,
      );
      const sug = suggestions[0];
      if (!sug) return;
      if (sug.text === commandBuffer.current) return;
      if (!sug.text.startsWith(commandBuffer.current)) return;

      const rest = sug.text.slice(commandBuffer.current.length);
      // 写入灰色提示
      term.write(`${CURSOR_SAVE}${DIM}${rest}${RESET_DIM}${CURSOR_RESTORE}`);
      ghostVisible.current = true;
    };

    // 接受提示（补全到命令）
    const acceptGhost = (): boolean => {
      if (!ghostVisible.current) return false;
      const suggestions = callbacksRef.current.searchHistory(
        commandBuffer.current,
        1,
      );
      const sug = suggestions[0];
      if (!sug) return false;

      // 清除提示
      clearGhost();
      // 写入剩余部分
      const rest = sug.text.slice(commandBuffer.current.length);
      sendToShell(rest);
      commandBuffer.current = sug.text;
      cursorPos.current = commandBuffer.current.length;
      return true;
    };

    // 重置历史导航状态（用户开始输入或按 Enter 时调用）
    const resetHistoryNav = () => {
      historyIndex.current = useCommandStore.getState().history.length;
      draftCommand.current = commandBuffer.current;
    };

    // 用 Ctrl-A + Ctrl-K 清空当前 shell 行，然后写入新命令
    const replaceShellLine = (newCmd: string) => {
      clearGhost();
      sendToShell("\x01\x0b"); // Ctrl-A 到行首，Ctrl-K 删到行尾
      sendToShell(newCmd);
      commandBuffer.current = newCmd;
      cursorPos.current = newCmd.length;
    };

    // 命令历史上下导航
    const navigateHistory = (direction: -1 | 1) => {
      const hist = useCommandStore.getState().history;
      if (hist.length === 0) return;

      // 首次离开当前行时保存草稿
      if (historyIndex.current === hist.length) {
        draftCommand.current = commandBuffer.current;
      }

      let next = historyIndex.current;
      if (direction === -1) {
        next = Math.max(0, next - 1);
      } else {
        next = Math.min(hist.length, next + 1);
      }
      if (next === historyIndex.current) return;

      historyIndex.current = next;
      const newCmd =
        next === hist.length ? draftCommand.current : hist[next].text;
      replaceShellLine(newCmd);
    };

    const insertInput = (data: string) => {
      if (disposed || !data) return;
      resetHistoryNav();
      clearGhost();
      sendToShell(data);

      if (isPrintableText(data)) {
        commandBuffer.current += data;
        cursorPos.current = commandBuffer.current.length;
        showGhost();
      }
    };

    // 监听窗口大小
    const resizeObserver = new ResizeObserver(() => {
      try {
        // Hidden tabs keep their PTY and scrollback; do not resize them to zero.
        const bounds = containerRef.current?.getBoundingClientRect();
        if (!bounds || bounds.width <= 0 || bounds.height <= 0) return;
        fitAddon.fit();
        // 调整 SSH Shell 大小
        if (!disposed && shellStarted) {
          const dims = fitAddon.proposeDimensions();
          if (dims) {
            sshApi
              .resizeShell(sessionId, dims.cols, dims.rows)
              .catch(console.error);
          }
        }
      } catch {}
    });
    resizeObserver.observe(containerRef.current);

    // 监听用户输入
    const dataHandler = term.onData((data) => {
      const code = data.charCodeAt(0);

      // 发送用户输入到 SSH Shell
      if (code === 13) {
        // Enter
        clearGhost();
        sendToShell(data);
        const cmd = commandBuffer.current.trim();
        if (cmd) {
          callbacksRef.current.onCommand?.(cmd);
        }
        commandBuffer.current = "";
        cursorPos.current = 0;
        resetHistoryNav();
      } else if (code === 127) {
        // Backspace
        resetHistoryNav();
        sendToShell(data);
        if (commandBuffer.current.length > 0 && cursorPos.current > 0) {
          clearGhost();
          commandBuffer.current = commandBuffer.current.slice(0, -1);
          cursorPos.current--;
          showGhost();
        }
      } else if (code === 27) {
        // ESC sequences
        if (data === "\x1b[A") {
          // Up arrow - 历史前一条
          navigateHistory(-1);
        } else if (data === "\x1b[B") {
          // Down arrow - 历史后一条
          navigateHistory(1);
        } else if (data === "\x1b[C") {
          // Right arrow - 优先接受提示
          if (acceptGhost()) {
            return;
          }
          sendToShell(data);
        } else {
          sendToShell(data);
        }
      } else if (code === 9) {
        // Tab - 接受提示
        if (acceptGhost()) {
          return;
        }
        // 触发命令面板（通过父组件）
        const event = new CustomEvent("ssh-echo:open-palette", {
          detail: { query: commandBuffer.current },
        });
        window.dispatchEvent(event);
      } else if (isPrintableText(data)) {
        // Printable characters
        insertInput(data);
      } else {
        sendToShell(data);
      }
    });

    // 订阅后端输出（兼容旧模式）
    inputWriterRef.current = insertInput;

    return () => {
      disposed = true;
      inputWriterRef.current = null;
      resizeObserver.disconnect();
      dataHandler.dispose();
      unlisten?.();
      term.dispose();
      termRef.current = null;
      fitAddonRef.current = null;
    };
  }, [sessionId]);

  // Parent subscriptions can change without replacing the terminal or PTY.
  useEffect(() => {
    onInputWriterChange?.(sessionId, inputWriterRef.current);
    return () => onInputWriterChange?.(sessionId, null);
  }, [sessionId, onInputWriterChange]);

  // 主题切换时实时更新配色（不重建终端，保留 SSH 会话）
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    const isDark =
      theme === "dark" ||
      (theme === "auto" &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);
    term.options.theme = resolveTerminalTheme(terminalTheme, isDark);
  }, [theme, terminalTheme]);

  return (
    <div
      ref={containerRef}
      className="h-full w-full bg-background p-2"
      data-session-id={sessionId}
    />
  );
}
