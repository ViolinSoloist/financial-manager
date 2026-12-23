import { describe, expect, it } from "vitest";
import { moneyFromCents } from "./domain/money";
import type { FinancialEntry } from "./domain/model";
import {
  dashboardPeriodRange,
  dashboardPeriodTotals,
  nextDashboardPeriod,
} from "./dashboard-periods";

describe("nextDashboardPeriod", () => {
  it("cycles day, week, month, year, and back to day", () => {
    expect(nextDashboardPeriod("day")).toBe("week");
    expect(nextDashboardPeriod("week")).toBe("month");
    expect(nextDashboardPeriod("month")).toBe("year");
    expect(nextDashboardPeriod("year")).toBe("day");
  });

  describe("dashboardPeriodRange", () => {
    it("uses Monday as the first day of the week and ends at today", () => {
      expect(dashboardPeriodRange("week", "2024-02-29")).toEqual({
        startOn: "2024-02-26",
        endOn: "2024-02-29",
        label: expect.any(String),
      });
    });

    it("handles month and year boundaries", () => {
      expect(dashboardPeriodRange("month", "2024-02-29").startOn).toBe(
        "2024-02-01",
      );
      expect(dashboardPeriodRange("year", "2025-01-02").startOn).toBe(
        "2025-01-01",
      );
      expect(dashboardPeriodRange("day", "2025-01-02").startOn).toBe(
        "2025-01-02",
      );
    });
  });

  describe("dashboardPeriodTotals", () => {
    const entries: FinancialEntry[] = [
      {
        id: "yesterday",
        description: "Ontem",
        amountCents: moneyFromCents(100),
        direction: "expense",
        classification: "dynamic",
        categoryId: "food",
        date: "2024-02-25",
        status: "settled",
      },
      {
        id: "received",
        description: "Entrada",
        amountCents: moneyFromCents(25_000),
        direction: "income",
        classification: "dynamic",
        categoryId: "salary",
        date: "2024-02-27",
        status: "settled",
      },
      {
        id: "pending",
        description: "Conta",
        amountCents: moneyFromCents(5_000),
        direction: "expense",
        classification: "fixed",
        categoryId: "housing",
        date: "2024-02-29",
        status: "pending",
      },
    ];

    it("keeps pending amounts separate from settled period totals", () => {
      expect(dashboardPeriodTotals(entries, "week", "2024-02-29")).toMatchObject({
        incomeCents: moneyFromCents(25_000),
        expenseCents: moneyFromCents(0),
        pendingExpenseCents: moneyFromCents(5_000),
        netCashFlowCents: moneyFromCents(25_000),
        startOn: "2024-02-26",
        endOn: "2024-02-29",
      });
    });
  });
});
