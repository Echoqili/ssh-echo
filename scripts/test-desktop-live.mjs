#!/usr/bin/env node
/** Opt-in Windows native WebView2 test. No mocked invoke/event implementation.
 * Requires a fresh debug app embedding production assets. Credentials default to the
 * existing local test script fixture; SSH_TEST_HOST/USER/PASSWORD/PORT override.
 * Remote debugging is enabled only in this spawned process and its children.
 */
import { chromium, expect } from "@playwright/test";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, mkdtempSync, readFileSync, writeFileSync, realpathSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";

if (process.platform !== "win32")
  throw new Error("Native desktop test requires Windows and WebView2.");
const exe = path.resolve(
  process.env.SSH_DESKTOP_EXE || "src-tauri/target/debug/ssh-echo.exe",
);
if (!existsSync(exe))
  throw new Error("Build the native debug app before running this test.");
const server = createServer();
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
await new Promise((resolve) => server.close(resolve));
let browser, page;
const sessions = [];
const failures = [];
const token = randomUUID().replaceAll("-", "");
const remotePath = path.posix.join(
  process.env.SSH_TEST_REMOTE_DIR || "/tmp",
  `ssh-echo-desktop-${token}.bin`,
);
const fileUiDir = path.posix.join(process.env.SSH_TEST_REMOTE_DIR || "/tmp", `ssh-echo-ui-${token}`);
const fileUiPaths = [];
let localFileUiDir;

