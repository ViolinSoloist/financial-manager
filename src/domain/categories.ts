import type { TransactionDirection } from "./model";

export interface TransactionCategory {
  readonly id: string;
  readonly label: string;
}

export interface CustomTransactionCategory extends TransactionCategory {
  readonly direction: TransactionDirection;
}

const builtInCategories: Record<
  TransactionDirection,
  readonly TransactionCategory[]
> = {
  income: [
    { id: "salary", label: "Salário" },
    { id: "freelance", label: "Renda extra" },
    { id: "benefits", label: "Benefícios" },
    { id: "other-income", label: "Outras entradas" },
  ],
  expense: [
    { id: "housing", label: "Moradia" },
    { id: "food", label: "Alimentação" },
    { id: "transport", label: "Transporte" },
    { id: "health", label: "Saúde" },
    { id: "leisure", label: "Lazer" },
    { id: "education", label: "Educação" },
    { id: "subscriptions", label: "Assinaturas" },
    { id: "other-expense", label: "Outras saídas" },
  ],
};

export const transactionCategories: Record<
  TransactionDirection,
  readonly TransactionCategory[]
> = {
  income: builtInCategories.income,
  expense: builtInCategories.expense,
};

let customCategories: readonly CustomTransactionCategory[] = [];

function normalizeLabel(label: string): string {
  return label
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLocaleLowerCase("pt-BR");
}

export function isCustomTransactionCategory(
  value: unknown,
): value is CustomTransactionCategory {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const category = value as Record<string, unknown>;
  return (
    typeof category.id === "string" &&
    /^custom-[a-z0-9-]{1,64}$/.test(category.id) &&
    typeof category.label === "string" &&
    category.label === category.label.trim() &&
    category.label.length > 0 &&
    category.label.length <= 40 &&
    (category.direction === "income" || category.direction === "expense")
  );
}

export function isCustomTransactionCategoryList(
  value: unknown,
): value is readonly CustomTransactionCategory[] {
  if (!Array.isArray(value) || !value.every(isCustomTransactionCategory)) {
    return false;
  }

  const ids = new Set<string>();
  const labels = new Set<string>();
  for (const category of value) {
    const builtIns = builtInCategories[category.direction];
    const normalizedLabel = normalizeLabel(category.label);
    const labelKey = `${category.direction}:${normalizedLabel}`;
    if (
      ids.has(category.id) ||
      labels.has(labelKey) ||
      builtIns.some(
        (builtIn) =>
          builtIn.id === category.id ||
          normalizeLabel(builtIn.label) === normalizedLabel,
      )
    ) {
      return false;
    }
    ids.add(category.id);
    labels.add(labelKey);
  }
  return true;
}

export function setCustomTransactionCategories(
  categories: readonly CustomTransactionCategory[],
): void {
  if (!isCustomTransactionCategoryList(categories)) {
    throw new Error("A lista de categorias personalizadas é inválida.");
  }
  customCategories = categories.map((category) => ({ ...category }));
  transactionCategories.income = [
    ...builtInCategories.income,
    ...customCategories
      .filter((category) => category.direction === "income")
      .map(({ id, label }) => ({ id, label })),
  ];
  transactionCategories.expense = [
    ...builtInCategories.expense,
    ...customCategories
      .filter((category) => category.direction === "expense")
      .map(({ id, label }) => ({ id, label })),
  ];
}

export function getCustomTransactionCategories(): readonly CustomTransactionCategory[] {
  return customCategories.map((category) => ({ ...category }));
}

export function categoryName(categoryId: string): string | undefined {
  for (const categories of Object.values(transactionCategories)) {
    const category = categories.find((item) => item.id === categoryId);
    if (category) {
      return category.label;
    }
  }

  return undefined;
}
