import { describe, it, expect } from "vitest";
import { cn, formatBytes, formatDuration, uuid } from "@/lib/utils";

describe("cn", () => {
  it("合并多个 class", () => {
    expect(cn("foo", "bar")).toBe("foo bar");
  });

  it("处理条件 class", () => {
    const cond = false;
    expect(cn("base", cond && "x", "y")).toBe("base y");
  });

  it("去重 Tailwind 冲突类", () => {
    // tailwind-merge: 后面的覆盖前面的
    expect(cn("px-2", "px-4")).toBe("px-4");
  });
});

describe("formatBytes", () => {
  it("0 字节", () => {
    expect(formatBytes(0)).toBe("0 B");
  });

  it("1023 字节 = 1023 B", () => {
    expect(formatBytes(1023)).toBe("1023 B");
  });

  it("1024 字节 = 1 KB", () => {
    expect(formatBytes(1024)).toBe("1 KB");
  });

  it("1.5 MB", () => {
    expect(formatBytes(1.5 * 1024 * 1024)).toBe("1.5 MB");
  });

  it("1 GB", () => {
    expect(formatBytes(1024 * 1024 * 1024)).toBe("1 GB");
  });
});

describe("formatDuration", () => {
  it("毫秒", () => {
    expect(formatDuration(123)).toBe("123ms");
  });

  it("秒", () => {
    expect(formatDuration(1500)).toBe("1.5s");
  });

  it("分钟", () => {
    expect(formatDuration(120_000)).toBe("2.0m");
  });

  it("小时", () => {
    expect(formatDuration(7_200_000)).toBe("2.0h");
  });
});

describe("uuid", () => {
  it("返回符合 UUID v4 格式的字符串", () => {
    const id = uuid();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  });

  it("每次调用返回唯一值", () => {
    const a = uuid();
    const b = uuid();
    expect(a).not.toBe(b);
  });
});
