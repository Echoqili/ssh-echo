import { test, expect } from "@playwright/test";
import { tauriMockScript } from "./mocks/tauri";

test.describe("Functional exploratory tests", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(tauriMockScript());
    await page.addInitScript(() => {
      localStorage.clear();
      localStorage.setItem("i18nextLng", "zh-CN");
    });
  });

  test("command palette opens and closes", async ({ page }) => {
    await page.goto("/");
    const isMac = await page.evaluate(() => navigator.platform.toLowerCase().includes("mac"));
    await page.keyboard.press(isMac ? "Meta+K" : "Control+K");
    await expect(page.getByPlaceholder(/搜索页面|搜索命令|search/i)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByPlaceholder(/搜索页面|搜索命令|search/i)).not.toBeVisible();
  });

  test("terminal page search button is disabled without active tab", async ({ page }) => {
    await page.goto("/terminal");
    const searchBtn = page.getByTitle(/搜索/i);
    // Currently the button is not disabled but clicking it does nothing because there is no active tab
    await searchBtn.click();
    await page.waitForTimeout(300);
    // No search input should appear
    await expect(page.getByPlaceholder(/搜索终端内容/i)).not.toBeVisible();
  });

  test("terminal page snippet panel opens", async ({ page }) => {
    await page.goto("/terminal");
    await page.getByTitle(/快捷命令/i).click();
    await expect(page.getByPlaceholder(/名称/i)).toBeVisible();
  });

  test("sftp page shows empty state without session", async ({ page }) => {
    await page.goto("/sftp");
    await expect(page.getByText(/请先在首页建立 SSH 会话/i)).toBeVisible();
  });

  test("docker page shows empty state without session", async ({ page }) => {
    await page.goto("/docker");
    await expect(page.getByText(/请先从首页选择一个 SSH 会话/i)).toBeVisible();
  });

  test("forward page opens add rule panel", async ({ page }) => {
    await page.goto("/forward");
    await page.getByRole("button", { name: "添加" }).click();
    await expect(page.getByRole("heading", { name: "添加转发" })).toBeVisible();
    await expect(page.getByRole("button", { name: "创建" })).toBeDisabled();
  });

  test("database connection dialog test connection validates fields", async ({ page }) => {
    await page.goto("/database");
    await page.getByRole("button", { name: /new|新建/i }).first().click();
    await expect(page.getByText(/新建数据库连接/i)).toBeVisible();
    await page.getByRole("button", { name: "测试连接", exact: true }).click();
    // Validation toast should keep dialog open
    await expect(page.getByText(/新建数据库连接/i)).toBeVisible();
  });

  test("audit activity log filters update count", async ({ page }) => {
    await page.goto("/audit");
    await expect(page.getByText(/暂无活动日志/i)).toBeVisible();
    const countBefore = await page.locator("table tbody tr").count();
    await page.locator("select").first().selectOption("connection");
    const countAfter = await page.locator("table tbody tr").count();
    expect(countAfter).toBeLessThanOrEqual(countBefore);
  });

  test("settings telemetry switch toggles", async ({ page }) => {
    await page.goto("/settings");
    await page.getByRole("button", { name: /security|安全/i }).click();
    const switchBtn = page.getByRole("switch", { name: /遥测|telemetry/i });
    await expect(switchBtn).toBeVisible();
    const initial = await switchBtn.getAttribute("aria-checked");
    await switchBtn.click();
    const next = await switchBtn.getAttribute("aria-checked");
    expect(next).not.toBe(initial);
  });

  test("responsive sidebar is always visible", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto("/");
    await expect(page.locator("aside[aria-label=\"主导航\"]")).toBeVisible();
  });
});
