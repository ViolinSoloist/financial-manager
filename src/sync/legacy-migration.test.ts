import { describe, expect, it } from "vitest";
import { moneyFromCents } from "../domain/money";
import type { FinancialEntry } from "../domain/model";
import {
  loadTransactions,
  saveTransactions,
  transactionStorageKey,
} from "../storage/transaction-repository";
import {
  categoryStorageKey,
  loadCustomCategories,
  saveCustomCategories,
} from "../storage/category-repository";
import {
  migrateLegacyFinancialRecords,
  readLegacyFinancialRecords,
} from "./legacy-migration";
import type { SyncWritableStorage } from "./data-state";

class MemoryStorage implements SyncWritableStorage {
  readonly values = new Map<string, string>();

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

const legacyEntry: FinancialEntry = {
  id: "legacy-1",
  description: "Conta de luz",
  amountCents: moneyFromCents(4500),
  direction: "expense",
  classification: "dynamic",
  categoryId: "housing",
  date: "2026-12-20",
  status: "settled",
};

describe("legacy financial data migration", () => {
  it("copies old records into the account store while retaining the browser copy", () => {
    const oldBrowserData = new MemoryStorage();
    const accountData = new MemoryStorage();
    saveTransactions([legacyEntry], oldBrowserData);

    const result = migrateLegacyFinancialRecords(oldBrowserData, accountData);

    expect(result.transactions).toBe(1);
    expect(loadTransactions(accountData)).toEqual([legacyEntry]);
    expect(loadTransactions(oldBrowserData)).toEqual([legacyEntry]);
    expect(readLegacyFinancialRecords(oldBrowserData).size).toBe(1);
  });

  it("merges identical IDs once without replacing account records", () => {
    const oldBrowserData = new MemoryStorage();
    const accountData = new MemoryStorage();
    saveTransactions([legacyEntry], oldBrowserData);
    saveTransactions(
      [{ ...legacyEntry, description: "Despesa existente" }],
      accountData,
    );

    expect(() =>
      migrateLegacyFinancialRecords(oldBrowserData, accountData),
    ).toThrow("mesmo identificador e conteúdos diferentes");
    expect(loadTransactions(accountData)[0]?.description).toBe(
      "Despesa existente",
    );
    expect(loadTransactions(oldBrowserData)[0]?.description).toBe(
      "Conta de luz",
    );
  });

  it("preserves local values and reports invalid legacy data", () => {
    const oldBrowserData = new MemoryStorage();
    const accountData = new MemoryStorage();
    oldBrowserData.setItem(transactionStorageKey, "{invalid");
    saveTransactions([legacyEntry], accountData);
    const before = accountData.getItem(transactionStorageKey);

    expect(() =>
      migrateLegacyFinancialRecords(oldBrowserData, accountData),
    ).toThrow("não passaram pela validação");
    expect(accountData.getItem(transactionStorageKey)).toBe(before);
    expect(oldBrowserData.getItem(transactionStorageKey)).toBe("{invalid");
  });

  it("migrates custom categories even when there are no financial entries", () => {
    const oldBrowserData = new MemoryStorage();
    const accountData = new MemoryStorage();
    saveCustomCategories(
      [{ id: "custom-garden", direction: "expense", label: "Jardim" }],
      oldBrowserData,
    );

    expect(oldBrowserData.getItem(categoryStorageKey)).not.toBeNull();
    const result = migrateLegacyFinancialRecords(oldBrowserData, accountData);

    expect(result.imported).toBe(1);
    expect(loadCustomCategories(accountData)).toEqual([
      { id: "custom-garden", direction: "expense", label: "Jardim" },
    ]);
    expect(loadCustomCategories(oldBrowserData)).toEqual(
      loadCustomCategories(accountData),
    );
  });
});
