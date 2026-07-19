import { test, expect, type Page } from "@playwright/test";
import { tauriMockScript } from "./mocks/tauri";

const pages = [
  { path: "/", name: "home" },
  { path: "/terminal", name: "terminal" },
  { path: "/sftp", name: "sftp" },
  { path: "/database", name: "database" },
  { path: "/docker", name: "docker" },
  { path: "/forward", name: "forward" },
  { path: "/audit", name: "audit" },
  { path: "/settings", name: "settings" },
];

async function capturePage(page: Page, name: string) {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`[pageerror] ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      errors.push(`[console.${msg.type()}] ${msg.text()}`);
    }
  });

  await page.goto(name === "home" ? "/" : `/${name}`);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `e2e/screenshots/${name}.png`, fullPage: false });
  return errors;
}

test.describe("Exploratory smoke tests", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(tauriMockScript());
    await page.addInitScript(() => {
      localStorage.clear();
      localStorage.setItem("i18nextLng", "zh-CN");
    });
  });

  for (const { name } of pages) {
    test(`page ${name} loads without uncaught errors`, async ({ page }) => {
      const errors = await capturePage(page, name);
      expect(errors).toEqual([]);
    });
  }

  test("home: create connection dialog validation", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: /new|新建/i }).click();
    await expect(page.getByLabel(/host|主机/i)).toBeVisible();

    // Uncheck "save to vault" so the connect button is not disabled by missing master password
    await page.getByLabel(/save|保存/i).uncheck();
    await page.getByRole("button", { name: "连接", exact: true }).click();
    // Dialog should remain open because validation fails
    await expect(page.getByLabel(/host|主机/i)).toBeVisible();
    // Toast should appear
    await expect(
      page.locator("[data-sonner-toast]").filter({ hasText: /fill in|请填写|required/i }),
    ).toBeVisible();
  });

  test("settings: theme and language switch", async ({ page }) => {
    await page.goto("/settings");
    await page.getByRole("button", { name: "深色" }).click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await page.getByRole("button", { name: "浅色" }).click();
    await expect(page.locator("html")).not.toHaveClass(/dark/);

    await page.getByRole("combobox").selectOption("en-US");
    await expect(page.getByRole("button", { name: /appearance/i })).toBeVisible();
  });

  test("database: empty state and connection dialog", async ({ page }) => {
    await page.goto("/database");
    await expect(page.getByText(/暂无连接|no connections/i)).toBeVisible();
    await page.getByRole("button", { name: /new|新建/i }).first().click();
    await expect(page.getByText(/新建数据库连接/i)).toBeVisible();
  });

  test("audit: switches views and filters", async ({ page }) => {
    await page.goto("/audit");
    await expect(page.getByRole("button", { name: "录制" })).toBeVisible();
    await page.getByRole("button", { name: "录制" }).click();
    await expect(page.getByText(/暂无终端录制|no recordings/i)).toBeVisible();
  });
});
