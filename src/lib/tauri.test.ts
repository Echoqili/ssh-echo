import { describe, it, expect } from "vitest";
import { extractErrorMessage, friendlySshError } from "./tauri";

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
