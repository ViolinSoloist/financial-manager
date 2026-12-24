import { transactionCategories } from "./categories";
import { moneyFromCents } from "./money";
import type { FinancialEntry, LocalDate } from "./model";
import type { MoneyCents } from "./money";

export interface MonthlyBudget {
  readonly id: string;
  readonly month: string;
  readonly categoryId: string;
  readonly limitCents: MoneyCents;
}

export interface BudgetProgress {
  readonly budget: MonthlyBudget;
  readonly categoryLabel: string;
  readonly spentCents: MoneyCents;
  readonly pendingCents: MoneyCents;
  readonly remainingCents: MoneyCents;
  readonly overByCents: MoneyCents;
  readonly percentage: number;
  readonly state: "within" | "warning" | "exceeded";
}

export function isLocalMonth(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
    return false;
  }
  return Number(value.slice(0, 4)) >= 1000;
}

export function monthForDate(date: LocalDate): string {
  return date.slice(0, 7);
}

export function budgetProgress(
  budgets: readonly MonthlyBudget[],
  entries: readonly FinancialEntry[],
  month: string,
): BudgetProgress[] {
  return budgets
    .filter((budget) => budget.month === month)
    .map((budget) => {
      const matchingEntries = entries.filter(
        (entry) =>
          entry.direction === "expense" &&
          entry.categoryId === budget.categoryId &&
          monthForDate(entry.date) === month,
      );
      const spentCents = moneyFromCents(
        matchingEntries
          .filter((entry) => entry.status === "settled")
          .reduce((total, entry) => total + entry.amountCents, 0),
      );
      const pendingCents = moneyFromCents(
        matchingEntries
          .filter((entry) => entry.status === "pending")
          .reduce((total, entry) => total + entry.amountCents, 0),
      );
      const percentage = Math.round(
        (spentCents / budget.limitCents) * 100,
      );
      const overByCents = moneyFromCents(
        Math.max(0, spentCents - budget.limitCents),
      );
      const state: BudgetProgress["state"] =
        spentCents > budget.limitCents
          ? "exceeded"
          : percentage >= 80
            ? "warning"
            : "within";

      return {
        budget,
        categoryLabel:
          transactionCategories.expense.find(
            (category) => category.id === budget.categoryId,
          )?.label ?? budget.categoryId,
        spentCents,
        pendingCents,
        remainingCents: moneyFromCents(
          budget.limitCents - spentCents,
        ),
        overByCents,
        percentage,
        state,
      };
    })
    .sort((first, second) =>
      first.categoryLabel.localeCompare(second.categoryLabel, "pt-BR"),
    );
}

export function unbudgetedExpenseTotals(
  budgets: readonly MonthlyBudget[],
  entries: readonly FinancialEntry[],
  month: string,
): Map<string, MoneyCents> {
  const budgetedCategories = new Set(
    budgets
      .filter((budget) => budget.month === month)
      .map((budget) => budget.categoryId),
  );
  const totals = new Map<string, number>();

  for (const entry of entries) {
    if (
      entry.direction !== "expense" ||
      entry.status !== "settled" ||
      monthForDate(entry.date) !== month ||
      budgetedCategories.has(entry.categoryId)
    ) {
      continue;
    }
    totals.set(
      entry.categoryId,
      (totals.get(entry.categoryId) ?? 0) + entry.amountCents,
    );
  }

  return new Map(
    [...totals].map(([categoryId, cents]) => [
      categoryId,
      moneyFromCents(cents),
    ]),
  );
}
