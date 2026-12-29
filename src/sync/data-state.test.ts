import { describe, expect, it } from "vitest";
import { moneyFromCents } from "../domain/money";
import type { FinancialEntry } from "../domain/model";
import { budgetStorageKey, saveBudgets } from "../storage/budget-repository";
import { loadCustomCategories, saveCustomCategories } from "../storage/category-repository";
import type { KeyValueStorage } from "../storage/transaction-repository";
import {
  loadTransactionState,
  saveTransactions,
  transactionStorageKey,
} from "../storage/transaction-repository";
import {
  mergeSyncRecords,
  readSyncRecords,
  syncRecordKey,
  writeSyncRecords,
} from "./data-state";
import type { SyncRecord } from "./data-state";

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

const entry: FinancialEntry = {
  id: "entry-1",
  description: "Mercado",
  amountCents: moneyFromCents(1250),
  direction: "expense",
  classification: "dynamic",
  categoryId: "food",
  date: "2026-12-23",
  status: "settled",
};

function transactionRecord(value: FinancialEntry): SyncRecord {
  return {
    key: syncRecordKey("transaction", value.id),
    kind: "transaction",
    id: value.id,
    value,
  };
}

describe("financial sync data state", () => {
  it("round-trips validated records across every supported local dataset", () => {
    const source = new MemoryStorage();
    saveTransactions([entry], source, ["fixed:deleted-once:2026-12-24"]);
    saveCustomCategories(
      [{ id: "custom-pets", direction: "expense", label: "Pets" }],
      source,
    );
    saveBudgets(
      [
        {
          id: "budget-1",
          month: "2026-12",
          categoryId: "food",
          limitCents: moneyFromCents(20_000),
        },
      ],
      source,
    );
    const records = readSyncRecords(source);
    const destination = new MemoryStorage();

    writeSyncRecords(records, destination);

    expect(readSyncRecords(destination)).toEqual(records);
    expect(loadTransactionState(destination)).toEqual({
      entries: [entry],
      suppressedAutomaticOccurrenceIds: ["fixed:deleted-once:2026-12-24"],
    });
    expect(destination.getItem(budgetStorageKey)).toContain('"budget-1"');
    expect(loadCustomCategories(destination)).toEqual([
      { id: "custom-pets", direction: "expense", label: "Pets" },
    ]);
  });

  it("does not modify local records when a remote payload is invalid", () => {
    const storage = new MemoryStorage();
    saveTransactions([entry], storage);
    const before = storage.getItem(transactionStorageKey);
    const invalidRecord = {
      key: "transaction:noncanonical",
      kind: "transaction",
      id: entry.id,
      value: entry,
    } satisfies SyncRecord;
    const badRecords = new Map<string, SyncRecord>([
      [invalidRecord.key, invalidRecord],
    ]);

    expect(() => writeSyncRecords(badRecords, storage)).toThrow(
      "A sincronização encontrou um registro financeiro incompatível.",
    );
    expect(storage.getItem(transactionStorageKey)).toBe(before);
  });

  it("accepts remote-only edits and propagates local-only edits", () => {
    const changedRemotely = {
      ...entry,
      description: "Compra ajustada",
    };
    const changedLocally = {
      ...entry,
      amountCents: moneyFromCents(1500),
    };

    const base = transactionRecord(entry);
    const localEdit = transactionRecord(changedLocally);
    const remoteEdit = transactionRecord(changedRemotely);
    const remoteMerge = mergeSyncRecords(
      new Map([[base.key, base]]),
      new Map([[base.key, base]]),
      new Map([[remoteEdit.key, remoteEdit]]),
    );
    expect(remoteMerge.local.get(base.key)?.value).toEqual(changedRemotely);
    expect(remoteMerge.baseline.get(base.key)?.value).toEqual(changedRemotely);

    const localMerge = mergeSyncRecords(
      new Map([[base.key, base]]),
      new Map([[localEdit.key, localEdit]]),
      new Map([[base.key, base]]),
    );
    expect(localMerge.remote.get(base.key)?.value).toEqual(changedLocally);
    expect(localMerge.conflicts).toHaveLength(0);
  });

  it("preserves and reports simultaneous edits instead of choosing a winner", () => {
    const localEdit = transactionRecord({ ...entry, description: "Local" });
    const remoteEdit = transactionRecord({ ...entry, description: "Nuvem" });
    const result = mergeSyncRecords(
      new Map([[localEdit.key, transactionRecord(entry)]]),
      new Map([[localEdit.key, localEdit]]),
      new Map([[remoteEdit.key, remoteEdit]]),
    );

    expect(result.local.get(localEdit.key)).toEqual(localEdit);
    expect(result.remote.get(remoteEdit.key)).toEqual(remoteEdit);
    expect(result.conflicts).toEqual([
      {
        key: localEdit.key,
        kind: "transaction",
        id: entry.id,
        base: transactionRecord(entry),
        local: localEdit,
        remote: remoteEdit,
      },
    ]);
  });

  it("reports a delete-versus-edit conflict", () => {
    const localKey = syncRecordKey("transaction", entry.id);
    const base = transactionRecord(entry);
    const remoteEdit = transactionRecord({ ...entry, description: "Nuvem" });
    const result = mergeSyncRecords(
      new Map([[localKey, base]]),
      new Map(),
      new Map([[localKey, remoteEdit]]),
    );

    expect(result.conflicts[0]?.local).toBeNull();
    expect(result.conflicts[0]?.remote).toEqual(remoteEdit);
  });
});
