import { test, expect } from "@playwright/test";

test.describe("Happy Path", () => {
  test("首页加载并显示标题", async ({ page }) => {
    await page.goto("/");
    // Splash 应该已经消失，主标题可见
    await expect(page.getByRole("heading", { name: "SSH ECHO" })).toBeVisible({ timeout: 5000 });
    // 新建连接按钮存在
    await expect(page.getByRole("button", { name: /new|新建/i })).toBeVisible();
  });

  test("导航到设置页", async ({ page }) => {
    await page.goto("/");
    // 点击侧栏设置按钮
    await page.getByRole("link", { name: /settings|设置/i }).click();
    await expect(page).toHaveURL(/\/settings/);
    // 主题切换区存在（当前 E2E 环境渲染为中文）
    await expect(page.getByRole("button", { name: "浅色" })).toBeVisible();
  });

  test("设置页遥测区域可见", async ({ page }) => {
    await page.goto("/settings");
    // 切换到安全分区
    await page.getByRole("button", { name: /security|安全/i }).click();
    // 遥测开关存在
    await expect(page.getByRole("switch", { name: /遥测|telemetry/i })).toBeVisible();
    // Sentry DSN 输入框存在
    await expect(page.getByPlaceholder(/sentry/i)).toBeVisible();
  });

  test("新建连接弹窗打开并显示表单", async ({ page }) => {
    await page.goto("/");
    // 点击新建连接按钮
    await page.getByRole("button", { name: /new|新建/i }).click();
    // 弹窗中应有主机输入框
    await expect(page.getByLabel(/host|主机/i).or(page.getByPlaceholder(/host|主机/i))).toBeVisible({ timeout: 5000 });
    // 端口输入框存在
    await expect(page.getByLabel(/port|端口/i).or(page.getByPlaceholder(/port|端口/i))).toBeVisible();
    // 用户名输入框存在
    await expect(page.getByLabel(/user|用户/i).or(page.getByPlaceholder(/user|用户/i))).toBeVisible();
  });

  test("侧栏导航到各功能页", async ({ page }) => {
    await page.goto("/");
    // 导航到端口转发页
    const forwardLink = page.getByRole("link", { name: /forward|转发/i }).first();
    if (await forwardLink.isVisible()) {
      await forwardLink.click();
      await expect(page).toHaveURL(/\/forward/);
    }
    // 导航到审计页
    await page.goto("/");
    await page.getByRole("link", { name: /audit|审计/i }).click();
    await expect(page).toHaveURL(/\/audit/);
  });

  test("命令面板可通过快捷键打开", async ({ page }) => {
    await page.goto("/");
    // Cmd+K (macOS) 或 Ctrl+K (Windows/Linux)
    const isMac = await page.evaluate(() => navigator.platform.toLowerCase().includes("mac"));
    await page.keyboard.press(isMac ? "Meta+K" : "Control+K");
    // 命令面板应出现搜索输入框
    await expect(page.getByPlaceholder(/search|搜索|command|输入命令/i)).toBeVisible({ timeout: 5000 });
    // Esc 关闭
    await page.keyboard.press("Escape");
  });
});
