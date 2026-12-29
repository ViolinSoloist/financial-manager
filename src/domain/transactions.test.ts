import { describe, expect, it } from "vitest";
import { moneyFromCents } from "./money";
import { filterTransactions } from "./transactions";
import type { FinancialEntry } from "./model";

const entries: FinancialEntry[] = [
  {
    id: "salary",
    description: "Salário mensal",
    amountCents: moneyFromCents(500_000),
    direction: "income",
    classification: "fixed",
    categoryId: "salary",
    date: "2026-12-05",
    status: "settled",
  },
  {
    id: "groceries",
    description: "Supermercado",
    amountCents: moneyFromCents(12_500),
    direction: "expense",
    classification: "dynamic",
    categoryId: "food",
    date: "2026-12-20",
    status: "settled",
  },
  {
    id: "rent",
    description: "Aluguel",
    amountCents: moneyFromCents(180_000),
    direction: "expense",
    classification: "fixed",
    categoryId: "housing",
    date: "2026-12-25",
    status: "pending",
  },
];

const allFilters = {
  direction: "all",
  classification: "all",
  status: "all",
  categoryId: "all",
  search: "",
} as const;

describe("filterTransactions", () => {
  it("filters by direction, classification, status, category, and localized search", () => {
    expect(
      filterTransactions(entries, { ...allFilters, direction: "income" }).map(
        (entry) => entry.id,
      ),
    ).toEqual(["salary"]);

    expect(
      filterTransactions(entries, {
        ...allFilters,
        classification: "fixed",
        status: "pending",
      }).map((entry) => entry.id),
    ).toEqual(["rent"]);

    expect(
      filterTransactions(entries, { ...allFilters, categoryId: "food" }).map(
        (entry) => entry.id,
      ),
    ).toEqual(["groceries"]);

    expect(
      filterTransactions(entries, { ...allFilters, search: "alimentação" }).map(
        (entry) => entry.id,
      ),
    ).toEqual(["groceries"]);
  });

  it("sorts results by date, newest first", () => {
    expect(filterTransactions(entries, allFilters).map((entry) => entry.id)).toEqual([
      "rent",
      "groceries",
      "salary",
    ]);
  });

  it("sorts entries on the same day by time, newest first", () => {
    const timedEntries: FinancialEntry[] = [
      { ...entries[0], id: "morning", date: "2026-12-23", time: "09:15" },
      { ...entries[1], id: "evening", date: "2026-12-23", time: "20:30" },
    ];

    expect(
      filterTransactions(timedEntries, allFilters).map((entry) => entry.id),
    ).toEqual(["evening", "morning"]);
  });

  it("reverses the date and time order when oldest first is selected", () => {
    const timedEntries: FinancialEntry[] = [
      { ...entries[0], id: "morning", date: "2026-12-23", time: "09:15" },
      { ...entries[1], id: "evening", date: "2026-12-23", time: "20:30" },
      { ...entries[2], id: "oldest", date: "2026-12-05" },
    ];

    expect(
      filterTransactions(timedEntries, {
        ...allFilters,
        sortOrder: "oldest-first",
      }).map((entry) => entry.id),
    ).toEqual(["oldest", "morning", "evening"]);
  });

  it("filters inclusively by date range across month boundaries", () => {
    expect(
      filterTransactions(
        [
          ...entries,
          { ...entries[0], id: "new-year", date: "2027-01-01" },
        ],
        {
          ...allFilters,
          dateFrom: "2026-12-25",
          dateTo: "2027-01-01",
        },
      ).map((entry) => entry.id),
    ).toEqual(["new-year", "rent"]);
  });
});
