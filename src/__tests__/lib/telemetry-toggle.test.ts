import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  setEnabled,
  isEnabled,
  reportError,
  reportEvent,
  setReporter,
  type Reporter,
} from "@/lib/telemetry";

describe("telemetry", () => {
  beforeEach(() => {
    localStorage.clear();
    // Reset to default (disabled unless localStorage["ssh-echo-telemetry"]==="1")
    setEnabled(false);
  });

  it("默认禁用时不上报", () => {
    const reporter: Reporter = {
      captureException: vi.fn(),
      captureEvent: vi.fn(),
    };
    setReporter(reporter);

    reportError(new Error("boom"));
    reportEvent("ping");

    expect(reporter.captureException).not.toHaveBeenCalled();
    expect(reporter.captureEvent).not.toHaveBeenCalled();
  });

  it("setEnabled(true) 启用后 reporter 被调用", () => {
    const reporter: Reporter = {
      captureException: vi.fn(),
      captureEvent: vi.fn(),
    };
    setReporter(reporter);
    setEnabled(true);

    reportError(new Error("boom"), { foo: "bar" });
    reportEvent("ping", { n: 1 });

    expect(reporter.captureException).toHaveBeenCalledOnce();
    expect(reporter.captureException).toHaveBeenCalledWith(
      expect.any(Error),
      { foo: "bar" }
    );
    expect(reporter.captureEvent).toHaveBeenCalledWith("ping", { n: 1 });
  });

  it("setEnabled(false) 后再次禁用", () => {
    const reporter: Reporter = {
      captureException: vi.fn(),
      captureEvent: vi.fn(),
    };
    setReporter(reporter);

    setEnabled(true);
    reportError(new Error("1"));
    expect(reporter.captureException).toHaveBeenCalledTimes(1);

    setEnabled(false);
    reportError(new Error("2"));
    expect(reporter.captureException).toHaveBeenCalledTimes(1);
  });

  it("isEnabled 反映当前状态", () => {
    expect(isEnabled()).toBe(false);
    setEnabled(true);
    expect(isEnabled()).toBe(true);
  });

  it("敏感字段（password/token/secret）自动 redact", () => {
    const reporter: Reporter = {
      captureException: vi.fn(),
      captureEvent: vi.fn(),
    };
    setReporter(reporter);
    setEnabled(true);

    reportError(new Error("x"), {
      username: "licco",
      password: "supersecret",
      token: "abc123",
      nested: { api_key: "kkk", safe: "ok" },
    });

    const call = vi.mocked(reporter.captureException).mock.calls[0];
    const ctx = call[1] as Record<string, unknown>;
    expect(ctx.username).toBe("licco");
    expect(ctx.password).toBe("[redacted]");
    expect(ctx.token).toBe("[redacted]");
    expect((ctx.nested as Record<string, unknown>).api_key).toBe("[redacted]");
    expect((ctx.nested as Record<string, unknown>).safe).toBe("ok");
  });

  it("同 message 错误 1 分钟内仅上报 1 次", () => {
    const reporter: Reporter = {
      captureException: vi.fn(),
      captureEvent: vi.fn(),
    };
    setReporter(reporter);
    setEnabled(true);

    const err = new Error("throttle-me");
    reportError(err);
    reportError(err);
    reportError(err);

    expect(reporter.captureException).toHaveBeenCalledOnce();
  });

  it("不同 message 的错误各自独立上报", () => {
    const reporter: Reporter = {
      captureException: vi.fn(),
      captureEvent: vi.fn(),
    };
    setReporter(reporter);
    setEnabled(true);

    reportError(new Error("err-a"));
    reportError(new Error("err-b"));

    expect(reporter.captureException).toHaveBeenCalledTimes(2);
  });
});
