import { expect, test } from "@playwright/test";
import { tauriMockScript } from "./mocks/tauri";

test("split transitions preserve real xterm nodes, input and pane geometry (mock IPC)", async ({ page }) => {
  test.setTimeout(60_000);
  await page.addInitScript(`${tauriMockScript()}
    window.__splitStats = { starts: {}, writes: {}, next: 0 };
    const original = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      const stats = window.__splitStats;
      if (cmd === 'ssh_connect') return 'split-' + (++stats.next);
      if (cmd === 'ssh_start_shell') stats.starts[args.sessionId] = (stats.starts[args.sessionId] || 0) + 1;
      if (cmd === 'ssh_write_shell') (stats.writes[args.sessionId] ||= []).push(args.data);
      return original(cmd, args);
    };
  `);
  await page.goto("/");
  let connectionCount = 0;
  const connect = async (name: string) => {
    await page.getByRole("button", { name: /新建连接|New Connection/i }).click();
    await page.locator("#name").fill(name);
    await page.locator("#host").fill("test.invalid");
    await page.locator("#user").fill("test");
    await page.locator("#pwd").fill("test-only");
    await page.getByLabel(/保存到加密连接库|Save to encrypted vault/i).uncheck();
    await page.getByRole("button", { name: /^(连接|Connect)$/ }).click();
    await expect(page).toHaveURL(new RegExp(`/terminal/split-${++connectionCount}$`));
  };
  await connect("Layout-A");
  await page.getByRole("button", { name: /返回首页|返回主页|Back to Home/i }).click();
  await connect("Layout-B");
  await page.keyboard.press("Control+k");
  await page.getByPlaceholder(/搜索页面、会话|Search pages, sessions/i).fill("Layout-A");
  await page.getByRole("dialog").getByRole("button").filter({ hasText: "Layout-A" }).click();
  const primary = page.locator('[data-terminal-pane="split-1"]');
  const secondary = page.locator('[data-terminal-pane="split-2"]');
  const firstInput = await primary.locator(".xterm-helper-textarea").elementHandle();
  const secondInput = await secondary.locator(".xterm-helper-textarea").elementHandle();
  const starts = await page.evaluate(() => JSON.stringify((window as unknown as { __splitStats: unknown }).__splitStats));
  // Connection notifications overlap the right toolbar until dismissed.
  await expect(page.getByText("已连接到 test.invalid", { exact: true })).toHaveCount(0, { timeout: 15_000 });
  await page.getByRole("button", { name: /^(水平分割|Split horizontally)$/ }).click();
  await page.getByRole("button").filter({ hasText: "Layout-B" }).click();
  await expect(secondary).toBeVisible();
  const left = (await primary.boundingBox())!;
  const right = (await secondary.boundingBox())!;
  expect(Math.abs(left.y - right.y)).toBeLessThan(2);
  expect(right.x - left.x - left.width).toBeCloseTo(4, 0);
  const divider = page.locator(".cursor-col-resize");
  const position = (await divider.boundingBox())!;
  await page.mouse.move(position.x + 2, position.y + 20);
  await page.mouse.down();
  await page.mouse.move(left.x + (left.width + right.width + 4) * 0.7, position.y + 20);
  await page.mouse.up();
  expect((await primary.boundingBox())!.width).toBeGreaterThan((await secondary.boundingBox())!.width);
  await page.getByRole("button", { name: /^(垂直分割|Split vertically)$/ }).click();
  const top = (await primary.boundingBox())!;
  const bottom = (await secondary.boundingBox())!;
  expect(bottom.y - top.y - top.height).toBeCloseTo(4, 0);
  await page.getByRole("button", { name: /^(垂直分割|Split vertically)$/ }).click();
  expect(await firstInput!.evaluate(node => node.isConnected)).toBe(true);
  expect(await secondInput!.evaluate(node => node.isConnected)).toBe(true);
  expect(await page.evaluate(() => JSON.stringify((window as unknown as { __splitStats: unknown }).__splitStats))).toBe(starts);
  await primary.locator(".xterm-helper-textarea").pressSequentially("echo retained");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __splitStats: { writes: Record<string, string[]> } }).__splitStats.writes["split-1"]?.join(""))).toContain("echo retained");
});
