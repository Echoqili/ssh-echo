import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { readFileSync } from "node:fs";

const packageJson = JSON.parse(readFileSync("./package.json", "utf-8"));

// Tauri 推荐的 Vite 配置
// https://tauri.app/v1/guides/getting-started/setup/vite/
export default defineConfig({
  plugins: [react()],

  define: {
    "import.meta.env.VITE_APP_VERSION": JSON.stringify(packageJson.version),
  },

  // 防止 Vite 在文件变更时清除终端屏幕
  clearScreen: false,

  // Tauri 在开发模式下使用固定的端口
  server: {
    port: 1420,
    strictPort: true,
    host: false,
    hmr: {
      protocol: "ws",
      host: "localhost",
      port: 1421,
    },
    watch: {
      // 忽略 Rust 文件变更
      ignored: ["**/src-tauri/**"],
    },
  },

  // 路径别名
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },

  // 环境变量前缀
  envPrefix: ["VITE_", "TAURI_ENV_*"],

  // 构建选项
  build: {
    target: "es2022",
    minify: !process.env.TAURI_ENV_DEBUG ? "esbuild" : false,
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
    chunkSizeWarningLimit: 1500, // 允许 Monaco Editor 的大 chunk
    rollupOptions: {
      output: {
        manualChunks: {
          // 拆分大型库以改善加载性能
          "monaco-editor": ["monaco-editor", "@monaco-editor/react"],
          "xterm": ["@xterm/xterm", "@xterm/addon-fit", "@xterm/addon-webgl"],
          "react-vendor": ["react", "react-dom", "react-router-dom"],
        },
      },
    },
  },
});