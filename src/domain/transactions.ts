import { categoryName } from "./categories";
import type {
  FinancialEntry,
  TransactionClassification,
  TransactionDirection,
  TransactionStatus,
} from "./model";

export interface TransactionFilters {
  readonly direction: TransactionDirection | "all";
  readonly classification: TransactionClassification | "all";
  readonly status: TransactionStatus | "all";
  readonly categoryId: string | "all";
  readonly search: string;
}

export function filterTransactions(
  entries: readonly FinancialEntry[],
  filters: TransactionFilters,
): FinancialEntry[] {
  const search = filters.search.trim().toLocaleLowerCase("pt-BR");

  return entries
    .filter((entry) => {
      if (filters.direction !== "all" && entry.direction !== filters.direction) {
        return false;
      }
      if (
        filters.classification !== "all" &&
        entry.classification !== filters.classification
      ) {
        return false;
      }
      if (filters.status !== "all" && entry.status !== filters.status) {
        return false;
      }
      if (filters.categoryId !== "all" && entry.categoryId !== filters.categoryId) {
        return false;
      }

      if (search) {
        const searchableText = `${entry.description} ${categoryName(entry.categoryId) ?? ""}`
          .toLocaleLowerCase("pt-BR");
        if (!searchableText.includes(search)) {
          return false;
        }
      }

      return true;
    })
    .sort(
      (first, second) =>
        second.date.localeCompare(first.date) ||
        (second.time ?? "").localeCompare(first.time ?? "") ||
        first.description.localeCompare(second.description, "pt-BR"),
    );
}
