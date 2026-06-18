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
});
