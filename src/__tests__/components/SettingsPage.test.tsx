import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { createInstance, type i18n } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { MemoryRouter } from "react-router-dom";
import { expect, it } from "vitest";
import { SettingsPage } from "@/pages/SettingsPage";
import zhCN from "@/i18n/locales/zh-CN.json";
import enUS from "@/i18n/locales/en-US.json";

async function mountSettings(language = "zh-CN"): Promise<i18n> {
  const translation = createInstance();
  await translation.use(initReactI18next).init({
    lng: language, fallbackLng: "en-US", interpolation: { escapeValue: false },
    resources: { "zh-CN": { translation: zhCN }, "en-US": { translation: enUS } },
  });
  render(<I18nextProvider i18n={translation}><MemoryRouter><SettingsPage /></MemoryRouter></I18nextProvider>);
  return translation;
}

it("opens the guide from settings while preserving appearance navigation", async () => {
  await mountSettings();
  const entry = screen.getByRole("button", { name: "使用指南" });
  fireEvent.click(entry);
  expect(entry).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("heading", { name: "SSH ECHO 使用指南" })).toBeVisible();
  expect(screen.getByText("快速开始").closest("details")).toHaveAttribute("open");
  fireEvent.click(screen.getByRole("button", { name: "外观" }));
  expect(screen.getByRole("button", { name: "深色" })).toBeVisible();
  expect(screen.queryByRole("heading", { name: "SSH ECHO 使用指南" })).not.toBeInTheDocument();
});

it("updates an open guide when the app language changes", async () => {
  const translation = await mountSettings("en-US");
  fireEvent.click(screen.getByRole("button", { name: "User guide" }));
  expect(screen.getByRole("heading", { name: "SSH ECHO User Guide" })).toBeVisible();
  await act(() => translation.changeLanguage("zh-CN"));
  expect(screen.getByRole("heading", { name: "SSH ECHO 使用指南" })).toBeVisible();
  expect(screen.getByRole("button", { name: "使用指南" })).toHaveAttribute("aria-current", "page");
});

it("lets users expand troubleshooting and read space recovery guidance", async () => {
  await mountSettings();
  fireEvent.click(screen.getByRole("button", { name: "使用指南" }));
  const summary = screen.getByText("常见问题").closest("summary");
  expect(summary).not.toBeNull();
  expect(summary!.closest("details")).not.toHaveAttribute("open");
  fireEvent.click(summary!);
  expect(summary!.closest("details")).toHaveAttribute("open");
  expect(screen.getByText(/释放空间后重新传输/)).toBeVisible();
});

it("provides ordered connection steps, a worked example and an expected result", async () => {
  await mountSettings();
  fireEvent.click(screen.getByRole("button", { name: "使用指南" }));
  expect(
    screen.getByText("主机：192.0.2.10 端口：22 用户名：deploy 认证：密码（向服务器管理员获取）"),
  ).toBeVisible();
  expect(screen.getByText(/出现新的终端标签/)).toBeVisible();
  expect(screen.getAllByRole("list").some(list => list.tagName === "OL")).toBe(true);
});

it.each(["zh-CN", "en-US"])("renders practical database tunnel and key limitations in %s", async language => {
  await mountSettings(language);
  const chinese = language === "zh-CN";
  fireEvent.click(screen.getByRole("button", { name: chinese ? "使用指南" : "User guide" }));
  const dbDetails = screen.getByText(chinese ? "数据库与 SSH 隧道" : "Databases and SSH tunnels").closest("details")!;
  fireEvent.click(dbDetails.querySelector("summary")!);
  expect(within(dbDetails).getByText(/127\.0\.0\.1:3306/)).toBeVisible();
  expect(
    within(dbDetails).getByText(chinese ? /SSH 密码不是数据库密码/ : /SSH password is not the database password/),
  ).toBeVisible();
  fireEvent.click(screen.getByText(chinese ? "密钥管理" : "Key management").closest("summary")!);
  expect(screen.getByText(chinese ? /本页不能生成密钥/ : /This page cannot generate keys/)).toBeVisible();
});

