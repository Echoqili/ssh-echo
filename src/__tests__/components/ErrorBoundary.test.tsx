import type { JSX } from "react";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ErrorBoundary } from "@/components/ErrorBoundary/ErrorBoundary";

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
    expect(screen.getByText(/出现了一个未处理的错误/)).toBeInTheDocument();
  });

  it("fallback 提供重载按钮", () => {
    render(wrap(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>
    ));
    expect(screen.getByRole("button", { name: /重载/ })).toBeInTheDocument();
  });
});
