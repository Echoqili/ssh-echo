#!/usr/bin/env node
/** Explicit release-binary budget: 128 MiB by default; override with
 * --max-bytes or BINARY_SIZE_LIMIT_BYTES. Missing files fail the gate. */
import { existsSync, statSync } from "node:fs";
import path from "node:path";

try {
  let binary;
  let budget = Number(process.env.BINARY_SIZE_LIMIT_BYTES || 128 * 1024 * 1024);
  for (let index = 2; index < process.argv.length; index += 2) {
    const flag = process.argv[index];
    const value = process.argv[index + 1];
    if (!value || !["--binary", "--max-bytes"].includes(flag)) throw new Error(`Invalid argument: ${flag}`);
    if (flag === "--binary") binary = value;
    else budget = Number(value);
  }
  if (!Number.isSafeInteger(budget) || budget <= 0) throw new Error("Budget must be a positive integer in bytes.");
  if (!binary) {
    const target = process.env.CARGO_BUILD_TARGET || ({ win32: "x86_64-pc-windows-msvc", linux: "x86_64-unknown-linux-gnu", darwin: `${process.arch === "arm64" ? "aarch64" : "x86_64"}-apple-darwin` })[process.platform];
    const name = process.platform === "win32" ? "ssh-echo.exe" : "ssh-echo";
    const candidates = [path.join("src-tauri", "target", target || "", "release", name), path.join("src-tauri", "target", "release", name)];
    binary = candidates.find(existsSync) || candidates[0];
  }
  if (!existsSync(binary)) throw new Error(`Release binary is missing: ${binary}`);
  const metadata = statSync(binary);
  if (!metadata.isFile() || metadata.size === 0) throw new Error(`Release binary is not a non-empty file: ${binary}`);
  console.log(`${path.resolve(binary)}: ${metadata.size} bytes; budget ${budget} bytes`);
  if (metadata.size > budget) throw new Error(`Binary exceeds size budget by ${metadata.size - budget} bytes.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