it.each(["zh-CN", "en-US"])("renders newly added operational entries in %s", async language => {
  await mountSettings(language);
  const chinese = language === "zh-CN";
  fireEvent.click(screen.getByRole("button", { name: chinese ? "使用指南" : "User guide" }));
  const fwd = screen.getByText(chinese ? "端口转发的用途与边界" : "Port forwarding and its boundaries").closest("details")!;
  fireEvent.click(fwd.querySelector("summary")!);
  expect(within(fwd).getByText(chinese ? /验证转发可用并正确收尾/ : /Verify a tunnel works/)).toBeInTheDocument();
  expect(within(fwd).getByText(chinese ? /转发生命周期跟随 SSH 会话/ : /lives as long as its SSH session/)).toBeInTheDocument();
  const batch = screen.getByText(chinese ? "多服务器批量执行" : "Execute across multiple servers").closest("details")!;
  fireEvent.click(batch.querySelector("summary")!);
  expect(within(batch).getByText(chinese ? /为批量变更准备退路/ : /escape route before batch changes/)).toBeInTheDocument();
  const snippets = screen.getByText(chinese ? "命令片段复用" : "Reuse command snippets").closest("details")!;
  fireEvent.click(snippets.querySelector("summary")!);
  expect(within(snippets).getByText(chinese ? /把片段带入终端执行/ : /Bring a snippet into the terminal/)).toBeInTheDocument();
});

it("renders the navigation chapter with command palette and status bar guidance", async () => {
  await mountSettings();
  fireEvent.click(screen.getByRole("button", { name: "使用指南" }));
  const navDetails = screen.getByText("界面导航与命令面板").closest("details")!;
  fireEvent.click(navDetails.querySelector("summary")!);
  expect(navDetails).toHaveAttribute("open");
  expect(within(navDetails).getByText("用命令面板快速跳转")).toBeInTheDocument();
  expect(within(navDetails).getByText("Ctrl + K → 输入 monitor → 回车 → 跳转到监控页")).toBeInTheDocument();
  expect(within(navDetails).getByText(/活跃会话数/)).toBeInTheDocument();
  const monitorDetails = screen.getByText("服务器监控与告警").closest("details")!;
  expect(monitorDetails).not.toBeNull();
  expect(within(monitorDetails).getByText(/阈值会自动保存/)).toBeInTheDocument();
});

it("filters guide entries across chapters when searching", async () => {
  await mountSettings();
  fireEvent.click(screen.getByRole("button", { name: "使用指南" }));
  expect(screen.getByText("命令片段复用")).toBeInTheDocument();
  const search = screen.getByRole("searchbox", { name: "搜索指南，例如：断点续传、转发、告警" });
  fireEvent.change(search, { target: { value: "ssh_exec" } });
  expect(screen.getByText("MCP 工具与外部服务")).toBeInTheDocument();
  expect(screen.queryByText("命令片段复用")).not.toBeInTheDocument();
  expect(screen.queryByText("多服务器批量执行")).not.toBeInTheDocument();
  const status = screen.getByRole("status");
  expect(status.textContent).toMatch(/匹配到 1 条内容/);
  fireEvent.change(search, { target: { value: "zzz-not-present" } });
  expect(screen.getByText(/没有匹配的条目/)).toBeInTheDocument();
  fireEvent.change(search, { target: { value: "" } });
  expect(screen.getByText("命令片段复用")).toBeInTheDocument();
});

it("lists the concrete built-in MCP tools and idle-disconnect recovery", async () => {
  await mountSettings();
  fireEvent.click(screen.getByRole("button", { name: "使用指南" }));
  const mcp = screen.getByText("MCP 工具与外部服务").closest("details")!;
  fireEvent.click(mcp.querySelector("summary")!);
  expect(within(mcp).getAllByText(/ssh_list_sessions/).length).toBeGreaterThan(0);
  expect(within(mcp).getAllByText(/sftp_list_dir/).length).toBeGreaterThan(0);
  expect(within(mcp).getAllByText(/system_metrics/).length).toBeGreaterThan(0);
  const trouble = screen.getByText("常见问题").closest("details")!;
  fireEvent.click(trouble.querySelector("summary")!);
  expect(within(trouble).getByText("会话空闲一段时间后断开")).toBeInTheDocument();
  expect(within(trouble).getAllByText(/tmux 或 screen/).length).toBeGreaterThan(0);
});
