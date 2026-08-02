import { describe, it, expect } from "vitest";
import {
  resolveTerminalTheme,
  getTerminalPreset,
  TERMINAL_THEMES,
  type TerminalThemeName,
} from "@/lib/terminalThemes";

describe("terminalThemes", () => {
  describe("TERMINAL_THEMES", () => {
    it("contains auto + named presets", () => {
      const names = TERMINAL_THEMES.map((p) => p.name);
      expect(names).toContain("auto");
      expect(names).toContain("vs-dark");
      expect(names).toContain("dracula");
      expect(names).toContain("xshell");
      expect(names.length).toBeGreaterThanOrEqual(12);
    });

    it("every preset has background and foreground colors", () => {
      for (const preset of TERMINAL_THEMES) {
        expect(preset.theme.background).toBeTruthy();
        expect(preset.theme.foreground).toBeTruthy();
        expect(preset.theme.red).toBeTruthy();
        expect(preset.theme.green).toBeTruthy();
        expect(preset.theme.blue).toBeTruthy();
      }
    });
  });

  describe("resolveTerminalTheme", () => {
    it("returns VS Dark for auto + dark", () => {
      const t = resolveTerminalTheme("auto", true);
      expect(t.background).toBe("#1e1e1e");
    });

    it("returns VS Light for auto + light", () => {
      const t = resolveTerminalTheme("auto", false);
      expect(t.background).toBe("#ffffff");
    });

    it("returns named theme regardless of isDark", () => {
      const dark = resolveTerminalTheme("dracula", false);
      const light = resolveTerminalTheme("dracula", true);
      expect(dark.background).toBe("#282a36");
      expect(light.background).toBe("#282a36");
    });

    it("returns solarized-light background correctly", () => {
      const t = resolveTerminalTheme("solarized-light", true);
      expect(t.background).toBe("#fdf6e3");
    });

    it("returns xshell green-on-black", () => {
      const t = resolveTerminalTheme("xshell", false);
      expect(t.background).toBe("#000000");
      expect(t.foreground).toBe("#00ff00");
    });
  });

  describe("getTerminalPreset", () => {
    it("finds existing preset", () => {
      const p = getTerminalPreset("monokai");
      expect(p).toBeDefined();
      expect(p?.name).toBe("monokai");
      expect(p?.dark).toBe(true);
    });

    it("returns undefined for unknown name (type-safe)", () => {
      const p = getTerminalPreset("unknown" as TerminalThemeName);
      expect(p).toBeUndefined();
    });
  });
});
