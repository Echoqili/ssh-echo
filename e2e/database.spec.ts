import { test, expect } from "@playwright/test";
import { tauriMockScript } from "./mocks/tauri";

test.describe("Database — 多数据库支持", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(tauriMockScript());
    await page.addInitScript(() => {
      localStorage.clear();
      localStorage.setItem("i18nextLng", "zh-CN");
    });
  });

  test("数据库页面空状态显示正确", async ({ page }) => {
    await page.goto("/database");
    await expect(page.getByText(/暂无连接|no connections/i)).toBeVisible();
  });

  test("新建连接对话框包含所有 8 种数据库类型（含 SQLite）", async ({ page }) => {
    await page.goto("/database");
    await page.getByRole("button", { name: /new|新建/i }).first().click();
    await expect(page.getByText(/新建数据库连接/i)).toBeVisible();

    const typeSelect = page.locator("select").first();
    const options = typeSelect.locator("option");
    await expect(options).toHaveCount(8);

    const expectedTypes = [
      "mysql", "postgresql", "oscar", "redis", "mongodb", "influxdb", "oracle", "sqlite",
    ];
    for (const dbType of expectedTypes) {
      await expect(typeSelect.locator(`option[value="${dbType}"]`)).toBeEnabled();
    }
  });

  test("切换数据库类型时表单保持可用", async ({ page }) => {
    await page.goto("/database");
    await page.getByRole("button", { name: /new|新建/i }).first().click();
    await expect(page.getByText(/新建数据库连接/i)).toBeVisible();

    const typeSelect = page.locator("select").first();

    // 依次切换到每种数据库类型，验证表单仍然可用
    for (const dbType of ["postgresql", "redis", "mongodb", "influxdb", "oracle", "oscar", "sqlite", "mysql"]) {
      await typeSelect.selectOption(dbType);
      await expect(typeSelect).toHaveValue(dbType);
      // host 和 username 输入框始终可见
      await expect(page.getByPlaceholder(/192\.168\.1\.10|127\.0\.0\.1/i)).toBeVisible();
    }
  });

  test("测试连接需要填写 host 和 username", async ({ page }) => {
    await page.goto("/database");
    await page.getByRole("button", { name: /new|新建/i }).first().click();
    await expect(page.getByText(/新建数据库连接/i)).toBeVisible();

    // 不填写任何字段直接点击测试连接
    await page.getByRole("button", { name: "测试连接", exact: true }).click();
    // 对话框应该保持打开（验证失败）
    await expect(page.getByText(/新建数据库连接/i)).toBeVisible();
  });

  test("填写完整信息后测试连接成功", async ({ page }) => {
    await page.goto("/database");
    await page.getByRole("button", { name: /new|新建/i }).first().click();
    await expect(page.getByText(/新建数据库连接/i)).toBeVisible();

    // 填写表单
    const typeSelect = page.locator("select").first();
    await typeSelect.selectOption("postgresql");

    await page.getByPlaceholder(/192\.168\.1\.10|127\.0\.0\.1/i).fill("192.168.58.130");
    await page.getByLabel(/用户名|username/i).or(page.locator("input").nth(3)).fill("testuser");

    // 点击测试连接
    await page.getByRole("button", { name: "测试连接", exact: true }).click();
    // 等待成功状态（mock 返回 42ms），内联状态在 main 区域
    await expect(page.getByRole("main").getByText(/42\s*ms|成功/i)).toBeVisible({ timeout: 5000 });
  });

  test("SSH 隧道选项切换", async ({ page }) => {
    await page.goto("/database");
    await page.getByRole("button", { name: /new|新建/i }).first().click();
    await expect(page.getByText(/新建数据库连接/i)).toBeVisible();

    // 勾选 SSH 隧道
    const tunnelCheckbox = page.locator('input[type="checkbox"]');
    await tunnelCheckbox.check();
    // 应显示无 SSH 会话提示
    await expect(page.getByText(/SSH 会话|no SSH sessions/i)).toBeVisible();
  });

  test("密码显示/隐藏切换", async ({ page }) => {
    await page.goto("/database");
    await page.getByRole("button", { name: /new|新建/i }).first().click();
    await expect(page.getByText(/新建数据库连接/i)).toBeVisible();

    // 找到密码输入框
    const pwdInput = page.locator('input[type="password"]');
    await expect(pwdInput).toBeVisible();

    // 点击眼睛图标切换显示
    await page.locator('button[type="button"]').filter({ has: page.locator("svg") }).last().click();
    // 密码框应变为文本类型
    await expect(page.locator('input[type="text"]')).toBeVisible();
  });

  test("取消按钮关闭新建连接对话框", async ({ page }) => {
    await page.goto("/database");
    await page.getByRole("button", { name: /new|新建/i }).first().click();
    await expect(page.getByText(/新建数据库连接/i)).toBeVisible();

    await page.getByRole("button", { name: /取消|cancel/i }).first().click();
    await expect(page.getByText(/新建数据库连接/i)).not.toBeVisible();
  });

  test("选择 Oracle 类型后表单正常显示", async ({ page }) => {
    await page.goto("/database");
    await page.getByRole("button", { name: /new|新建/i }).first().click();
    await expect(page.getByText(/新建数据库连接/i)).toBeVisible();

    const typeSelect = page.locator("select").first();
    await typeSelect.selectOption("oracle");
    await expect(typeSelect).toHaveValue("oracle");
    // 表单字段仍然可见
    await expect(page.getByPlaceholder(/192\.168\.1\.10|127\.0\.0\.1/i)).toBeVisible();
  });

  test("选择 Redis 类型后表单正常显示", async ({ page }) => {
    await page.goto("/database");
    await page.getByRole("button", { name: /new|新建/i }).first().click();
    await expect(page.getByText(/新建数据库连接/i)).toBeVisible();

    const typeSelect = page.locator("select").first();
    await typeSelect.selectOption("redis");
    await expect(typeSelect).toHaveValue("redis");
    await expect(page.getByPlaceholder(/192\.168\.1\.10|127\.0\.0\.1/i)).toBeVisible();
  });

  test("选择 InfluxDB 类型后表单正常显示", async ({ page }) => {
    await page.goto("/database");
    await page.getByRole("button", { name: /new|新建/i }).first().click();
    await expect(page.getByText(/新建数据库连接/i)).toBeVisible();

    const typeSelect = page.locator("select").first();
    await typeSelect.selectOption("influxdb");
    await expect(typeSelect).toHaveValue("influxdb");
    await expect(page.getByPlaceholder(/192\.168\.1\.10|127\.0\.0\.1/i)).toBeVisible();
  });

  test("选择 SQLite 类型后表单正常显示（含 database 路径字段）", async ({ page }) => {
    await page.goto("/database");
    await page.getByRole("button", { name: /new|新建/i }).first().click();
    await expect(page.getByText(/新建数据库连接/i)).toBeVisible();

    const typeSelect = page.locator("select").first();
    await typeSelect.selectOption("sqlite");
    await expect(typeSelect).toHaveValue("sqlite");
    // host / username / database 字段均可见（username 以 label 文本断言，避免 getByLabel 关联缺失）
    await expect(page.getByPlaceholder(/192\.168\.1\.10|127\.0\.0\.1/i)).toBeVisible();
    await expect(page.getByText(/用户名|username/i)).toBeVisible();
    // SQLite 的 database 字段即文件路径（或 :memory:）
    await expect(page.getByPlaceholder(/留空则连接后选择/i)).toBeVisible();
  });

  test("SQLite 填写 database 路径后测试连接成功", async ({ page }) => {
    await page.goto("/database");
    await page.getByRole("button", { name: /new|新建/i }).first().click();
    await expect(page.getByText(/新建数据库连接/i)).toBeVisible();

    const typeSelect = page.locator("select").first();
    await typeSelect.selectOption("sqlite");
    await expect(typeSelect).toHaveValue("sqlite");

    // SQLite 以文件路径（或 :memory:）标识，填写 database 字段
    await page.getByPlaceholder(/留空则连接后选择/i).fill(":memory:");
    // 测试连接（mock 返回 42ms）
    await page.getByRole("button", { name: "测试连接", exact: true }).click();
    await expect(page.getByRole("main").getByText(/42\s*ms|成功/i)).toBeVisible({ timeout: 5000 });
  });
});
