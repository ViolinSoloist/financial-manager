import { describe, expect, it } from "vitest";
import { budgetProgress, isLocalMonth, unbudgetedExpenseTotals } from "./budgets";
import { moneyFromCents } from "./money";
import type { FinancialEntry } from "./model";
import {
  budgetStorageKey,
  BudgetStorageError,
  loadBudgets,
  saveBudgets,
} from "../storage/budget-repository";
import type { KeyValueStorage } from "../storage/transaction-repository";

class MemoryStorage implements KeyValueStorage {
  private readonly values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

function entry(
  id: string,
  amountCents: number,
  options: Partial<FinancialEntry> = {},
): FinancialEntry {
  return {
    id,
    description: id,
    amountCents: moneyFromCents(amountCents),
    direction: "expense",
    classification: "dynamic",
    categoryId: "food",
    date: "2026-12-12",
    status: "settled",
    ...options,
  };
}

describe("monthly budgets", () => {
  it("validates month values without accepting impossible months", () => {
    expect(isLocalMonth("2026-02")).toBe(true);
    expect(isLocalMonth("2026-13")).toBe(false);
    expect(isLocalMonth("0999-12")).toBe(false);
    expect(isLocalMonth("2026-2")).toBe(false);
  });

  it("separates paid and pending expenses and identifies a limit overrun", () => {
    const progress = budgetProgress(
      [
        {
          id: "food-budget",
          month: "2026-12",
          categoryId: "food",
          limitCents: moneyFromCents(10_000),
        },
      ],
      [
        entry("food-a", 8_000),
        entry("food-pending", 3_000, { status: "pending" }),
        entry("food-last-month", 90_000, { date: "2026-11-30" }),
        entry("income", 90_000, { direction: "income" }),
      ],
      "2026-12",
    );

    expect(progress).toEqual([
      {
        budget: {
          id: "food-budget",
          month: "2026-12",
          categoryId: "food",
          limitCents: moneyFromCents(10_000),
        },
        categoryLabel: "Alimentação",
        spentCents: moneyFromCents(8_000),
        pendingCents: moneyFromCents(3_000),
        remainingCents: moneyFromCents(2_000),
        overByCents: moneyFromCents(0),
        percentage: 80,
        state: "warning",
      },
    ]);

    expect(
      budgetProgress(
        [
          {
            id: "food-budget",
            month: "2026-12",
            categoryId: "food",
            limitCents: moneyFromCents(10_000),
          },
        ],
        [entry("food-a", 12_500)],
        "2026-12",
      )[0],
    ).toMatchObject({
      remainingCents: -2_500,
      overByCents: 2_500,
      percentage: 125,
      state: "exceeded",
    });
  });

  it("reports realized expenses outside configured budgets", () => {
    const totals = unbudgetedExpenseTotals(
      [
        {
          id: "food-budget",
          month: "2026-12",
          categoryId: "food",
          limitCents: moneyFromCents(10_000),
        },
      ],
      [
        entry("food", 100),
        entry("transport", 250, { categoryId: "transport" }),
        entry("pending", 300, {
          categoryId: "health",
          status: "pending",
        }),
      ],
      "2026-12",
    );
    expect(totals).toEqual(new Map([["transport", moneyFromCents(250)]]));
  });
});

describe("budget repository", () => {
  const budget = {
    id: "food-december",
    month: "2026-12",
    categoryId: "food",
    limitCents: moneyFromCents(25_000),
  };

  it("stores and loads a validated budget", () => {
    const storage = new MemoryStorage();
    saveBudgets([budget], storage);
    expect(loadBudgets(storage)).toEqual([budget]);
    expect(storage.getItem(budgetStorageKey)).toContain('"schemaVersion":1');
  });

  it("rejects duplicate category budgets for a month", () => {
    expect(() =>
      saveBudgets(
        [
          budget,
          { ...budget, id: "duplicate" },
        ],
        new MemoryStorage(),
      ),
    ).toThrow(BudgetStorageError);
  });

  it("preserves corrupt saved data", () => {
    const storage = new MemoryStorage();
    storage.setItem(budgetStorageKey, "{invalid");
    expect(() => loadBudgets(storage)).toThrow(BudgetStorageError);
    expect(storage.getItem(budgetStorageKey)).toBe("{invalid");
  });
});
