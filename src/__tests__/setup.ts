import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

// 每个测试后自动卸载组件，避免污染
afterEach(() => {
  cleanup();
  // 清理 localStorage
  if (typeof localStorage !== "undefined") {
    localStorage.clear();
  }
});
