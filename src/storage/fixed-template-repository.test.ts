import { describe, expect, it } from "vitest";
import { moneyFromCents } from "../domain/money";
import type { FixedEntryTemplate } from "../domain/model";
import {
  FixedTemplateStorageError,
  fixedTemplateStorageKey,
  loadFixedTemplates,
  saveFixedTemplates,
} from "./fixed-template-repository";
import type { KeyValueStorage } from "./transaction-repository";

class MemoryStorage implements KeyValueStorage {
  private readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

const template: FixedEntryTemplate = {
  id: "internet",
  name: "Internet",
  amountCents: moneyFromCents(12_990),
  kind: "bill",
  direction: "expense",
  categoryId: "housing",
  schedule: { frequency: "monthly" },
  expiresOn: "2027-12-31",
  createdOn: "2026-12-23",
};

describe("fixed template repository", () => {
  it("starts empty and persists validated templates", () => {
    const storage = new MemoryStorage();

    expect(loadFixedTemplates(storage)).toEqual([]);
    saveFixedTemplates([template], storage);
    expect(loadFixedTemplates(storage)).toEqual([template]);
    expect(storage.getItem(fixedTemplateStorageKey)).toContain('"schemaVersion":2');
  });

  it("migrates and preserves templates saved with the previous format", () => {
    const storage = new MemoryStorage();
    storage.setItem(
      fixedTemplateStorageKey,
      JSON.stringify({
        schemaVersion: 1,
        templates: [
          {
            id: "rent",
            name: "Aluguel",
            amountCents: 120_000,
            direction: "expense",
            categoryId: "housing",
          },
          {
            id: "salary",
            name: "Salário",
            amountCents: 400_000,
            direction: "income",
            categoryId: "other-income",
          },
        ],
      }),
    );

    const migrated = loadFixedTemplates(storage);
    expect(migrated).toHaveLength(2);
    expect(migrated[0]).toMatchObject({
      id: "rent",
      name: "Aluguel",
      amountCents: 120_000,
      kind: "bill",
      direction: "expense",
      categoryId: "housing",
      schedule: { frequency: "monthly" },
    });
    expect(migrated[1]).toMatchObject({
      id: "salary",
      kind: "fixed-income",
      direction: "income",
      autoGenerate: false,
    });
    expect(storage.getItem(fixedTemplateStorageKey)).toContain('"schemaVersion":2');
  });

  it("preserves corrupt data and reports incompatible documents", () => {
    const storage = new MemoryStorage();
    const corrupt = "{invalid";
    storage.setItem(fixedTemplateStorageKey, corrupt);

    expect(() => loadFixedTemplates(storage)).toThrow(
      FixedTemplateStorageError,
    );
    expect(storage.getItem(fixedTemplateStorageKey)).toBe(corrupt);

    storage.setItem(
      fixedTemplateStorageKey,
      JSON.stringify({ schemaVersion: 3, templates: [template] }),
    );
    expect(() => loadFixedTemplates(storage)).toThrow(
      FixedTemplateStorageError,
    );
  });

  it("reports write failures", () => {
    const storage: KeyValueStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota");
      },
    };

    expect(() => saveFixedTemplates([template], storage)).toThrow(
      FixedTemplateStorageError,
    );
  });
});
