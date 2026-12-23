import { describe, expect, it } from "vitest";
import { moneyFromCents } from "./money";
import type { FixedEntryTemplate } from "./model";
import {
  automaticOccurrenceDates,
  monthlyEquivalentCents,
} from "./fixed-template-schedule";

const subscription: FixedEntryTemplate = {
  id: "streaming",
  name: "Streaming",
  amountCents: moneyFromCents(3_000),
  kind: "subscription",
  direction: "expense",
  categoryId: "leisure",
  schedule: { frequency: "monthly" },
  cycleDay: 31,
  createdOn: "2025-01-28",
};

describe("fixed template schedules", () => {
  it("creates monthly occurrences on the selected cycle day", () => {
    expect(automaticOccurrenceDates(subscription, "2025-03-31")).toEqual([
      "2025-01-31",
      "2025-02-28",
      "2025-03-31",
    ]);
  });

  it("does not create an occurrence before the template was added", () => {
    expect(
      automaticOccurrenceDates(
        { ...subscription, cycleDay: 1, createdOn: "2025-01-15" },
        "2025-01-31",
      ),
    ).toEqual([]);
  });

  it("keeps the selected cycle day after a short month", () => {
    expect(
      automaticOccurrenceDates(
        { ...subscription, createdOn: "2025-02-20" },
        "2025-03-31",
      ),
    ).toEqual(["2025-02-28", "2025-03-31"]);
  });

  it("only generates income automatically when that option is enabled", () => {
    const fixedIncome: FixedEntryTemplate = {
      id: "salary",
      name: "Salário",
      amountCents: moneyFromCents(500_000),
      kind: "fixed-income",
      direction: "income",
      categoryId: "other-income",
      schedule: { frequency: "weekly" },
      cycleDay: 1,
      autoGenerate: true,
      createdOn: "2025-01-01",
    };
    expect(automaticOccurrenceDates(fixedIncome, "2025-01-15")).toEqual([
      "2025-01-01",
      "2025-01-08",
      "2025-01-15",
    ]);
    expect(
      automaticOccurrenceDates(
        { ...fixedIncome, autoGenerate: false },
        "2025-01-15",
      ),
    ).toEqual([]);
  });

  it("converts recurring schedules to a monthly equivalent", () => {
    expect(monthlyEquivalentCents(subscription)).toBe(3_000);
    expect(
      monthlyEquivalentCents({
        ...subscription,
        schedule: { frequency: "annual" },
      }),
    ).toBe(250);
    expect(
      monthlyEquivalentCents({
        ...subscription,
        schedule: { frequency: "custom", interval: 2, unit: "months" },
      }),
    ).toBe(1_500);
    expect(
      monthlyEquivalentCents({
        ...subscription,
        kind: "one-time-expense",
        dueOn: "2025-02-01",
      }),
    ).toBeNull();
  });
});
