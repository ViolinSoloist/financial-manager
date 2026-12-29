import { describe, expect, it } from "vitest";
import {
  CategoryStorageError,
  categoryStorageKey,
  loadCustomCategories,
  saveCustomCategories,
} from "./category-repository";
import type { KeyValueStorage } from "./transaction-repository";

class MemoryStorage implements KeyValueStorage {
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

describe("custom category storage", () => {
  it("round-trips categories without modifying built-in storage keys", () => {
    const storage = new MemoryStorage();
    const categories = [
      { id: "custom-pets", direction: "expense", label: "Pets" },
      { id: "custom-side-income", direction: "income", label: "Extra" },
    ] as const;

    saveCustomCategories(categories, storage);

    expect(loadCustomCategories(storage)).toEqual(categories);
    expect(storage.values.size).toBe(1);
    expect(storage.getItem(categoryStorageKey)).toContain('"schemaVersion":1');
  });

  it("removes the catalog key when the final custom category is deleted", () => {
    const storage = new MemoryStorage();
    saveCustomCategories(
      [{ id: "custom-pets", direction: "expense", label: "Pets" }],
      storage,
    );

    saveCustomCategories([], storage);

    expect(storage.getItem(categoryStorageKey)).toBeNull();
    expect(loadCustomCategories(storage)).toEqual([]);
  });

  it("preserves malformed category data and rejects duplicate labels", () => {
    const storage = new MemoryStorage();
    storage.setItem(categoryStorageKey, "{");
    expect(() => loadCustomCategories(storage)).toThrow(CategoryStorageError);

    expect(() =>
      saveCustomCategories(
        [
          { id: "custom-one", direction: "expense", label: "Casa" },
          { id: "custom-two", direction: "expense", label: "casa" },
        ],
        storage,
      ),
    ).toThrow(CategoryStorageError);
    expect(storage.getItem(categoryStorageKey)).toBe("{");
  });
});
