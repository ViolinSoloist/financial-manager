import { transactionCategories } from "../domain/categories";
import { isLocalMonth } from "../domain/budgets";
import { moneyFromCents } from "../domain/money";
import type { MonthlyBudget } from "../domain/budgets";
import type { KeyValueStorage } from "./transaction-repository";

export const budgetStorageKey = "organiza.budgets.v1";

interface StoredBudgets {
  readonly schemaVersion: 1;
  readonly budgets: readonly MonthlyBudget[];
}

export class BudgetStorageError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "BudgetStorageError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validCategory(categoryId: unknown): categoryId is string {
  return (
    typeof categoryId === "string" &&
    transactionCategories.expense.some(
      (category) => category.id === categoryId,
    )
  );
}

export function isMonthlyBudget(value: unknown): value is MonthlyBudget {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    value.id.length > 0 &&
    isLocalMonth(value.month) &&
    validCategory(value.categoryId) &&
    typeof value.limitCents === "number" &&
    Number.isSafeInteger(value.limitCents) &&
    value.limitCents > 0
  );
}

function hasUniqueCategoryMonths(
  budgets: readonly MonthlyBudget[],
): boolean {
  const keys = budgets.map(
    (budget) => `${budget.month}:${budget.categoryId}`,
  );
  return new Set(keys).size === keys.length;
}

export function loadBudgets(storage: KeyValueStorage): MonthlyBudget[] {
  let serialized: string | null;
  try {
    serialized = storage.getItem(budgetStorageKey);
  } catch (cause) {
    throw new BudgetStorageError(
      "Não foi possível acessar os orçamentos salvos neste navegador.",
      { cause },
    );
  }
  if (serialized === null) {
    return [];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch (cause) {
    throw new BudgetStorageError(
      "Os dados dos orçamentos estão inválidos e foram preservados.",
      { cause },
    );
  }
  if (
    !isRecord(parsed) ||
    parsed.schemaVersion !== 1 ||
    !Array.isArray(parsed.budgets) ||
    !parsed.budgets.every(isMonthlyBudget) ||
    !hasUniqueCategoryMonths(parsed.budgets)
  ) {
    throw new BudgetStorageError(
      "O formato dos orçamentos salvos não é compatível. Os dados foram preservados.",
    );
  }

  return parsed.budgets.map((budget) => ({
    ...budget,
    limitCents: moneyFromCents(budget.limitCents),
  }));
}

export function saveBudgets(
  budgets: readonly MonthlyBudget[],
  storage: KeyValueStorage,
): void {
  if (
    !budgets.every(isMonthlyBudget) ||
    !hasUniqueCategoryMonths(budgets)
  ) {
    throw new BudgetStorageError(
      "Não foi possível salvar: cada categoria pode ter apenas um orçamento por mês.",
    );
  }

  const document: StoredBudgets = {
    schemaVersion: 1,
    budgets,
  };
  try {
    storage.setItem(budgetStorageKey, JSON.stringify(document));
  } catch (cause) {
    throw new BudgetStorageError(
      "Não foi possível salvar o orçamento neste navegador. Confira o espaço disponível e tente novamente.",
      { cause },
    );
  }
}
