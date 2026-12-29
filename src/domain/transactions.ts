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
  readonly month?: string;
  readonly dateFrom?: string;
  readonly dateTo?: string;
  readonly sortOrder?: "newest-first" | "oldest-first";
}

export interface TransactionMonthSummary {
  readonly month: string;
  readonly count: number;
}

const monthKeyPattern = /^\d{4}-\d{2}$/;

export function transactionMonthKey(date: string): string | null {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(date);
  const year = match?.[1];
  const month = match?.[2];
  if (!year || !month) {
    return null;
  }

  const monthNumber = Number(month);
  if (monthNumber < 1 || monthNumber > 12) {
    return null;
  }

  return `${year}-${month}`;
}

export function listTransactionMonths(
  entries: readonly FinancialEntry[],
): TransactionMonthSummary[] {
  const counts = new Map<string, number>();

  for (const entry of entries) {
    const month = transactionMonthKey(entry.date);
    if (!month) {
      continue;
    }
    counts.set(month, (counts.get(month) ?? 0) + 1);
  }

  return [...counts.entries()]
    .sort(([first], [second]) => first.localeCompare(second))
    .map(([month, count]) => ({ month, count }));
}

function monthIndex(monthKey: string): number {
  const year = Number(monthKey.slice(0, 4));
  const month = Number(monthKey.slice(5, 7));
  return year * 12 + (month - 1);
}

export function resolveTransactionMonth(
  availableMonths: readonly string[],
  preferredMonth: string,
): string | null {
  const firstMonth = availableMonths[0];
  if (!firstMonth) {
    return null;
  }

  if (availableMonths.includes(preferredMonth)) {
    return preferredMonth;
  }

  if (!monthKeyPattern.test(preferredMonth)) {
    return availableMonths[availableMonths.length - 1] ?? firstMonth;
  }

  const targetIndex = monthIndex(preferredMonth);
  let closest = firstMonth;
  let smallestDistance = Math.abs(monthIndex(firstMonth) - targetIndex);

  for (const candidate of availableMonths.slice(1)) {
    const distance = Math.abs(monthIndex(candidate) - targetIndex);
    if (distance < smallestDistance) {
      closest = candidate;
      smallestDistance = distance;
    }
  }

  return closest;
}

export function filterTransactions(
  entries: readonly FinancialEntry[],
  filters: TransactionFilters,
): FinancialEntry[] {
  const search = filters.search.trim().toLocaleLowerCase("pt-BR");

  return entries
    .filter((entry) => {
      if (
        filters.month &&
        transactionMonthKey(entry.date) !== filters.month
      ) {
        return false;
      }
      if (filters.dateFrom && entry.date < filters.dateFrom) {
        return false;
      }
      if (filters.dateTo && entry.date > filters.dateTo) {
        return false;
      }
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
    .sort((first, second) => {
      const sortDirection = filters.sortOrder === "oldest-first" ? -1 : 1;
      return (
        sortDirection *
        (second.date.localeCompare(first.date) ||
          (second.time ?? "").localeCompare(first.time ?? "") ||
          first.description.localeCompare(second.description, "pt-BR"))
      );
    });
}