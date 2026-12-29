import { describe, expect, it } from "vitest";
import { resolveThemePreference } from "./settings-page";

describe("theme preference", () => {
  it("uses the system color scheme only for the system preference", () => {
    expect(resolveThemePreference("system", true)).toBe("dark");
    expect(resolveThemePreference("system", false)).toBe("light");
    expect(resolveThemePreference("light", true)).toBe("light");
    expect(resolveThemePreference("dark", false)).toBe("dark");
  });
});
