import { fireEvent, render, screen } from "@testing-library/react";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { McpPage } from "@/pages/McpPage";
import { useMcpStore } from "@/stores/mcpStore";
import type { McpSecurityConfig } from "@/lib/tauri";
import zhCN from "@/i18n/locales/zh-CN.json";
import enUS from "@/i18n/locales/en-US.json";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

const security: McpSecurityConfig = {
  securityLevel: "balanced",
  forbidRmCommands: true,
  extraAllowedCommands: [],
  remoteBaseDir: "/home",
  sensitivePaths: ["/etc"],
  auditMcpCalls: true,
  allowedServerBinaries: [],
};

const actions = {
  loadTools: vi.fn(),
  loadStatus: vi.fn(),
  loadSessions: vi.fn(),
  loadSecurityConfig: vi.fn(),
  updateSecurityConfig: vi.fn(),
  callTool: vi.fn(),
  startServer: vi.fn(),
  stopServer: vi.fn(),
  clearError: vi.fn(),
};

async function mountMcpPage(language = "zh-CN") {
  const translation = createInstance();
  await translation.use(initReactI18next).init({
    lng: language,
    fallbackLng: "en-US",
    interpolation: { escapeValue: false },
    resources: { "zh-CN": { translation: zhCN }, "en-US": { translation: enUS } },
  });
  render(
    <I18nextProvider i18n={translation}>
      <McpPage />
    </I18nextProvider>,
  );
}

describe("McpPage security guardrails", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    actions.updateSecurityConfig.mockResolvedValue(true);
    useMcpStore.setState({
      tools: [],
      sessions: [],
      status: null,
      securityConfig: security,
      error: null,
      policyError: null,
      loadingTools: false,
      loadingStatus: false,
      loadingSessions: false,
      loadingSecurity: false,
      savingSecurity: false,
      ...actions,
    });
  });

  it("requires explicit confirmation before disabling rm blocking", async () => {
    await mountMcpPage();
    const checkbox = screen.getByRole("checkbox", { name: /禁止删除命令/ });
    expect(checkbox).toBeChecked();

    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();
    expect(screen.getByText(/确认关闭全局删除拦截/)).toBeVisible();
    expect(actions.updateSecurityConfig).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(checkbox).toBeChecked();

    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole("button", { name: "确认关闭" }));
    expect(checkbox).not.toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: "保存安全设置" }));
    expect(actions.updateSecurityConfig).toHaveBeenCalledWith(
      expect.objectContaining({ forbidRmCommands: false }),
    );
  });

  it("renders structured policy block with code, hint and hardBlock badge", async () => {
    useMcpStore.setState({
      policyError: {
        type: "McpPolicy",
        code: "rm_forbidden",
        message: "delete commands are forbidden",
        hint: "use SFTP instead",
        hardBlock: true,
      },
    });
    await mountMcpPage("en-US");
    const card = screen.getByTestId("mcp-policy-error");
    expect(card).toBeVisible();
    expect(card).toHaveTextContent("rm_forbidden");
    expect(card).toHaveTextContent("delete commands are forbidden");
    expect(card).toHaveTextContent("use SFTP instead");
    expect(card).toHaveTextContent("Hard block");
  });

  it("renders security level selector and saves edited settings", async () => {
    await mountMcpPage();
    const level = screen.getByRole("combobox", { name: "安全级别" });
    fireEvent.change(level, { target: { value: "strict" } });
    fireEvent.click(screen.getByRole("button", { name: "保存安全设置" }));
    expect(actions.updateSecurityConfig).toHaveBeenCalledWith(
      expect.objectContaining({ securityLevel: "strict" }),
    );
  });
});
