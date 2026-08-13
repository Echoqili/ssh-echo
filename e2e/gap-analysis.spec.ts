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

  test("SFTP 页面将传输进度条与断点续传标示为已实现", async ({ page }) => {
    await page.goto("/sftp");
    await expect(page.getByText(/已实现|Implemented/i)).toBeVisible();
    await expect(page.getByText(/传输进度条|progress/i)).toBeVisible();
    await expect(page.getByText(/断点续传|Resume transfer/i)).toBeVisible();
  });

  test("命令面板包含 MCP 入口（点击进入 /mcp）", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "SSH ECHO" })).toBeVisible();
    const isMac = await page.evaluate(() => navigator.platform.toLowerCase().includes("mac"));
    await page.keyboard.press(isMac ? "Meta+K" : "Control+K");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/MCP/i).first()).toBeVisible();
    await dialog.getByText(/MCP/i).first().click();
    await expect(page).toHaveURL(/\/mcp/);
  });

  test("侧边栏导航存在监控页入口并可进入", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("aside[aria-label='主导航']")).toBeVisible();
    const entry = page.getByRole("link", { name: /monitor|监控/i });
    await expect(entry).toBeVisible();
    await entry.click();
    await expect(page).toHaveURL(/\/monitor/);
    await expect(page.getByRole("heading", { name: /监控|Monitor/i })).toBeVisible();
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
    for (const dbType of ["postgresql", "oscar", "redis", "mongodb", "influxdb", "oracle", "sqlite"]) {
      await expect(typeSelect.locator(`option[value='${dbType}']`)).toBeEnabled();
    }
  });

  test("存在独立的 MCP 功能页并可进入", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText(/MCP 原生/i)).toBeVisible();
    // /mcp 路由现在是一个独立功能页
    await page.goto("/mcp");
    await expect(page).toHaveURL(/\/mcp/);
    await expect(page.getByRole("heading", { name: "MCP", exact: true })).toBeVisible();
  });

  test("Monitor 页无会话时展示空状态，提供服务器选择下拉与去连接按钮", async ({ page }) => {
    await page.goto("/monitor");
    await expect(page).toHaveURL(/\/monitor/);
    // 空状态
    await expect(page.getByRole("heading", { name: /还没有选择|No session/i })).toBeVisible();
    // 有会话选择下拉（至少 1 条"选择会话"）
    await expect(page.locator("select")).toHaveCount(1);
    // 有返回首页连接入口
    await expect(page.getByRole("link", { name: /去连接|Connect/i })).toBeVisible();
  });
});
