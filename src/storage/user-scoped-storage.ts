import type { KeyValueStorage } from "./transaction-repository";

export interface RemovableKeyValueStorage extends KeyValueStorage {
  removeItem(key: string): void;
}

export class UserScopedStorage implements RemovableKeyValueStorage {
  private readonly prefix: string;

  constructor(
    private readonly storage: RemovableKeyValueStorage,
    userId: string,
  ) {
    if (!userId.trim()) {
      throw new Error("A conta autenticada não possui um identificador válido.");
    }
    this.prefix = `organiza.user.v1:${encodeURIComponent(userId)}:`;
  }

  getItem(key: string): string | null {
    return this.storage.getItem(this.scopedKey(key));
  }

  setItem(key: string, value: string): void {
    this.storage.setItem(this.scopedKey(key), value);
  }

  removeItem(key: string): void {
    this.storage.removeItem(this.scopedKey(key));
  }

  private scopedKey(key: string): string {
    return `${this.prefix}${key}`;
  }
}
