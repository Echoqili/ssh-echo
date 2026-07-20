import { test, expect } from "@playwright/test";
import { tauriMockScript } from "./mocks/tauri";

/**
 * 为连接测试定制的 mock：支持 ssh_connect 成功/失败两种模式。
 */
function connectionMockScript(options: { fail?: boolean; delayMs?: number } = {}) {
  const base = tauriMockScript();
  return `
    ${base}
    const __originalInvoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "ssh_connect") {
        const delay = ${options.delayMs || 0};
        if (delay > 0) await new Promise((r) => setTimeout(r, delay));
        if (${options.fail ? "true" : "false"}) {
          throw new Error("connection refused");
        }
        return "mock-session-id-" + Date.now();
      }
      return __originalInvoke(cmd, args);
    };
  `;
}

test.describe("SSH 连接交互反馈", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.clear();
      localStorage.setItem("i18nextLng", "zh-CN");
    });
  });

  test("连接成功时显示进度并跳转到终端", async ({ page }) => {
    await page.addInitScript(connectionMockScript({ delayMs: 300 }));
    await page.goto("/");

    await page.getByRole("button", { name: /新建连接|New Connection/i }).click();
    await page.locator("#name").fill("VM-130");
    await page.locator("#host").fill("192.168.58.130");
    await page.locator("#port").fill("22");
    await page.locator("#user").fill("licco");
    await page.locator("#pwd").fill("licco123");
    // 取消「保存到加密连接库」，避免要求主密码
    await page.getByLabel(/保存到加密连接库|Save to encrypted vault/i).uncheck();

    await page.getByRole("button", { name: /^连接$|^Connect$/i }).click();

    // 连接中状态：按钮禁用且显示 loading
    await expect(page.getByRole("button", { name: /连接中/i })).toBeDisabled();

    // 成功提示
    await expect(page.getByText(/已连接到/i)).toBeVisible();

    // 跳转到终端
    await expect(page).toHaveURL(/\/terminal\/mock-session-id-/);
  });

  test("连接失败时显示友好错误且不跳转", async ({ page }) => {
    await page.addInitScript(connectionMockScript({ fail: true, delayMs: 100 }));
    await page.goto("/");

    await page.getByRole("button", { name: /新建连接|New Connection/i }).click();
    await page.locator("#name").fill("VM-130");
    await page.locator("#host").fill("192.168.58.130");
    await page.locator("#port").fill("22");
    await page.locator("#user").fill("licco");
    await page.locator("#pwd").fill("licco123");
    // 取消「保存到加密连接库」，避免要求主密码
    await page.getByLabel(/保存到加密连接库|Save to encrypted vault/i).uncheck();

    await page.getByRole("button", { name: /^连接$|^Connect$/i }).click();

    // 失败提示：包含友好错误文案
    await expect(page.getByText(/连接被拒绝|Failed to connect/i)).toBeVisible();

    // 仍在首页
    await expect(page).toHaveURL("/");

    // 连接按钮恢复可用
    await expect(page.getByRole("button", { name: /^连接$|^Connect$/i })).toBeEnabled();
  });
});
