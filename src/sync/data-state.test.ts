import { describe, expect, it } from "vitest";
import { moneyFromCents } from "../domain/money";
import { createInstallmentSnapshots, createInvoicePayment } from "../domain/credit-cards";
import type { CreditCard, CreditPurchase, FinancialEntry } from "../domain/model";
import { budgetStorageKey, saveBudgets } from "../storage/budget-repository";
import { loadCustomCategories, saveCustomCategories } from "../storage/category-repository";
import {
  loadCreditLedger,
  saveCreditLedger,
} from "../storage/credit-ledger-repository";
import {
  loadReportingBasis,
  saveReportingBasis,
} from "../storage/reporting-basis-repository";
import type { KeyValueStorage } from "../storage/transaction-repository";
import {
  loadTransactionState,
  saveTransactions,
  transactionStorageKey,
} from "../storage/transaction-repository";
import {
  applySyncConflictChoice,
  mergeSyncRecords,
  recordCountByKind,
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

const card: CreditCard = {
  id: "card-1",
  name: "Cartão",
  closingDay: 20,
  dueDay: 10,
};

const purchase: CreditPurchase = {
  id: "purchase-1",
  cardId: card.id,
  description: "Mercado",
  totalAmountCents: moneyFromCents(5_001),
  categoryId: "food",
  purchaseDate: "2026-12-10",
  installmentCount: 2,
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
    expect(destination.getItem("organiza.reporting-basis.v1")).toBeNull();
  });

  it("syncs each credit fact and the global reporting basis as independent records", () => {
    const source = new MemoryStorage();
    const installments = createInstallmentSnapshots(card, purchase);
    const payment = createInvoicePayment(
      card.id,
      "2026-12",
      "2027-01-05",
      installments,
    );
    saveCreditLedger(
      { cards: [card], purchases: [purchase], installments, payments: [payment] },
      source,
    );
    saveReportingBasis("accrual", source);

    const records = readSyncRecords(source);
    const destination = new MemoryStorage();
    writeSyncRecords(records, destination);
    const counts = recordCountByKind(records);

    expect(counts).toMatchObject({
      "credit-card": 1,
      "credit-purchase": 1,
      "credit-installment": 2,
      "invoice-payment": 1,
      "reporting-preference": 1,
    });
    expect(loadCreditLedger(destination)).toEqual({
      cards: [card],
      purchases: [purchase],
      installments,
      payments: [payment],
    });
    expect(loadReportingBasis(destination)).toBe("accrual");
    expect(readSyncRecords(destination)).toEqual(records);
  });

  it("groups cross-record invoice conflicts and resolves the credit ledger atomically", () => {
    const secondCard: CreditCard = {
      id: "card-2",
      name: "Outro cartão",
      closingDay: 20,
      dueDay: 10,
    };
    const secondPurchase: CreditPurchase = {
      ...purchase,
      id: "purchase-2",
      cardId: secondCard.id,
    };
    const installments = createInstallmentSnapshots(card, purchase);
    const secondInstallments = createInstallmentSnapshots(
      secondCard,
      secondPurchase,
    );
    const payment = createInvoicePayment(
      card.id,
      "2026-12",
      "2027-01-05",
      installments,
    );
    const baselineStorage = new MemoryStorage();
    saveCreditLedger(
      {
        cards: [card, secondCard],
        purchases: [purchase],
        installments,
        payments: [],
      },
      baselineStorage,
    );
    const localStorage = new MemoryStorage();
    saveCreditLedger(
      {
        cards: [card, secondCard],
        purchases: [secondPurchase],
        installments: secondInstallments,
        payments: [],
      },
      localStorage,
    );
    const remoteStorage = new MemoryStorage();
    saveCreditLedger(
      {
        cards: [card, secondCard],
        purchases: [purchase],
        installments,
        payments: [payment],
      },
      remoteStorage,
    );

    const baseline = readSyncRecords(baselineStorage);
    const local = readSyncRecords(localStorage);
    const remote = readSyncRecords(remoteStorage);
    const merged = mergeSyncRecords(baseline, local, remote);

    expect(merged.conflicts).toHaveLength(4);
    expect(
      merged.conflicts.every(
        (conflict) =>
          conflict.group === `credit-ledger:${encodeURIComponent(card.id)}`,
      ),
    ).toBe(true);
    expect(merged.local.has(syncRecordKey("credit-purchase", secondPurchase.id)))
      .toBe(true);
    expect(merged.remote.has(syncRecordKey("credit-purchase", secondPurchase.id)))
      .toBe(true);
    expect(
      applySyncConflictChoice(
        merged.local,
        merged.conflicts,
        merged.conflicts[0]!.key,
        "remote",
      ),
    ).toEqual(merged.remote);
    expect(
      applySyncConflictChoice(
        merged.remote,
        merged.conflicts,
        merged.conflicts[0]!.key,
        "local",
      ),
    ).toEqual(merged.local);
  });

  it("groups conflicting purchase and installment edits for one card", () => {
    const baselineInstallments = createInstallmentSnapshots(card, purchase);
    const localPurchase = {
      ...purchase,
      totalAmountCents: moneyFromCents(5_101),
    };
    const remotePurchase = {
      ...purchase,
      totalAmountCents: moneyFromCents(5_201),
    };
    const baselineStorage = new MemoryStorage();
    saveCreditLedger(
      {
        cards: [card],
        purchases: [purchase],
        installments: baselineInstallments,
        payments: [],
      },
      baselineStorage,
    );
    const localStorage = new MemoryStorage();
    saveCreditLedger(
      {
        cards: [card],
        purchases: [localPurchase],
        installments: createInstallmentSnapshots(card, localPurchase),
        payments: [],
      },
      localStorage,
    );
    const remoteStorage = new MemoryStorage();
    saveCreditLedger(
      {
        cards: [card],
        purchases: [remotePurchase],
        installments: createInstallmentSnapshots(card, remotePurchase),
        payments: [],
      },
      remoteStorage,
    );

    const merged = mergeSyncRecords(
      readSyncRecords(baselineStorage),
      readSyncRecords(localStorage),
      readSyncRecords(remoteStorage),
    );

    expect(merged.conflicts).toHaveLength(3);
    expect(
      merged.conflicts.every(
        (conflict) =>
          conflict.group === `credit-ledger:${encodeURIComponent(card.id)}`,
      ),
    ).toBe(true);
    expect(
      applySyncConflictChoice(
        merged.local,
        merged.conflicts,
        merged.conflicts[0]!.key,
        "remote",
      ),
    ).toEqual(merged.remote);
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
