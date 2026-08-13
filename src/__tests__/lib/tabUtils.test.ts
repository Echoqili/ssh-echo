import { describe, it, expect } from "vitest";
import { moveTab, tabsExcept, tabsAfter } from "@/lib/tabUtils";

describe("moveTab", () => {
  const tabs = ["a", "b", "c", "d", "e"];

  it("moves an element forward", () => {
    // move "a" (idx 0) to after "c" (idx 2 -> reduced idx 2)
    expect(moveTab(tabs, 0, 2)).toEqual(["b", "c", "a", "d", "e"]);
  });

  it("moves an element backward", () => {
    // move "d" (idx 3) to before "b" (idx 1)
    expect(moveTab(tabs, 3, 1)).toEqual(["a", "d", "b", "c", "e"]);
  });

  it("returns a new array (no mutation)", () => {
    const result = moveTab(tabs, 0, 1);
    expect(result).not.toBe(tabs);
    expect(tabs).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("is a no-op for identical indices", () => {
    expect(moveTab(tabs, 2, 2)).toEqual(tabs);
  });

  it("clamps out-of-range indices", () => {
    expect(moveTab(tabs, -1, 2)).toEqual(tabs);
    expect(moveTab(tabs, 0, 99)).toEqual(tabs);
  });
});

describe("tabsExcept / tabsAfter", () => {
  const tabs = ["a", "b", "c", "d"];

  it("tabsExcept keeps only the target", () => {
    expect(tabsExcept(tabs, "b")).toEqual(["a", "c", "d"]);
  });

  it("tabsAfter returns tabs to the right", () => {
    expect(tabsAfter(tabs, "b")).toEqual(["c", "d"]);
    expect(tabsAfter(tabs, "d")).toEqual([]);
  });

  it("tabsAfter returns [] for unknown id", () => {
    expect(tabsAfter(tabs, "z")).toEqual([]);
  });
});
