import { describe, it, expect, vi, beforeEach } from "vitest";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import {
  WEBVIEW_PROCESS_FAILED_EVENT,
  extractErrorMessage,
  friendlySshError,
  getLastWebviewProcessFailure,
  listenWebviewProcessFailure,
} from "./tauri";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

beforeEach(() => {
  vi.mocked(listen).mockReset();
  vi.mocked(invoke).mockReset();
});

describe("extractErrorMessage", () => {
  it("extracts message from Error", () => {
    expect(extractErrorMessage(new Error("boom"))).toBe("boom");
  });

  it("returns raw string", () => {
    expect(extractErrorMessage("timeout")).toBe("timeout");
  });

  it("extracts message from object", () => {
    expect(extractErrorMessage({ message: "obj error" })).toBe("obj error");
  });

  it("stringifies plain object", () => {
    expect(extractErrorMessage({ code: 42 })).toBe('{"code":42}');
  });

  it("falls back to String for primitives", () => {
    expect(extractErrorMessage(123)).toBe("123");
  });
});

describe("friendlySshError", () => {
  it("recognizes timeout", () => {
    expect(friendlySshError("os error 10060")).toBe(
      "连接超时，请检查主机地址、端口和网络是否正常"
    );
  });

  it("recognizes connection refused", () => {
    expect(friendlySshError("connection refused")).toBe(
      "连接被拒绝，请检查端口是否正确或目标主机是否运行 SSH 服务"
    );
  });

  it("recognizes auth failure", () => {
    expect(friendlySshError("authentication failed")).toBe(
      "认证失败，请检查用户名、密码或密钥"
    );
  });

  it("recognizes host key mismatch", () => {
    expect(friendlySshError("host key verification failed")).toBe(
      "主机密钥验证失败"
    );
  });

  it("returns raw message for unknown errors", () => {
    expect(friendlySshError("something weird")).toBe("something weird");
  });
});

describe("WebView2 process failure events", () => {
  it("listens on the dedicated event and forwards payload", async () => {
    let handler: ((event: { payload: unknown }) => void) | undefined;
    vi.mocked(listen).mockImplementation(async (_event, cb) => {
      handler = cb as (event: { payload: unknown }) => void;
      return () => {};
    });
    const onFailure = vi.fn();

    await listenWebviewProcessFailure(onFailure);
    expect(WEBVIEW_PROCESS_FAILED_EVENT).toBe("ssh://webview-process-failed");
    expect(listen).toHaveBeenCalledWith(
      "ssh://webview-process-failed",
      expect.any(Function),
    );

    handler?.({
      payload: {
        id: "1",
        reason: "integrityFailure",
        reasonCode: 9,
        kind: "renderProcessExited",
        message: "blocked",
        hint: "exclude",
        isIntegrityFailure: true,
        timestamp: 1,
      },
    });
    expect(onFailure).toHaveBeenCalledTimes(1);
    expect(onFailure.mock.calls[0][0].reasonCode).toBe(9);

    handler?.({ payload: {} });
    expect(onFailure).toHaveBeenCalledTimes(1);
  });

  it("fetches early cached failure via command", async () => {
    vi.mocked(invoke).mockResolvedValue({ id: "cached", message: "blocked" });
    const result = await getLastWebviewProcessFailure();
    expect(invoke).toHaveBeenCalledWith("webview_health_last_failure", undefined);
    expect(result?.id).toBe("cached");
  });
});
