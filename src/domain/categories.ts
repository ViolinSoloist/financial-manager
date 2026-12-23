import type { TransactionDirection } from "./model";

export interface TransactionCategory {
  readonly id: string;
  readonly label: string;
}

export const transactionCategories: Record<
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

export function categoryName(categoryId: string): string | undefined {
  for (const categories of Object.values(transactionCategories)) {
    const category = categories.find((item) => item.id === categoryId);
    if (category) {
      return category.label;
    }
  }

  return undefined;
}
