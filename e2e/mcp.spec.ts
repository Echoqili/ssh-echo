import { test, expect } from "@playwright/test";
import { tauriMockScript } from "./mocks/tauri";

/**
 * MCP 功能页 E2E 测试（使用 mock Tauri，无需真实后端）
 */
test.describe("MCP page", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(tauriMockScript());
    await page.addInitScript(() => {
      localStorage.clear();
      localStorage.setItem("i18nextLng", "zh-CN");
    });
  });

  test("MCP 页渲染标题并列出内置工具", async ({ page }) => {
    await page.goto("/mcp");
    await expect(page).toHaveURL(/\/mcp/);
    await expect(page.getByRole("heading", { name: "MCP", exact: true })).toBeVisible();
    // 四个内置工具都应可见（定位到工具卡片，避免与调用面板的 <select> option 冲突）
    const card = page.getByTestId("tool-card");
    await expect(card.filter({ hasText: "ssh_exec" })).toBeVisible();
    await expect(card.filter({ hasText: "ssh_list_sessions" })).toBeVisible();
    await expect(card.filter({ hasText: "sftp_list_dir" })).toBeVisible();
    await expect(card.filter({ hasText: "system_metrics" })).toBeVisible();
  });

  test("调用 ssh_list_sessions 工具并展示返回结果", async ({ page }) => {
    await page.goto("/mcp");
    // 选择工具
    await page.locator("select").first().selectOption("ssh_list_sessions");
    // 点击调用
    await page.getByRole("button", { name: /调用/ }).click();
    // 结果区应出现 mock 返回的会话 ID
    await expect(page.getByText(/sess-1/)).toBeVisible();
  });

  test("外部 MCP 服务器：启动后显示运行中状态", async ({ page }) => {
    await page.goto("/mcp");
    // 填入启动命令
    await page.getByPlaceholder(/my-mcp-server/).fill("mock-mcp-server");
    // 点击启动
    await page.getByRole("button", { name: /启动服务器/ }).click();
    // 状态应变为运行中
    await expect(page.getByText(/运行中/)).toBeVisible();
  });

  test("外部 MCP 服务器：空命令不启动并提示错误", async ({ page }) => {
    await page.goto("/mcp");
    // 不填命令直接点击启动
    await page.getByRole("button", { name: /启动服务器/ }).click();
    await expect(page.getByText(/启动命令不能为空/)).toBeVisible();
    // 状态保持已停止
    await expect(page.getByText(/已停止/)).toBeVisible();
  });
});
