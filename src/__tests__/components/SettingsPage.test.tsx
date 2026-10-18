import { act, fireEvent, render, screen } from "@testing-library/react";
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
