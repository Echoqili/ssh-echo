import { test, expect } from "@playwright/test";
import { tauriMockScript } from "./mocks/tauri";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(tauriMockScript());
  await page.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem("i18nextLng", "zh-CN");
  });
  await page.setViewportSize({ width: 1280, height: 1024 });
});

test("reads the guide offline and expands troubleshooting with the keyboard", async ({ page, context }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/settings");
  const guide = page.getByRole("button", { name: "使用指南", exact: true });
  await expect(guide).toBeVisible();
  await context.setOffline(true);
  await guide.click();
  await expect(guide).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "SSH ECHO 使用指南" })).toBeVisible();
  await expect(page.getByText("离线可读", { exact: true })).toBeVisible();
  await expect(page.getByText("新建连接", { exact: true })).toBeVisible();
  await page.screenshot({ path: "test-results/settings-user-guide-zh.png" });

  const troubleshooting = page.locator("summary").filter({ hasText: "常见问题" });
  await troubleshooting.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/释放空间后重新传输/)).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/释放空间后重新传输/)).not.toBeVisible();

  const terminal = page.locator("summary").filter({ hasText: "终端与快捷键" });
  await terminal.focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("table", { name: "常用快捷键" })).toBeVisible();
  await expect(page.getByText("Ctrl / ⌘ + Shift + Tab", { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test("the guide follows the language selected in appearance settings", async ({ page }) => {
  await page.goto("/settings");
  await page.getByRole("combobox").selectOption("en-US");
  await page.getByRole("button", { name: "User guide", exact: true }).click();
  await expect(page.getByRole("heading", { name: "SSH ECHO User Guide" })).toBeVisible();
  await expect(page.getByText("Quick start", { exact: true })).toBeVisible();
  await page.screenshot({ path: "test-results/settings-user-guide-en.png" });
  await page.getByRole("button", { name: "Security", exact: true }).click();
  await expect(page.getByRole("button", { name: "Open Log Directory", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Appearance", exact: true }).click();
  await page.getByRole("combobox").selectOption("zh-CN");
  await page.getByRole("button", { name: "使用指南", exact: true }).click();
  await expect(page.getByRole("heading", { name: "SSH ECHO 使用指南" })).toBeVisible();
});
