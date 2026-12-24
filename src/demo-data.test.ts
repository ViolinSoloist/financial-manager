import { describe, expect, it } from "vitest";
import type { MonthlyBudget } from "./domain/budgets";
import type { FinancialAsset, FinancialEntry, FixedEntryTemplate } from "./domain/model";
import { moneyFromCents } from "./domain/money";
import { generateAutomaticEntries } from "./domain/automatic-entries";
import { addDemoData, demoDataPrefix, DemoDataStorageError, removeDemoData } from "./demo-data";
import { loadBudgets, saveBudgets, budgetStorageKey } from "./storage/budget-repository";
import {
  fixedTemplateStorageKey,
  loadFixedTemplates,
  saveFixedTemplates,
} from "./storage/fixed-template-repository";
import {
  investmentStorageKey,
  loadInvestments,
  saveInvestments,
} from "./storage/investment-repository";
import {
  loadTransactionState,
  saveTransactions,
  transactionStorageKey,
} from "./storage/transaction-repository";
import type { KeyValueStorage } from "./storage/transaction-repository";

class MemoryStorage implements KeyValueStorage {
  private readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

class FailingStorage extends MemoryStorage {
  private armed = false;
  private failed = false;

  arm(): void {
    this.armed = true;
  }

  override setItem(key: string, value: string): void {
    if (this.armed && key === budgetStorageKey && !this.failed) {
      this.failed = true;
      throw new Error("Quota exceeded");
    }
    super.setItem(key, value);
  }
}

const today = "2026-12-23";
const userEntry: FinancialEntry = {
  id: "user-entry",
  description: "Lançamento pessoal",
  amountCents: moneyFromCents(5_000),
  direction: "expense",
  classification: "dynamic",
  categoryId: "food",
  date: today,
  status: "settled",
};
const userTemplate: FixedEntryTemplate = {
  id: "user-template",
  kind: "bill",
  direction: "expense",
  name: "Conta pessoal",
  amountCents: moneyFromCents(10_000),
  categoryId: "housing",
  schedule: { frequency: "monthly" },
  createdOn: today,
};
const userBudget: MonthlyBudget = {
  id: "user-budget",
  month: "2026-12",
  categoryId: "food",
  limitCents: moneyFromCents(80_000),
};
const userAsset: FinancialAsset = {
  id: "user-asset",
  kind: "investment",
  name: "Investimento pessoal",
  institution: "Instituição pessoal",
  principalCents: moneyFromCents(100_000),
  currentValueCents: moneyFromCents(101_000),
  annualRateBasisPoints: null,
  updatedOn: today,
};

describe("development example data", () => {
  it("adds varied examples without overwriting existing user records", () => {
    const storage = new MemoryStorage();
    saveTransactions([userEntry], storage);
    saveFixedTemplates([userTemplate], storage);
    saveBudgets([userBudget], storage);
    saveInvestments([userAsset], storage);

    const result = addDemoData(storage, today);
    expect(result).toEqual({
      transactions: 40,
      commitments: 6,
      budgets: 2,
      assets: 4,
      skippedBudgets: 1,
    });
    expect(loadTransactionState(storage).entries).toContainEqual(userEntry);
    expect(loadFixedTemplates(storage)).toContainEqual(userTemplate);
    expect(loadBudgets(storage)).toContainEqual(userBudget);
    expect(loadInvestments(storage)).toContainEqual(userAsset);
    const transactionState = loadTransactionState(storage);
    expect(
      transactionState.entries.some(
        (entry) => entry.id === `${demoDataPrefix}transaction:prior-market`,
      ),
    ).toBe(true);
    const salaryTemplateId = `${demoDataPrefix}template:salary`;
    const salaries = transactionState.entries.filter(
      (entry) => entry.fixedTemplateId === salaryTemplateId,
    );
    expect(salaries).toHaveLength(6);
    expect(new Set(salaries.map((entry) => entry.date.slice(0, 7))).size).toBe(6);
    expect(
      transactionState.entries
        .filter((entry) => entry.status === "settled")
        .every((entry) => entry.date <= today),
    ).toBe(true);
    expect(
      generateAutomaticEntries(
        loadFixedTemplates(storage),
        transactionState.entries,
        transactionState.suppressedAutomaticOccurrenceIds,
        today,
      ).some((entry) => entry.fixedTemplateId === salaryTemplateId),
    ).toBe(false);
  });

  it("is idempotent when examples are added repeatedly", () => {
    const storage = new MemoryStorage();
    const first = addDemoData(storage, today);
    const second = addDemoData(storage, today);
    expect(first.transactions).toBe(40);
    expect(second).toEqual({
      transactions: 0,
      commitments: 0,
      budgets: 0,
      assets: 0,
      skippedBudgets: 0,
    });
    expect(loadTransactionState(storage).entries).toHaveLength(40);
    expect(loadFixedTemplates(storage)).toHaveLength(6);
    expect(loadInvestments(storage)).toHaveLength(4);
  });

  it("does not restore a suppressed automatic example occurrence", () => {
    const storage = new MemoryStorage();
    const suppressedSalary = `fixed:${demoDataPrefix}template:salary:${today}`;
    saveTransactions([], storage, [suppressedSalary]);

    const result = addDemoData(storage, today);

    expect(result.transactions).toBe(39);
    expect(
      loadTransactionState(storage).entries.some(
        (entry) => entry.id === suppressedSalary,
      ),
    ).toBe(false);
  });

  it("does not mark a future salary occurrence as already paid", () => {
    const storage = new MemoryStorage();
    saveFixedTemplates(
      [
        {
          id: `${demoDataPrefix}template:salary`,
          kind: "fixed-income",
          direction: "income",
          name: "Salário (exemplo)",
          amountCents: moneyFromCents(420_000),
          categoryId: "other-income",
          schedule: { frequency: "monthly" },
          cycleDay: 28,
          autoGenerate: true,
          createdOn: today,
        },
      ],
      storage,
    );

    const result = addDemoData(storage, today);
    const salaryEntries = loadTransactionState(storage).entries.filter(
      (entry) => entry.fixedTemplateId === `${demoDataPrefix}template:salary`,
    );

    expect(result.transactions).toBe(39);
    expect(salaryEntries).toHaveLength(5);
    expect(salaryEntries.every((entry) => entry.date <= today)).toBe(true);
  });

  it("removes only example records, their recurring suppressions, and no user data", () => {
    const storage = new MemoryStorage();
    saveTransactions([userEntry], storage);
    saveFixedTemplates([userTemplate], storage);
    saveBudgets([userBudget], storage);
    saveInvestments([userAsset], storage);
    addDemoData(storage, today);

    const transactionState = loadTransactionState(storage);
    const salaryOccurrence = `fixed:${demoDataPrefix}template:salary:${today}`;
    saveTransactions(
      transactionState.entries,
      storage,
      [salaryOccurrence],
    );

    const removed = removeDemoData(storage);
    expect(removed).toEqual({
      transactions: 40,
      commitments: 6,
      budgets: 2,
      assets: 4,
      skippedBudgets: 0,
    });
    expect(loadTransactionState(storage)).toEqual({
      entries: [userEntry],
      suppressedAutomaticOccurrenceIds: [],
    });
    expect(loadFixedTemplates(storage)).toEqual([userTemplate]);
    expect(loadBudgets(storage)).toEqual([userBudget]);
    expect(loadInvestments(storage)).toEqual([userAsset]);
  });

  it("restores all preexisting data if a multi-store write fails", () => {
    const storage = new FailingStorage();
    saveTransactions([userEntry], storage);
    saveFixedTemplates([userTemplate], storage);
    saveBudgets([userBudget], storage);
    saveInvestments([userAsset], storage);
    const before = [
      transactionStorageKey,
      fixedTemplateStorageKey,
      budgetStorageKey,
      investmentStorageKey,
    ].map((key) => storage.getItem(key));

    storage.arm();
    expect(() => addDemoData(storage, today)).toThrow(DemoDataStorageError);
    expect(
      [
        transactionStorageKey,
        fixedTemplateStorageKey,
        budgetStorageKey,
        investmentStorageKey,
      ].map((key) => storage.getItem(key)),
    ).toEqual(before);
  });
});