// Reuse the existing developer test fixture, never print its credentials.
const fixtureSource = readFileSync(
  new URL("./test-ssh.mjs", import.meta.url),
  "utf8",
);
function fixture(name) {
  const value = fixtureSource.match(
    new RegExp(`const ${name} = process\\.argv\\[\\d+\\] \\|\\| "([^"]+)"`),
  )?.[1];
  if (!value)
    throw new Error(
      `Missing ${name} fixture; configure SSH_TEST_* explicitly.`,
    );
  return value;
}
const config = {
  name: `Desktop-${token.slice(0, 8)}`,
  host: process.env.SSH_TEST_HOST || fixture("HOST"),
  port: Number(process.env.SSH_TEST_PORT || 22),
  user: process.env.SSH_TEST_USER || fixture("USER"),
  auth_method: "password",
  password: process.env.SSH_TEST_PASSWORD || fixture("PASSWORD"),
};
const profile = mkdtempSync(path.join(os.tmpdir(), "ssh-echo-desktop-"));
const child = spawn(exe, [], {
  windowsHide: true,
  stdio: "ignore",
  env: {
    ...process.env,
    SSH_ECHO_TEST_CDP_PORT: String(port),
    WEBVIEW2_USER_DATA_FOLDER: profile,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-address=127.0.0.1 --remote-debugging-port=${port}`,
  },
});
async function within(promise, ms, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(label)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
async function invoke(cmd, args = {}, timeout = 15000) {
  return within(
    page.evaluate(
      async ({ cmd, args }) => {
        try {
          return await window.__TAURI_INTERNALS__.invoke(cmd, args);
        } catch (error) {
          throw new Error(
            `${cmd}: ${typeof error === "string" ? error : JSON.stringify(error)}`,
          );
        }
      },
      { cmd, args },
    ),
    timeout,
    `${cmd} timed out`,
  );
}
try {
  const deadline = Date.now() + 30000;
  let endpoint;
  let lastProbe;
  while (Date.now() < deadline) {
    if (child.exitCode !== null)
      throw new Error("Native app exited before WebView2 became ready.");
    try {
      endpoint = (
        await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()
      ).webSocketDebuggerUrl;
      break;
    } catch (err) {
      lastProbe = String(err);
      await delay(200);
    }
  }
  if (!endpoint)
    throw new Error(
      `WebView2 CDP unavailable; check installed runtime and process flags. Last probe: ${lastProbe}`,
    );
  browser = await chromium.connectOverCDP(endpoint);
  const context = browser.contexts()[0];
  page =
    context.pages()[0] ||
    (await context.waitForEvent("page", { timeout: 15000 }));
  await page.waitForFunction(() => Boolean(window.__TAURI_INTERNALS__?.invoke));
  page.on("pageerror", error => failures.push(error.message));
  if (process.env.SSH_DESKTOP_SAVE_PROBE === "1") {
    localFileUiDir = mkdtempSync(path.join(os.tmpdir(), "ssh-echo-file-ui-"));
    const destination = path.join(localFileUiDir, "save-probe.bin");
    const probe = promisify(execFile)("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.resolve("scripts/save-dialog-live.ps1"), "-AppPid", String(child.pid), "-SavePath", destination], { windowsHide: true, timeout: 25000 });
    const selection = invoke("plugin:dialog|save", { options: { title: "SSH ECHO isolated save probe", defaultPath: "save-probe.bin" } }, 30000);
    const outcomes = await Promise.allSettled([probe, selection]);
    for (const outcome of outcomes) console.log(outcome.status === "fulfilled" ? outcome.value : (outcome.reason.stdout || String(outcome.reason)));
    if (outcomes.some(outcome => outcome.status === "rejected")) throw new Error("Isolated native Save dialog probe failed");
    const canonical = value => path.join(realpathSync.native(path.dirname(value)), path.basename(value)).toLowerCase();
    if (canonical(outcomes[1].value) !== canonical(destination)) throw new Error("Save dialog did not select the test-owned destination");
    console.log("PASS isolated native Save dialog IPC");
  }
  // Observe real event transport as WebGL output is rendered on a canvas.
  await page.evaluate(async () => {
    const api = window.__TAURI_INTERNALS__;
    window.__desktopLiveOutput = {};
    const handler = api.transformCallback((event) => {
      const { sessionId, data } = event.payload;
      window.__desktopLiveOutput[sessionId] =
        (window.__desktopLiveOutput[sessionId] || "") + data;
    });
    const eventId = await api.invoke("plugin:event|listen", {
      event: "ssh://output",
      target: { kind: "Any" },
      handler,
    });
    window.__desktopLiveUnlisten = () =>
      api.invoke("plugin:event|unlisten", { event: "ssh://output", eventId });
  });
  const connectFromUi = async (name) => {
    await page
      .getByRole("button", { name: /新建连接|New Connection/i })
      .click();
    await page.locator("#name").fill(name);
    await page.locator("#host").fill(config.host);
    await page.locator("#port").fill(String(config.port));
    await page.locator("#user").fill(config.user);
    await page.locator("#pwd").fill(config.password);
    await page
      .getByLabel(/保存到加密连接库|Save to encrypted vault/i)
      .uncheck();
    await page.getByRole("button", { name: /^连接$|^Connect$/i }).click();
    await expect(page).toHaveURL(/\/terminal\//, { timeout: 30000 });
  };
  await connectFromUi(config.name);
  const first = decodeURIComponent(
    new URL(page.url()).pathname.split("/").pop(),
  );
  sessions.push(first);
  const terminal = () => page.locator(`[data-session-id="${first}"]`);
  await expect(terminal().locator(".xterm-helper-textarea")).toBeAttached();
  const output = (id = first) =>
    page.evaluate((id) => window.__desktopLiveOutput[id] || "", id);
  // A startup prompt must arrive through the actual Tauri output listener.
  await expect.poll(() => output(), { timeout: 15000 }).not.toBe("");
  await terminal().locator(".xterm-helper-textarea").fill("");
  await terminal()
    .locator(".xterm-helper-textarea")
    .pressSequentially(`printf 'DESKTOP_%s\\n' '${token}'`, { delay: 2 });
  await terminal().locator(".xterm-helper-textarea").press("Enter");
  await expect
    .poll(() => output(), { timeout: 30000 })
    .toContain(`DESKTOP_${token}`);
  console.log("PASS native UI connect -> Rust SSH -> PTY input/output");
  try {
    const bytes = [0, 255, 1, 128, ...new TextEncoder().encode("桌面 IPC")];
    await invoke("sftp_write_file", {
      sessionId: first,
      path: remotePath,
      contents: bytes,
    });
    const actual = await invoke("sftp_read_file", {
      sessionId: first,
      path: remotePath,
    });
    if (JSON.stringify(actual) !== JSON.stringify(bytes))
      throw new Error("Native IPC SFTP roundtrip mismatch");
    await invoke("sftp_remove_file", { sessionId: first, path: remotePath });
    console.log(
      "PASS native frontend IPC -> Rust SFTP binary roundtrip and cleanup",
    );
  } catch (error) {
    failures.push(String(error));
    console.error(`FAIL native frontend IPC SFTP: ${String(error)}`);
  }
  await page
    .getByRole("button", { name: /返回首页|返回主页|Back to Home/i })
    .click();
  const secondName = `Desktop-second-${token.slice(0, 8)}`;
  await connectFromUi(secondName);
  const second = decodeURIComponent(
    new URL(page.url()).pathname.split("/").pop(),
  );
  sessions.push(second);
  await expect(
    page.locator(`[data-session-id="${second}"] .xterm-helper-textarea`),
  ).toBeAttached();
  await page.evaluate((id) => {
    window.__desktopLiveOutput[id] = "";
  }, first);
  await page.keyboard.press("Control+k");
  await page
    .getByPlaceholder(/搜索页面、会话|Search pages, sessions/i)
    .fill(config.name);
  await page.getByRole("button").filter({ hasText: config.name }).click();
  await expect(terminal()).toBeVisible();
  await expect.poll(() => output(), { timeout: 15000 }).not.toBe("");
  const originalTextarea = await terminal()
    .locator(".xterm-helper-textarea")
    .elementHandle();
  await page.getByText(secondName, { exact: true }).click();
  await page.getByText(config.name, { exact: true }).click();
  await expect(terminal()).toBeVisible();
  if (!(await originalTextarea.evaluate((node) => node.isConnected)))
    throw new Error("Tab switch disposed the original terminal");
  await terminal()
    .locator(".xterm-helper-textarea")
    .pressSequentially(`printf 'RETURN_%s\\n' '${token}'`, { delay: 2 });
  await terminal().locator(".xterm-helper-textarea").press("Enter");
  await expect
    .poll(() => output(), { timeout: 30000 })
    .toContain(`RETURN_${token}`);
  await page.screenshot({ path: "test-results/desktop-live.png" });
  console.log(
    "PASS real tab switch, retained terminal DOM, actual IPC output; screenshot test-results/desktop-live.png",
  );
  if (process.env.SSH_DESKTOP_SPLIT_UI === "1") {
    await terminal().locator(".xterm-helper-textarea").pressSequentially(`SSH_ECHO_LAYOUT_PROBE='${token}'; printf 'LAYOUT_BEFORE_%s\\n' "$SSH_ECHO_LAYOUT_PROBE"`, { delay: 1 });
    await terminal().locator(".xterm-helper-textarea").press("Enter");
    await expect.poll(() => output(), { timeout: 15000 }).toContain(`LAYOUT_BEFORE_${token}`);
    const otherInput = await page.locator(`[data-session-id="${second}"] .xterm-helper-textarea`).elementHandle();
    await page.getByRole("button", { name: /^(水平分割|Split horizontally)$/ }).click();
    await page.getByRole("button").filter({ hasText: secondName }).click();
    await expect(page.locator(`[data-session-id="${second}"]`)).toBeVisible();
    await page.getByRole("button", { name: /^(垂直分割|Split vertically)$/ }).click();
    await page.getByRole("button", { name: /^(垂直分割|Split vertically)$/ }).click();
    if (!(await originalTextarea.evaluate(node => node.isConnected)) || !(await otherInput.evaluate(node => node.isConnected))) {
      throw new Error("Split transition disposed a terminal");
    }
    await terminal().locator(".xterm-helper-textarea").pressSequentially("printf 'LAYOUT_AFTER_%s\\n' \"$SSH_ECHO_LAYOUT_PROBE\"", { delay: 1 });
    await terminal().locator(".xterm-helper-textarea").press("Enter");
    await expect.poll(() => output(), { timeout: 15000 }).toContain(`LAYOUT_AFTER_${token}`);
    await page.screenshot({ path: "test-results/desktop-split-live.png" });
    console.log("PASS native split transitions preserve terminal DOM and remote PTY shell variable");
  }
  if (process.env.SSH_DESKTOP_FILE_UI === "1") {
    await invoke("sftp_create_dir", { sessionId: first, path: fileUiDir });
    localFileUiDir = mkdtempSync(path.join(os.tmpdir(), "ssh-echo-file-ui-"));
    const sourceName = "binary-测试.bin";
    const source = path.join(localFileUiDir, sourceName);
    const fileMiB = Number(process.env.SSH_DESKTOP_FILE_MIB || 8);
    if (!Number.isInteger(fileMiB) || fileMiB < 1 || fileMiB > 64) throw new Error("SSH_DESKTOP_FILE_MIB must be 1..64");
    const payload = Buffer.alloc(fileMiB * 1024 * 1024);
    for (let i = 0; i < payload.length; i++) payload[i] = (i * 31 + (i >>> 8)) & 255;
    writeFileSync(source, payload);
    fileUiPaths.push(path.posix.join(fileUiDir, sourceName));
    await page.getByRole("button", { name: /返回首页|返回主页|Back to Home/i }).click();
    await page.getByRole("button", { name: `SFTP ${config.name}`, exact: true }).click();
    for (const name of fileUiDir.split("/").filter(Boolean)) {
      await page.getByRole("row").filter({ has: page.getByText(name, { exact: true }) }).dblclick();
    }
    const task = name => page.locator("li").filter({ hasText: name }).first();
    if (process.env.SSH_DESKTOP_DOWNLOAD_ONLY === "1") {
      for (let offset = 0; offset < payload.length; offset += 256 * 1024) {
        await invoke("sftp_write_range", { sessionId: first, path: fileUiPaths[0], offset, mode: offset ? "append" : "overwrite", data: Array.from(payload.subarray(offset, offset + 256 * 1024)) });
      }
      await page.getByRole("button", { name: /刷新|Refresh/ }).click();
      console.log("INFO download-only diagnostic: remote fixture created through IPC; upload UI skipped");
    } else {
    await page.locator('input[type="file"]').setInputFiles(source);
    await expect.poll(async () => (await invoke("sftp_stat", { sessionId: first, path: fileUiPaths[0] }))?.size || 0).toBeGreaterThan(0);
    await task(sourceName).getByRole("button", { name: /^(暂停|Pause)$/ }).click();
    await expect(task(sourceName).getByRole("button", { name: /^(继续|Resume)$/ })).toBeVisible();
    const paused = await invoke("sftp_stat", { sessionId: first, path: fileUiPaths[0] });
    if (!(paused.size > 0 && paused.size < payload.length)) throw new Error("Pause did not retain a committed partial upload");
    await task(sourceName).getByRole("button", { name: /^(继续|Resume)$/ }).click();
    await expect(task(sourceName)).toContainText(/成功|Success/, { timeout: 60000 });
    for (let offset = 0; offset < payload.length; offset += 256 * 1024) {
      const actual = Buffer.from(await invoke("sftp_read_range", { sessionId: first, path: fileUiPaths[0], offset, length: Math.min(256 * 1024, payload.length - offset) }));
      if (!actual.equals(payload.subarray(offset, offset + actual.length)) || actual.length === 0) throw new Error("UI upload byte mismatch");
    }
    console.log(`PASS actual SFTP file-input upload, committed pause/resume, ${fileMiB} MiB byte verification`);
    const cancelledName = "cancelled.bin";
    const cancelledSource = path.join(localFileUiDir, cancelledName);
    writeFileSync(cancelledSource, payload);
    const cancelledRemote = path.posix.join(fileUiDir, cancelledName); fileUiPaths.push(cancelledRemote);
    await page.locator('input[type="file"]').setInputFiles(cancelledSource);
    await expect.poll(async () => (await invoke("sftp_stat", { sessionId: first, path: cancelledRemote }))?.size || 0).toBeGreaterThan(0);
    await task(cancelledName).getByRole("button", { name: /取消传输|Cancel transfer/ }).click();
    await expect(task(cancelledName)).toContainText(/已取消|Cancelled/, { timeout: 15000 });
    const cancelled = await invoke("sftp_stat", { sessionId: first, path: cancelledRemote });
    if (!(cancelled.size > 0 && cancelled.size < payload.length)) throw new Error("Cancelled upload did not preserve a partial file");
    console.log("PASS actual SFTP cancel UI preserves committed partial file");
    }
    // Choose destination through the actual Windows Save dialog. This grants only
    // the chosen path through the plugin's existing dynamic filesystem scope.
    await page.getByRole("row").filter({ has: page.getByText(sourceName, { exact: true }) }).click();
    const destination = path.join(localFileUiDir, "download.bin");
    const downloadButton = page.getByRole("button", { name: /^(下载|Download)$/ });
    await expect(downloadButton).toBeEnabled();
    const dialog = promisify(execFile)("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.resolve("scripts/save-dialog-live.ps1"), "-AppPid", String(child.pid), "-SavePath", destination], { windowsHide: true, timeout: 25000 });
    const [, dialogResult] = await Promise.all([downloadButton.click(), dialog]);
    console.log(dialogResult.stdout.trim());
    await expect.poll(() => existsSync(destination) ? readFileSync(destination).length : -1, { timeout: 60000 }).toBe(payload.length);
    if (!readFileSync(destination).equals(payload)) throw new Error("Downloaded local bytes differ after real Save dialog/UI transfer");
    console.log(`PASS actual SFTP download button -> native Save dialog -> local file byte-exact ${fileMiB} MiB roundtrip`);
    await page.screenshot({ path: "test-results/desktop-file-ui.png" });
  }
  if (failures.length) throw new Error(failures.join("\n"));
} catch (error) {
  if (failures.length) console.error("Native page errors:", failures.join("\n"));
  if (page && !page.isClosed()) {
    await within(page.screenshot({ path: "test-results/desktop-failure.png" }), 5000, "failure screenshot timed out").catch(() => {});
  }
  // Playwright errors can carry an accessibility snapshot with password fields.
  // Preserve the diagnostic message without serializing that attached snapshot.
  throw new Error(error instanceof Error ? error.message : String(error));
} finally {
  if (page && !page.isClosed()) {
    await within(
      page.evaluate(() => window.__desktopLiveUnlisten?.()),
      5000,
      "event cleanup timed out",
    ).catch(() => {});
    if (sessions[0]) {
      for (const remote of fileUiPaths) await invoke("sftp_remove_file", { sessionId: sessions[0], path: remote }).catch(() => {});
      if (fileUiPaths.length) await invoke("sftp_remove_dir", { sessionId: sessions[0], path: fileUiDir }).catch(() => {});
    }
    if (sessions[0])
      await invoke("sftp_remove_file", {
        sessionId: sessions[0],
        path: remotePath,
      }).catch(() => {});
    for (const sessionId of sessions)
      await invoke("ssh_disconnect", { sessionId }).catch(() => {});
  }
  if (browser)
    await within(browser.close(), 5000, "CDP close timed out").catch(() => {});
  // Terminate only this process tree, never existing user app sessions.
  if (child.pid)
    await new Promise((resolve) => {
      const stop = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
      stop.on("close", resolve);
      stop.on("error", resolve);
    });
  // Only the exact mkdtemp directory owned by this run may be removed.
  if (
    path.dirname(path.resolve(profile)) === path.resolve(os.tmpdir()) &&
    path.basename(profile).startsWith("ssh-echo-desktop-")
  ) {
    await rm(profile, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    });
  }
  if (localFileUiDir && path.dirname(path.resolve(localFileUiDir)) === path.resolve(os.tmpdir()) && path.basename(localFileUiDir).startsWith("ssh-echo-file-ui-")) {
    await rm(localFileUiDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }

}
