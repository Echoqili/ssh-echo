import type { ITheme } from "@xterm/xterm";

/**
 * 终端配色预设
 *
 * - `auto`：跟随应用主题（浅色→VS Light，深色→VS Dark）
 * - 命名主题：固定配色，不随应用主题变化
 *
 * 参考：VS Code / Solarized / Dracula / Monokai / GitHub / One Dark / Tomorrow Night / Xshell 官方配色
 */
export type TerminalThemeName =
  | "auto"
  | "vs-dark"
  | "vs-light"
  | "solarized-dark"
  | "solarized-light"
  | "dracula"
  | "monokai"
  | "github-dark"
  | "github-light"
  | "one-dark"
  | "tomorrow-night"
  | "xshell";

export interface TerminalThemePreset {
  name: TerminalThemeName;
  /** i18n key，位于 settings.terminalTheme.<name> */
  labelKey: string;
  /** 是否为深色主题（用于"auto"模式匹配 + 设置页预览底色） */
  dark: boolean;
  theme: ITheme;
}

// VS Code Dark+（与原 darkTheme 一致）
const VS_DARK: ITheme = {
  background: "#1e1e1e",
  foreground: "#d4d4d4",
  cursor: "#ffffff",
  cursorAccent: "#000000",
  selectionBackground: "rgba(255, 255, 255, 0.3)",
  black: "#000000",
  red: "#cd3131",
  green: "#0dbc79",
  yellow: "#e5e510",
  blue: "#2472c8",
  magenta: "#bc3fbc",
  cyan: "#11a8cd",
  white: "#e5e5e5",
  brightBlack: "#666666",
  brightRed: "#f14c4c",
  brightGreen: "#23d18b",
  brightYellow: "#f5f543",
  brightBlue: "#3b8eea",
  brightMagenta: "#d670d6",
  brightCyan: "#29b8db",
  brightWhite: "#ffffff",
};

// VS Code Light（与原 lightTheme 一致）
const VS_LIGHT: ITheme = {
  background: "#ffffff",
  foreground: "#1e1e1e",
  cursor: "#000000",
  cursorAccent: "#ffffff",
  selectionBackground: "rgba(0, 0, 0, 0.2)",
  black: "#000000",
  red: "#cd3131",
  green: "#00bc00",
  yellow: "#949800",
  blue: "#0451a5",
  magenta: "#bc05bc",
  cyan: "#0598bc",
  white: "#555555",
  brightBlack: "#666666",
  brightRed: "#cd3131",
  brightGreen: "#14ce14",
  brightYellow: "#b5ba00",
  brightBlue: "#0451a5",
  brightMagenta: "#c05bcd",
  brightCyan: "#0598bc",
  brightWhite: "#a5a5a5",
};

// Solarized Dark
const SOLARIZED_DARK: ITheme = {
  background: "#002b36",
  foreground: "#839496",
  cursor: "#eee8d5",
  cursorAccent: "#002b36",
  selectionBackground: "rgba(131, 148, 150, 0.3)",
  black: "#073642",
  red: "#dc322f",
  green: "#859900",
  yellow: "#b58900",
  blue: "#268bd2",
  magenta: "#d33682",
  cyan: "#2aa198",
  white: "#eee8d5",
  brightBlack: "#586e75",
  brightRed: "#cb4b16",
  brightGreen: "#586e75",
  brightYellow: "#657b83",
  brightBlue: "#839496",
  brightMagenta: "#6c71c4",
  brightCyan: "#93a1a1",
  brightWhite: "#fdf6e3",
};

// Solarized Light
const SOLARIZED_LIGHT: ITheme = {
  background: "#fdf6e3",
  foreground: "#657b83",
  cursor: "#073642",
  cursorAccent: "#fdf6e3",
  selectionBackground: "rgba(238, 232, 213, 0.6)",
  black: "#073642",
  red: "#dc322f",
  green: "#859900",
  yellow: "#b58900",
  blue: "#268bd2",
  magenta: "#d33682",
  cyan: "#2aa198",
  white: "#eee8d5",
  brightBlack: "#586e75",
  brightRed: "#cb4b16",
  brightGreen: "#586e75",
  brightYellow: "#657b83",
  brightBlue: "#839496",
  brightMagenta: "#6c71c4",
  brightCyan: "#93a1a1",
  brightWhite: "#fdf6e3",
};

