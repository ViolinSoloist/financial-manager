import { describe, expect, it } from "vitest";
import { formatDueCountdown } from "./dates";

describe("formatDueCountdown", () => {
  it("returns pending when a bill has no due date", () => {
    expect(formatDueCountdown(undefined, "2026-12-23")).toBe("Pendente");
  });

  it("describes today and near due dates in days", () => {
    expect(formatDueCountdown("2026-12-23", "2026-12-23")).toBe("Vence hoje");
    expect(formatDueCountdown("2026-12-24", "2026-12-23")).toBe("Vence em 1 dia");
    expect(formatDueCountdown("2026-12-29", "2026-12-23")).toBe("Vence em 6 dias");
  });

  it("switches to weeks after six days", () => {
    expect(formatDueCountdown("2026-12-30", "2026-12-23")).toBe(
      "Vence em 1 semana",
    );
    expect(formatDueCountdown("2026-12-31", "2026-12-23")).toBe(
      "Vence em 1 semana e 1 dia",
    );
    expect(formatDueCountdown("2027-01-06", "2026-12-23")).toBe(
      "Vence em 2 semanas",
    );
  });

  it("shows overdue bills using the same day and week thresholds", () => {
    expect(formatDueCountdown("2026-12-20", "2026-12-23")).toBe(
      "Atrasada há 3 dias",
    );
    expect(formatDueCountdown("2026-12-16", "2026-12-23")).toBe(
      "Atrasada há 1 semana",
    );
  });

  it("rejects invalid calendar dates", () => {
    expect(() => formatDueCountdown("2026-02-30", "2026-02-23")).toThrow(
      RangeError,
    );
  });
});
