import { describe, expect, it } from "vitest";
import { moneyFromCents } from "./money";
import type { FinancialEntry } from "./model";
import {
  classificationFlows,
  compareWithPreviousMonth,
  dailyFinancialFlow,
  expensesByCategory,
  financialInsights,
  monthlyFinancialFlow,
} from "./analytics";

function entry(
  id: string,
  date: string,
  direction: "income" | "expense",
  amountCents: number,
  options: {
    readonly status?: "pending" | "settled";
    readonly classification?: "fixed" | "dynamic";
    readonly categoryId?: string;
  } = {},
): FinancialEntry {
  return {
    id,
    description: id,
    amountCents: moneyFromCents(amountCents),
    direction,
    classification: options.classification ?? "dynamic",
    categoryId:
      options.categoryId ??
      (direction === "income" ? "salary" : "food"),
    date,
    status: options.status ?? "settled",
  };
}

describe("dailyFinancialFlow", () => {
  it("returns every day in a rolling window, including zero days", () => {
    const flows = dailyFinancialFlow(
      [entry("today-income", "2026-12-23", "income", 1_000)],
      "2026-12-23",
      7,
    );

    expect(flows).toHaveLength(7);
    expect(flows.map((flow) => flow.date)).toEqual([
      "2026-12-17",
      "2026-12-18",
      "2026-12-19",
      "2026-12-20",
      "2026-12-21",
      "2026-12-22",
      "2026-12-23",
    ]);
    expect(flows.filter((flow) => flow.incomeCents === 0)).toHaveLength(6);
  });

  it("supports the 30-day analytics window", () => {
    expect(dailyFinancialFlow([], "2026-12-23", 30)).toHaveLength(30);
  });
});

describe("monthlyFinancialFlow", () => {
  it("returns full previous months and a current month through today only", () => {
    const entries = [
      entry("old", "2025-12-31", "income", 100),
      entry("current", "2026-02-20", "income", 25_000),
      entry("pending", "2026-02-21", "expense", 8_000, {
        status: "pending",
      }),
      entry("future", "2026-02-28", "expense", 30_000),
    ];

    expect(monthlyFinancialFlow(entries, "2026-02-22", 3)).toMatchObject([
      { month: "2025-12-01", incomeCents: 100, isPartial: false },
      { month: "2026-01-01", incomeCents: 0, isPartial: false },
      {
        month: "2026-02-01",
        incomeCents: 25_000,
        expenseCents: 0,
        isPartial: true,
      },
    ]);
  });
});

describe("expensesByCategory", () => {
  it("groups settled expenses and excludes pending transactions", () => {
    const expenses = expensesByCategory(
      [
        entry("food-a", "2026-12-02", "expense", 8_000, {
          categoryId: "food",
        }),
        entry("food-b", "2026-12-03", "expense", 2_000, {
          categoryId: "food",
        }),
        entry("rent", "2026-12-04", "expense", 10_000, {
          categoryId: "housing",
        }),
        entry("pending", "2026-12-04", "expense", 9_000, {
          categoryId: "housing",
          status: "pending",
        }),
      ],
      {
        startOn: "2026-12-01",
        endOn: "2026-12-31",
        label: "Dezembro",
      },
    );

    expect(expenses).toEqual([
      {
        categoryId: "food",
        label: "Alimentação",
        amountCents: moneyFromCents(10_000),
        percentage: 50,
      },
      {
        categoryId: "housing",
        label: "Moradia",
        amountCents: moneyFromCents(10_000),
        percentage: 50,
      },
    ]);
  });
});

describe("classificationFlows", () => {
  it("compares fixed and dynamic amounts within each direction", () => {
    const flows = classificationFlows(
      [
        entry("fixed-pay", "2026-12-04", "expense", 6_000, {
          classification: "fixed",
        }),
        entry("dynamic-pay", "2026-12-04", "expense", 4_000),
        entry("salary", "2026-12-04", "income", 20_000, {
          classification: "fixed",
        }),
      ],
      {
        startOn: "2026-12-01",
        endOn: "2026-12-31",
        label: "Dezembro",
      },
    );

    expect(flows).toMatchObject([
      { direction: "income", classification: "fixed", amountCents: 20_000, percentage: 100 },
      { direction: "income", classification: "dynamic", amountCents: 0, percentage: 0 },
      { direction: "expense", classification: "fixed", amountCents: 6_000, percentage: 60 },
      { direction: "expense", classification: "dynamic", amountCents: 4_000, percentage: 40 },
    ]);
  });
});

describe("compareWithPreviousMonth", () => {
  it("compares equal elapsed days and handles a short previous month", () => {
    const comparison = compareWithPreviousMonth(
      [
        entry("current", "2024-03-31", "expense", 4_000),
        entry("previous", "2024-02-29", "expense", 3_000),
        entry("outside-previous", "2024-03-01", "expense", 99_000),
      ],
      "2024-03-31",
    );

    expect(comparison.currentRange).toMatchObject({
      startOn: "2024-03-01",
      endOn: "2024-03-31",
    });
    expect(comparison.previousRange).toMatchObject({
      startOn: "2024-02-01",
      endOn: "2024-02-29",
    });
    expect(comparison.current.expenseCents).toBe(moneyFromCents(103_000));
    expect(comparison.previous.expenseCents).toBe(moneyFromCents(3_000));
    expect(comparison.hasCurrentData).toBe(true);
    expect(comparison.hasPreviousData).toBe(true);
  });
});

describe("financialInsights", () => {
  it("does not claim a trend without data in both comparable periods", () => {
    expect(
      financialInsights(
        [entry("current", "2026-12-02", "expense", 5_000)],
        "2026-12-23",
      ),
    ).toEqual([]);
  });

  it("describes observed changes and category concentration from real totals", () => {
    const insights = financialInsights(
      [
        entry("previous-a", "2026-11-10", "expense", 10_000, {
          categoryId: "food",
        }),
        entry("current-a", "2026-12-10", "expense", 20_000, {
          categoryId: "food",
        }),
        entry("current-b", "2026-12-12", "income", 15_000),
      ],
      "2026-12-23",
    );

    expect(insights[0]).toMatchObject({
      kind: "caution",
      title: "As saídas pagas aumentaram 100% no período comparável.",
    });
    expect(insights[1]).toMatchObject({
      title: "Alimentação representa 100% das saídas pagas.",
    });
  });

  it("labels insight totals as competence expenses when using accrual reporting", () => {
    const insights = financialInsights(
      [
        entry("previous", "2026-11-10", "expense", 10_000),
        entry("current", "2026-12-10", "expense", 20_000),
      ],
      "2026-12-23",
      false,
      "accrual",
    );

    expect(insights[0]?.title).toContain("despesas por competência");
  });
});