// Dracula
const DRACULA: ITheme = {
  background: "#282a36",
  foreground: "#f8f8f2",
  cursor: "#f8f8f2",
  cursorAccent: "#282a36",
  selectionBackground: "rgba(68, 71, 90, 0.6)",
  black: "#21222c",
  red: "#ff5555",
  green: "#50fa7b",
  yellow: "#f1fa8c",
  blue: "#bd93f9",
  magenta: "#ff79c6",
  cyan: "#8be9fd",
  white: "#f8f8f2",
  brightBlack: "#6272a4",
  brightRed: "#ff6e67",
  brightGreen: "#69ff94",
  brightYellow: "#ffffa5",
  brightBlue: "#d6acff",
  brightMagenta: "#ff92d0",
  brightCyan: "#a4ffff",
  brightWhite: "#ffffff",
};

// Monokai
const MONOKAI: ITheme = {
  background: "#272822",
  foreground: "#f8f8f2",
  cursor: "#f8f8f0",
  cursorAccent: "#272822",
  selectionBackground: "rgba(73, 72, 62, 0.6)",
  black: "#272822",
  red: "#f92672",
  green: "#a6e22e",
  yellow: "#f4bf75",
  blue: "#66d9ef",
  magenta: "#ae81ff",
  cyan: "#a1efe4",
  white: "#f8f8f2",
  brightBlack: "#75715e",
  brightRed: "#f92672",
  brightGreen: "#a6e22e",
  brightYellow: "#f4bf75",
  brightBlue: "#66d9ef",
  brightMagenta: "#ae81ff",
  brightCyan: "#a1efe4",
  brightWhite: "#f9f8f5",
};

// GitHub Dark
const GITHUB_DARK: ITheme = {
  background: "#0d1117",
  foreground: "#c9d1d9",
  cursor: "#c9d1d9",
  cursorAccent: "#0d1117",
  selectionBackground: "rgba(56, 139, 253, 0.4)",
  black: "#484f58",
  red: "#ff7b72",
  green: "#3fb950",
  yellow: "#d29922",
  blue: "#58a6ff",
  magenta: "#bc8cff",
  cyan: "#39c5cf",
  white: "#b1bac4",
  brightBlack: "#6e7681",
  brightRed: "#ffa198",
  brightGreen: "#56d364",
  brightYellow: "#e3b341",
  brightBlue: "#79c0ff",
  brightMagenta: "#d2a8ff",
  brightCyan: "#56d4dd",
  brightWhite: "#f0f6fc",
};

// GitHub Light
const GITHUB_LIGHT: ITheme = {
  background: "#ffffff",
  foreground: "#24292f",
  cursor: "#24292f",
  cursorAccent: "#ffffff",
  selectionBackground: "rgba(4, 83, 181, 0.15)",
  black: "#24292f",
  red: "#cf222e",
  green: "#116329",
  yellow: "#4d2d00",
  blue: "#0969da",
  magenta: "#8250df",
  cyan: "#1b7c83",
  white: "#6e7781",
  brightBlack: "#57606a",
  brightRed: "#a40e26",
  brightGreen: "#1a7f37",
  brightYellow: "#633c01",
  brightBlue: "#218bff",
  brightMagenta: "#a475f9",
  brightCyan: "#3192aa",
  brightWhite: "#8c959f",
};

// One Dark
const ONE_DARK: ITheme = {
  background: "#282c34",
  foreground: "#abb2bf",
  cursor: "#abb2bf",
  cursorAccent: "#282c34",
  selectionBackground: "rgba(61, 68, 81, 0.6)",
  black: "#282c34",
  red: "#e06c75",
  green: "#98c379",
  yellow: "#e5c07b",
  blue: "#61afef",
  magenta: "#c678dd",
  cyan: "#56b6c2",
  white: "#abb2bf",
  brightBlack: "#5c6370",
  brightRed: "#e06c75",
  brightGreen: "#98c379",
  brightYellow: "#e5c07b",
  brightBlue: "#61afef",
  brightMagenta: "#c678dd",
  brightCyan: "#56b6c2",
  brightWhite: "#ffffff",
};

