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
    // Search button should be disabled when there is no active tab
    await expect(searchBtn).toBeDisabled();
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

  test("ssh keys page shows empty state and opens import dialog", async ({ page }) => {
    await page.goto("/keys");
    // 空状态文案
    await expect(page.getByText(/尚未管理任何 SSH 密钥/i)).toBeVisible();
    // 点击「导入」打开对话框
    await page.getByRole("button", { name: /导入/i }).first().click();
    await expect(page.getByRole("heading", { name: /导入 SSH 密钥/i })).toBeVisible();
    // 名称输入框存在
    await expect(page.getByPlaceholder(/我的密钥/i)).toBeVisible();
    // 路径输入框存在
    await expect(page.getByPlaceholder("~/.ssh/id_ed25519")).toBeVisible();
  });

  test("ssh keys page import validates required fields", async ({ page }) => {
    await page.goto("/keys");
    await page.getByRole("button", { name: /导入/i }).first().click();
    // 未填名称时导入按钮应禁用
    const importBtn = page.locator("button", { hasText: /^导入$/ }).last();
    await expect(importBtn).toBeDisabled();
    // 填入名称后启用
    await page.getByPlaceholder(/我的密钥/i).fill("测试密钥");
    await page.getByPlaceholder("~/.ssh/id_ed25519").fill("/tmp/test_key");
    await expect(importBtn).toBeEnabled();
  });
});
