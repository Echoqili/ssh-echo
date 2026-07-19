import type { JSX } from "react";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ErrorBoundary } from "@/components/ErrorBoundary/ErrorBoundary";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      if (options && typeof options === "object") {
        return String(key).replace(/{{\s*(\w+)\s*}}/g, (_, k) => String((options as Record<string, unknown>)[k] ?? ""));
      }
      return key;
    },
  }),
}));

function Bomb(): JSX.Element {
  throw new Error("💥 test failure");
}

function Safe(): JSX.Element {
  return <div>正常内容</div>;
}

function wrap(ui: React.ReactNode): JSX.Element {
  return <MemoryRouter>{ui}</MemoryRouter>;
}

describe("ErrorBoundary", () => {
  // ErrorBoundary 触发时 React 会在 console.error 输出错误堆栈
  const originalError = console.error;
  beforeAll(() => {
    console.error = vi.fn();
  });
  afterAll(() => {
    console.error = originalError;
  });

  it("正常子树正常渲染", () => {
    render(wrap(
      <ErrorBoundary>
        <Safe />
      </ErrorBoundary>
    ));
    expect(screen.getByText("正常内容")).toBeInTheDocument();
  });

  it("捕获子组件错误并显示 fallback", () => {
    render(wrap(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>
    ));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByText(/errorBoundary\.title/)).toBeInTheDocument();
  });

  it("fallback 提供重载按钮", () => {
    render(wrap(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>
    ));
    expect(screen.getByRole("button", { name: /errorBoundary\.reload/ })).toBeInTheDocument();
  });
});
