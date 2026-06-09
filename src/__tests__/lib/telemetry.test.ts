import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  reportError,
  reportEvent,
  setEnabled,
  isEnabled,
  setReporter,
  type Reporter,
} from "@/lib/telemetry";

describe("telemetry", () => {
  let mockReporter: Reporter;

  beforeEach(() => {
    mockReporter = {
      captureException: vi.fn(),
      captureEvent: vi.fn(),
    };
    setReporter(mockReporter);
  });

  afterEach(() => {
    setEnabled(false);
  });

  it("默认禁用时不调用 reporter", () => {
    setEnabled(false);
    reportError(new Error("x"));
    expect(mockReporter.captureException).not.toHaveBeenCalled();
  });

  it("启用时上报错误", () => {
    setEnabled(true);
    const err = new Error("boom");
    reportError(err, { context: "test" });
    expect(mockReporter.captureException).toHaveBeenCalledWith(err, {
      context: "test",
    });
  });

  it("启用时上报事件", () => {
    setEnabled(true);
    reportEvent("login", { userId: 1 });
    expect(mockReporter.captureEvent).toHaveBeenCalledWith("login", {
      userId: 1,
    });
  });

  it("剔除敏感字段", () => {
    setEnabled(true);
    const err = new Error("x");
    reportError(err, {
      password: "secret123",
      username: "alice",
    });
    expect(mockReporter.captureException).toHaveBeenCalledWith(err, {
      password: "[redacted]",
      username: "alice",
    });
  });

  it("isEnabled 反映状态", () => {
    setEnabled(true);
    expect(isEnabled()).toBe(true);
    setEnabled(false);
    expect(isEnabled()).toBe(false);
  });
});
