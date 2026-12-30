import {
  assertCreditLedgerIntegrity,
  isCreditCard,
  isCreditPurchase,
  isInstallmentSnapshot,
  isInvoicePayment,
} from "../domain/credit-cards";
import { moneyFromCents } from "../domain/money";
import type {
  CreditCard,
  CreditPurchase,
  InstallmentSnapshot,
  InvoicePayment,
} from "../domain/model";
import type { KeyValueStorage } from "./transaction-repository";

export const creditLedgerStorageKey = "organiza.credit-ledger.v1";

export interface CreditLedgerData {
  readonly cards: readonly CreditCard[];
  readonly purchases: readonly CreditPurchase[];
  readonly installments: readonly InstallmentSnapshot[];
  readonly payments: readonly InvoicePayment[];
}

interface StoredCreditLedger extends CreditLedgerData {
  readonly schemaVersion: 1;
}

export class CreditLedgerStorageError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CreditLedgerStorageError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasUniqueIds(
  records: readonly { readonly id: string }[],
): boolean {
  const ids = records.map((record) => record.id);
  return new Set(ids).size === ids.length;
}

function isCreditLedgerData(value: unknown): value is CreditLedgerData {
  if (
    !isRecord(value) ||
    !Array.isArray(value.cards) ||
    !value.cards.every(isCreditCard) ||
    !Array.isArray(value.purchases) ||
    !value.purchases.every(isCreditPurchase) ||
    !Array.isArray(value.installments) ||
    !value.installments.every(isInstallmentSnapshot) ||
    !Array.isArray(value.payments) ||
    !value.payments.every(isInvoicePayment)
  ) {
    return false;
  }

  return (
    hasUniqueIds(value.cards) &&
    hasUniqueIds(value.purchases) &&
    hasUniqueIds(value.installments) &&
    hasUniqueIds(value.payments)
  );
}

function restoreMoney(data: CreditLedgerData): CreditLedgerData {
  return {
    cards: data.cards.map((card) => ({
      ...card,
      ...(card.limitCents === undefined
        ? {}
        : { limitCents: moneyFromCents(card.limitCents) }),
    })),
    purchases: data.purchases.map((purchase) => ({
      ...purchase,
      totalAmountCents: moneyFromCents(purchase.totalAmountCents),
    })),
    installments: data.installments.map((installment) => ({
      ...installment,
      amountCents: moneyFromCents(installment.amountCents),
    })),
    payments: data.payments.map((payment) => ({
      ...payment,
      amountCents: moneyFromCents(payment.amountCents),
    })),
  };
}

function assertCreditLedgerDataIntegrity(data: CreditLedgerData): void {
  try {
    const cardIds = new Set(data.cards.map((card) => card.id));
    if (
      data.purchases.some((purchase) => !cardIds.has(purchase.cardId)) ||
      data.payments.some((payment) => !cardIds.has(payment.cardId))
    ) {
      throw new RangeError("Uma compra ou pagamento referencia um cartão ausente.");
    }
    assertCreditLedgerIntegrity(data);
  } catch (cause) {
    throw new CreditLedgerStorageError(
      "Os dados dos cartões estão inconsistentes e foram preservados.",
      { cause },
    );
  }
}

export function loadCreditLedger(storage: KeyValueStorage): CreditLedgerData {
  let serialized: string | null;
  try {
    serialized = storage.getItem(creditLedgerStorageKey);
  } catch (cause) {
    throw new CreditLedgerStorageError(
      "Não foi possível acessar os dados dos cartões de crédito salvos.",
      { cause },
    );
  }

  if (serialized === null) {
    return { cards: [], purchases: [], installments: [], payments: [] };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch (cause) {
    throw new CreditLedgerStorageError(
      "Os dados dos cartões de crédito estão inválidos e foram preservados.",
      { cause },
    );
  }

  if (
    !isRecord(parsed) ||
    parsed.schemaVersion !== 1 ||
    !isCreditLedgerData(parsed)
  ) {
    throw new CreditLedgerStorageError(
      "O formato dos dados dos cartões de crédito não é compatível. Os dados foram preservados.",
    );
  }

  const ledger = restoreMoney(parsed);
  assertCreditLedgerDataIntegrity(ledger);
  return ledger;
}

export function saveCreditLedger(
  ledger: CreditLedgerData,
  storage: KeyValueStorage,
): void {
  if (!isCreditLedgerData(ledger)) {
    throw new CreditLedgerStorageError(
      "Não foi possível salvar: há um cartão, compra, parcela ou pagamento inválido.",
    );
  }
  assertCreditLedgerDataIntegrity(ledger);

  const document: StoredCreditLedger = {
    schemaVersion: 1,
    cards: ledger.cards,
    purchases: ledger.purchases,
    installments: ledger.installments,
    payments: ledger.payments,
  };
  try {
    storage.setItem(creditLedgerStorageKey, JSON.stringify(document));
  } catch (cause) {
    throw new CreditLedgerStorageError(
      "Não foi possível salvar os dados dos cartões neste navegador.",
      { cause },
    );
  }
}
