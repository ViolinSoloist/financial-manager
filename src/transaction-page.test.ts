import { describe, expect, it } from "vitest";
import { formatSelectedDays } from "./transaction-page";

describe("formatSelectedDays", () => {
  it("orders selected days and compacts runs of at least three days", () => {
    expect(
      formatSelectedDays([
        "2026-12-10",
        "2026-12-08",
        "2026-12-02",
        "2026-12-06",
        "2026-12-01",
        "2026-12-07",
        "2026-12-03",
      ]),
    ).toBe("Dias 1 a 3, 6 a 8 e 10");
  });

  it("lists pairs individually and labels a single day in singular", () => {
    expect(formatSelectedDays(["2026-12-02", "2026-12-01"])).toBe(
      "Dias 1 e 2",
    );
    expect(formatSelectedDays(["2026-12-01"])).toBe("Dia 1");
    expect(formatSelectedDays([])).toBeNull();
  });
});