// Tomorrow Night
const TOMORROW_NIGHT: ITheme = {
  background: "#1d1f21",
  foreground: "#c5c8c6",
  cursor: "#c5c8c6",
  cursorAccent: "#1d1f21",
  selectionBackground: "rgba(45, 48, 51, 0.6)",
  black: "#1d1f21",
  red: "#cc6666",
  green: "#b5bd68",
  yellow: "#f0c674",
  blue: "#81a2be",
  magenta: "#b294bb",
  cyan: "#8abeb7",
  white: "#c5c8c6",
  brightBlack: "#666666",
  brightRed: "#d54e53",
  brightGreen: "#b9ca4a",
  brightYellow: "#e7c547",
  brightBlue: "#7aa6da",
  brightMagenta: "#c397d8",
  brightCyan: "#70c0b1",
  brightWhite: "#ffffff",
};

// Xshell 默认（黑底绿字风格，国内常见）
const XSHELL: ITheme = {
  background: "#000000",
  foreground: "#00ff00",
  cursor: "#00ff00",
  cursorAccent: "#000000",
  selectionBackground: "rgba(0, 255, 0, 0.25)",
  black: "#000000",
  red: "#ff0000",
  green: "#00ff00",
  yellow: "#ffff00",
  blue: "#0000ff",
  magenta: "#ff00ff",
  cyan: "#00ffff",
  white: "#ffffff",
  brightBlack: "#808080",
  brightRed: "#ff0000",
  brightGreen: "#00ff00",
  brightYellow: "#ffff00",
  brightBlue: "#0000ff",
  brightMagenta: "#ff00ff",
  brightCyan: "#00ffff",
  brightWhite: "#ffffff",
};

export const TERMINAL_THEMES: TerminalThemePreset[] = [
  { name: "auto", labelKey: "settings.terminalTheme.auto", dark: true, theme: VS_DARK },
  { name: "vs-dark", labelKey: "settings.terminalTheme.vs-dark", dark: true, theme: VS_DARK },
  { name: "vs-light", labelKey: "settings.terminalTheme.vs-light", dark: false, theme: VS_LIGHT },
  { name: "solarized-dark", labelKey: "settings.terminalTheme.solarized-dark", dark: true, theme: SOLARIZED_DARK },
  { name: "solarized-light", labelKey: "settings.terminalTheme.solarized-light", dark: false, theme: SOLARIZED_LIGHT },
  { name: "dracula", labelKey: "settings.terminalTheme.dracula", dark: true, theme: DRACULA },
  { name: "monokai", labelKey: "settings.terminalTheme.monokai", dark: true, theme: MONOKAI },
  { name: "github-dark", labelKey: "settings.terminalTheme.github-dark", dark: true, theme: GITHUB_DARK },
  { name: "github-light", labelKey: "settings.terminalTheme.github-light", dark: false, theme: GITHUB_LIGHT },
  { name: "one-dark", labelKey: "settings.terminalTheme.one-dark", dark: true, theme: ONE_DARK },
  { name: "tomorrow-night", labelKey: "settings.terminalTheme.tomorrow-night", dark: true, theme: TOMORROW_NIGHT },
  { name: "xshell", labelKey: "settings.terminalTheme.xshell", dark: true, theme: XSHELL },
];

const THEME_MAP: Record<TerminalThemeName, ITheme> = Object.fromEntries(
  TERMINAL_THEMES.map((p) => [p.name, p.theme]),
) as Record<TerminalThemeName, ITheme>;

/**
 * 解析终端配色
 *
 * @param terminalTheme 终端主题名（"auto" 表示跟随应用主题）
 * @param isDark 当应用为深色（auto 模式下由调用方计算系统偏好）
 */
export function resolveTerminalTheme(
  terminalTheme: TerminalThemeName,
  isDark: boolean,
): ITheme {
  if (terminalTheme === "auto") {
    return isDark ? VS_DARK : VS_LIGHT;
  }
  return THEME_MAP[terminalTheme];
}

export function getTerminalPreset(name: TerminalThemeName): TerminalThemePreset | undefined {
  return TERMINAL_THEMES.find((p) => p.name === name);
}
