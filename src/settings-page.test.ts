import { describe, expect, it } from "vitest";
import { isFontSizePreference, resolveThemePreference } from "./settings-page";

describe("theme preference", () => {
  it("uses the system color scheme only for the system preference", () => {
    expect(resolveThemePreference("system", true)).toBe("dark");
    expect(resolveThemePreference("system", false)).toBe("light");
    expect(resolveThemePreference("light", true)).toBe("light");
    expect(resolveThemePreference("dark", false)).toBe("dark");
  });

  describe("font size preference", () => {
    it("accepts only the supported font size values", () => {
      expect(isFontSizePreference("compact")).toBe(true);
      expect(isFontSizePreference("normal")).toBe(true);
      expect(isFontSizePreference("large")).toBe(true);
      expect(isFontSizePreference("huge")).toBe(false);
    });
  });
});
