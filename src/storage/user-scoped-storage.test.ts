import { describe, expect, it } from "vitest";
import { UserScopedStorage } from "./user-scoped-storage";

class MemoryStorage {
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

describe("UserScopedStorage", () => {
  it("isolates records by authenticated user and preserves unscoped local data", () => {
    const browserStorage = new MemoryStorage();
    browserStorage.setItem("organiza.transactions.v1", "legacy");

    const firstAccount = new UserScopedStorage(browserStorage, "user/one");
    const secondAccount = new UserScopedStorage(browserStorage, "user/two");
    firstAccount.setItem("organiza.transactions.v1", "first");
    secondAccount.setItem("organiza.transactions.v1", "second");

    expect(firstAccount.getItem("organiza.transactions.v1")).toBe("first");
    expect(secondAccount.getItem("organiza.transactions.v1")).toBe("second");
    expect(browserStorage.getItem("organiza.transactions.v1")).toBe("legacy");

    firstAccount.removeItem("organiza.transactions.v1");
    expect(firstAccount.getItem("organiza.transactions.v1")).toBeNull();
    expect(secondAccount.getItem("organiza.transactions.v1")).toBe("second");
  });

  it("rejects an empty account identifier", () => {
    const storage = new MemoryStorage();
    expect(() => new UserScopedStorage(storage, " ")).toThrow(
      "A conta autenticada não possui um identificador válido.",
    );
  });
});
