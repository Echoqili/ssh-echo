import { test, expect } from "@playwright/test";
import { tauriMockScript } from "./mocks/tauri";

/**
 * 功能缺口分析测试
 *
 * 这些测试记录当前产品中尚未完成或仅部分实现的功能。
 * 当功能补齐后，对应测试会失败，提醒更新测试与文档。
 */
test.describe("Gap analysis — documented incomplete features", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(tauriMockScript());
    await page.addInitScript(() => {
      localStorage.clear();
      localStorage.setItem("i18nextLng", "zh-CN");
    });
  });

  test("SFTP 页面明确标示断点续传为待实现", async ({ page }) => {
    await page.goto("/sftp");
    await expect(page.getByText(/已实现/i)).toBeVisible();
    await expect(page.getByText(/待实现|Planned/i)).toBeVisible();
    await expect(page.getByText(/断点续传|Resume transfer/i)).toBeVisible();
  });

  test("命令面板不包含监控或 MCP 入口", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "SSH ECHO" })).toBeVisible();
    const isMac = await page.evaluate(() => navigator.platform.toLowerCase().includes("mac"));
    await page.keyboard.press(isMac ? "Meta+K" : "Control+K");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    // 当前项目有 monitor/mcp 模块但未暴露 UI
    await expect(dialog.getByText(/监控/i)).not.toBeVisible();
    await expect(dialog.getByText(/MCP/i)).not.toBeVisible();
  });

  test("侧边栏导航没有监控页入口", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("aside[aria-label='主导航']")).toBeVisible();
    await expect(page.getByRole("link", { name: /monitor|监控/i })).not.toBeVisible();
  });

  test("Docker 页面在无 SSH 会话时显示空状态", async ({ page }) => {
    await page.goto("/docker");
    await expect(page.getByText(/请先从首页选择一个 SSH 会话/i)).toBeVisible();
  });

  test("数据库页取消查询按钮存在但后端仅 MySQL 实现取消", async ({ page }) => {
    await page.goto("/database");
    // 取消按钮在 UI 中存在；非 MySQL 类型在后端会返回未实现错误
    // 这是一个已知缺口，测试仅验证 UI 状态
    await expect(page.getByText(/暂无连接|no connections/i)).toBeVisible();
  });

  test("数据库连接对话框所有主流数据库类型均可选", async ({ page }) => {
    await page.goto("/database");
    await page.getByRole("button", { name: /new|新建/i }).first().click();
    await expect(page.getByText(/新建数据库连接/i)).toBeVisible();
    // 所有数据库类型均已实现，均可选择
    const typeSelect = page.locator("select").first();
    await expect(typeSelect).toHaveValue("mysql");
    for (const dbType of ["postgresql", "oscar", "redis", "mongodb", "influxdb", "oracle"]) {
      await expect(typeSelect.locator(`option[value='${dbType}']`)).toBeEnabled();
    }
  });

  test("首页展示 MCP 特性介绍但没有独立 MCP 功能页", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText(/MCP 原生/i)).toBeVisible();
    // 没有 /mcp 路由，访问应回退到首页
    await page.goto("/mcp");
    await expect(page).toHaveURL(/\/$/);
  });

  test("Monitor 监控模块无页面入口", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("aside[aria-label='主导航']")).toBeVisible();
    // 没有 /monitor 路由，访问应回退到首页
    await page.goto("/monitor");
    await expect(page).toHaveURL(/\/$/);
  });
});
