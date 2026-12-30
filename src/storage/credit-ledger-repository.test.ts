import { describe, expect, it } from "vitest";
import {
  createInstallmentSnapshots,
  createInvoicePayment,
} from "../domain/credit-cards";
import { moneyFromCents } from "../domain/money";
import type { CreditCard, CreditPurchase } from "../domain/model";
import {
  CreditLedgerStorageError,
  creditLedgerStorageKey,
  loadCreditLedger,
  saveCreditLedger,
} from "./credit-ledger-repository";
import type { KeyValueStorage } from "./transaction-repository";

class MemoryStorage implements KeyValueStorage {
  readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

const card: CreditCard = {
  id: "card-1",
  name: "Cartão",
  closingDay: 31,
  dueDay: 29,
  limitCents: moneyFromCents(100_000),
};

const purchase: CreditPurchase = {
  id: "purchase-1",
  cardId: card.id,
  description: "Mercado",
  totalAmountCents: moneyFromCents(10_001),
  categoryId: "food",
  purchaseDate: "2026-06-10",
  installmentCount: 3,
};

describe("credit ledger repository", () => {
  it("round-trips all credit records using a separate versioned storage key", () => {
    const storage = new MemoryStorage();
    const installments = createInstallmentSnapshots(card, purchase);
    const ledger = {
      cards: [card],
      purchases: [purchase],
      installments,
      payments: [],
    };

    saveCreditLedger(ledger, storage);

    expect(storage.getItem(creditLedgerStorageKey)).toContain(
      '"schemaVersion":1',
    );
    expect(loadCreditLedger(storage)).toEqual(ledger);
  });

  it("keeps missing data empty and preserves malformed stored data", () => {
    const storage = new MemoryStorage();
    expect(loadCreditLedger(storage)).toEqual({
      cards: [],
      purchases: [],
      installments: [],
      payments: [],
    });

    storage.setItem(creditLedgerStorageKey, '{"schemaVersion":2}');
    expect(() => loadCreditLedger(storage)).toThrow(CreditLedgerStorageError);
    expect(storage.getItem(creditLedgerStorageKey)).toBe('{"schemaVersion":2}');
  });

  it("rejects duplicate and invalid records without overwriting stored data", () => {
    const storage = new MemoryStorage();
    storage.setItem(creditLedgerStorageKey, "preserve this");
    const installments = createInstallmentSnapshots(card, purchase);

    expect(() =>
      saveCreditLedger(
        {
          cards: [card, card],
          purchases: [purchase],
          installments,
          payments: [],
        },
        storage,
      ),
    ).toThrow(CreditLedgerStorageError);
    expect(storage.getItem(creditLedgerStorageKey)).toBe("preserve this");
  });

  it("rejects orphaned or incomplete credit facts while preserving stored data", () => {
    const storage = new MemoryStorage();
    const installments = createInstallmentSnapshots(card, purchase);
    const payment = createInvoicePayment(
      card.id,
      installments[0]!.statementMonth,
      "2026-07-05",
      installments,
    );
    const validLedger = {
      cards: [card],
      purchases: [purchase],
      installments,
      payments: [payment],
    };
    const inconsistentLedger = {
      ...validLedger,
      installments: installments.slice(1),
    };
    const serialized = JSON.stringify({
      schemaVersion: 1,
      ...inconsistentLedger,
    });
    storage.setItem(creditLedgerStorageKey, serialized);

    expect(() => loadCreditLedger(storage)).toThrow(
      "Os dados dos cartões estão inconsistentes",
    );
    expect(() => saveCreditLedger(inconsistentLedger, storage)).toThrow(
      CreditLedgerStorageError,
    );
    expect(storage.getItem(creditLedgerStorageKey)).toBe(serialized);
  });
});
