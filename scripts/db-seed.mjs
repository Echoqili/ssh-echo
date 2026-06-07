#!/usr/bin/env node
/**
 * SSH Echo - 数据库种子脚本统一入口
 *
 * 跨平台：根据操作系统调用 PowerShell（Windows）或 Bash（Unix）
 *
 * 用法：
 *   node scripts/db-seed.mjs           # 启动 + 灌入
 *   node scripts/db-seed.mjs reset     # 重置数据
 *   node scripts/db-seed.mjs stop      # 停止容器
 *   node scripts/db-seed.mjs logs      # 查看日志
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

const __dirname = dirname(fileURLToPath(import.meta.url));
const isWindows = process.platform === "win32";
const action = process.argv[2] || "up";

const scriptFile = isWindows ? "db-seed.ps1" : "db-seed.sh";
const scriptPath = join(__dirname, scriptFile);

if (!existsSync(scriptPath)) {
  console.error(`✗ 未找到 ${scriptPath}`);
  process.exit(1);
}

let cmd, args;
if (isWindows) {
  cmd = "powershell";
  args = [
    "-NoProfile",
    "-ExecutionPolicy", "Bypass",
    "-File", scriptPath,
    action,
  ];
} else {
  cmd = "bash";
  args = [scriptPath, action];
}

const child = spawn(cmd, args, {
  stdio: "inherit",
  shell: false,
});

child.on("exit", (code) => {
  process.exit(code ?? 0);
});

child.on("error", (err) => {
  console.error(`✗ 启动失败: ${err.message}`);
  process.exit(1);
});
