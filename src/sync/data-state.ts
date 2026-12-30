import type {
  CreditCard,
  CreditPurchase,
  FinancialAsset,
  FinancialEntry,
  FixedEntryTemplate,
  InstallmentSnapshot,
  InvoicePayment,
  ReportingBasis,
} from "../domain/model";
import {
  getCustomTransactionCategories,
  isCustomTransactionCategoryList,
  setCustomTransactionCategories,
} from "../domain/categories";
import type { CustomTransactionCategory } from "../domain/categories";
import type { MonthlyBudget } from "../domain/budgets";
import {
  budgetStorageKey,
  isMonthlyBudget,
  loadBudgets,
  saveBudgets,
} from "../storage/budget-repository";
import {
  fixedTemplateStorageKey,
  isFixedEntryTemplate,
  loadFixedTemplates,
  saveFixedTemplates,
} from "../storage/fixed-template-repository";
import {
  investmentStorageKey,
  isFinancialAsset,
  loadInvestments,
  saveInvestments,
} from "../storage/investment-repository";
import {
  categoryStorageKey,
  loadCustomCategories,
  saveCustomCategories,
} from "../storage/category-repository";
import {
  isFinancialEntry,
  loadTransactionState,
  saveTransactions,
  transactionStorageKey,
} from "../storage/transaction-repository";
import type { KeyValueStorage } from "../storage/transaction-repository";
import {
  creditLedgerStorageKey,
  loadCreditLedger,
  saveCreditLedger,
} from "../storage/credit-ledger-repository";
import {
  isReportingBasis,
  loadStoredReportingBasis,
  reportingBasisStorageKey,
  saveReportingBasis,
} from "../storage/reporting-basis-repository";
import {
  assertCreditLedgerIntegrity,
  isCreditCard,
  isCreditPurchase,
  isInstallmentSnapshot,
  isInvoicePayment,
} from "../domain/credit-cards";

export type SyncRecordKind =
  | "transaction"
  | "template"
  | "budget"
  | "asset"
  | "suppression"
  | "category-catalog"
  | "credit-card"
  | "credit-purchase"
  | "credit-installment"
  | "invoice-payment"
  | "reporting-preference";

export type CreditLedgerConflictGroup = `credit-ledger:${string}`;

interface SyncRecordBase<Kind extends SyncRecordKind, Value> {
  readonly key: string;
  readonly kind: Kind;
  readonly id: string;
  readonly value: Value;
}

export type SyncRecord =
  | SyncRecordBase<"transaction", FinancialEntry>
  | SyncRecordBase<"template", FixedEntryTemplate>
  | SyncRecordBase<"budget", MonthlyBudget>
  | SyncRecordBase<"asset", FinancialAsset>
  | SyncRecordBase<"suppression", true>
  | SyncRecordBase<"category-catalog", readonly CustomTransactionCategory[]>
  | SyncRecordBase<"credit-card", CreditCard>
  | SyncRecordBase<"credit-purchase", CreditPurchase>
  | SyncRecordBase<"credit-installment", InstallmentSnapshot>
  | SyncRecordBase<"invoice-payment", InvoicePayment>
  | SyncRecordBase<"reporting-preference", ReportingBasis>;

export interface SyncWritableStorage extends KeyValueStorage {
  removeItem(key: string): void;
}

export interface SyncConflict {
  readonly key: string;
  readonly kind: SyncRecordKind;
  readonly id: string;
  readonly base: SyncRecord | null;
  readonly local: SyncRecord | null;
  readonly remote: SyncRecord | null;
  readonly group?: CreditLedgerConflictGroup;
}

export interface SyncMergeResult {
  readonly local: ReadonlyMap<string, SyncRecord>;
  readonly remote: ReadonlyMap<string, SyncRecord>;
  readonly baseline: ReadonlyMap<string, SyncRecord>;
  readonly conflicts: readonly SyncConflict[];
}

const storageKeys = [
  transactionStorageKey,
  fixedTemplateStorageKey,
  budgetStorageKey,
  investmentStorageKey,
  categoryStorageKey,
  creditLedgerStorageKey,
  reportingBasisStorageKey,
] as const;

export class SyncDataError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "SyncDataError";
  }
}

export function syncRecordKey(kind: SyncRecordKind, id: string): string {
  return `${kind}:${encodeURIComponent(id)}`;
}

export function creditLedgerConflictGroup(
  cardId: string,
): CreditLedgerConflictGroup {
  return `credit-ledger:${encodeURIComponent(cardId)}`;
}

export function isCreditLedgerConflictGroup(
  value: unknown,
): value is CreditLedgerConflictGroup {
  if (typeof value !== "string" || !value.startsWith("credit-ledger:")) {
    return false;
  }
  const encodedCardId = value.slice("credit-ledger:".length);
  if (!encodedCardId) {
    return false;
  }
  try {
    return encodeURIComponent(decodeURIComponent(encodedCardId)) === encodedCardId;
  } catch {
    return false;
  }
}

export function readSyncRecords(
  storage: KeyValueStorage,
): Map<string, SyncRecord> {
  const transactionState = loadTransactionState(storage);
  const templates = loadFixedTemplates(storage);
  const monthlyBudgets = loadBudgets(storage);
  const assets = loadInvestments(storage);
  const customCategories = loadCustomCategories(storage);
  const creditLedger = loadCreditLedger(storage);
  const reportingBasis = loadStoredReportingBasis(storage);
  const records = [
    ...transactionState.entries.map((entry) => ({
      key: syncRecordKey("transaction", entry.id),
      kind: "transaction" as const,
      id: entry.id,
      value: entry,
    })),
    ...transactionState.suppressedAutomaticOccurrenceIds.map((id) =>
      ({
        key: syncRecordKey("suppression", id),
        kind: "suppression" as const,
        id,
        value: true as const,
      }),
    ),
    ...templates.map((template) => ({
      key: syncRecordKey("template", template.id),
      kind: "template" as const,
      id: template.id,
      value: template,
    })),
    ...monthlyBudgets.map((budget) => ({
      key: syncRecordKey("budget", budget.id),
      kind: "budget" as const,
      id: budget.id,
      value: budget,
    })),
    ...assets.map((asset) => ({
      key: syncRecordKey("asset", asset.id),
      kind: "asset" as const,
      id: asset.id,
      value: asset,
    })),
    ...creditLedger.cards.map((card) => ({
      key: syncRecordKey("credit-card", card.id),
      kind: "credit-card" as const,
      id: card.id,
      value: card,
    })),
    ...creditLedger.purchases.map((purchase) => ({
      key: syncRecordKey("credit-purchase", purchase.id),
      kind: "credit-purchase" as const,
      id: purchase.id,
      value: purchase,
    })),
    ...creditLedger.installments.map((installment) => ({
      key: syncRecordKey("credit-installment", installment.id),
      kind: "credit-installment" as const,
      id: installment.id,
      value: installment,
    })),
    ...creditLedger.payments.map((payment) => ({
      key: syncRecordKey("invoice-payment", payment.id),
      kind: "invoice-payment" as const,
      id: payment.id,
      value: payment,
    })),
    ...(reportingBasis === null
      ? []
      : [
          {
            key: syncRecordKey("reporting-preference", "global"),
            kind: "reporting-preference" as const,
            id: "global",
            value: reportingBasis,
          },
        ]),
    ...(customCategories.length > 0
      ? [
          {
            key: syncRecordKey("category-catalog", "custom"),
            kind: "category-catalog" as const,
            id: "custom",
            value: customCategories,
          },
        ]
      : []),
  ];
  return new Map(records.map((record) => [record.key, record]));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSyncRecordKind(value: unknown): value is SyncRecordKind {
  return (
    value === "transaction" ||
    value === "template" ||
    value === "budget" ||
    value === "asset" ||
    value === "suppression" ||
    value === "category-catalog" ||
    value === "credit-card" ||
    value === "credit-purchase" ||
    value === "credit-installment" ||
    value === "invoice-payment" ||
    value === "reporting-preference"
  );
}

export function validateSyncRecord(value: unknown): value is SyncRecord {
  if (!isRecord(value)) {
    return false;
  }
  if (
    typeof value.id !== "string" ||
    value.id.length === 0 ||
    typeof value.key !== "string" ||
    !isSyncRecordKind(value.kind)
  ) {
    return false;
  }

  const kind = value.kind;
  if (value.key !== syncRecordKey(kind, value.id)) {
    return false;
  }

  switch (value.kind) {
    case "transaction":
      return isFinancialEntry(value.value) && value.value.id === value.id;
    case "template":
      return isFixedEntryTemplate(value.value) && value.value.id === value.id;
    case "budget":
      return isMonthlyBudget(value.value) && value.value.id === value.id;
    case "asset":
      return isFinancialAsset(value.value) && value.value.id === value.id;
    case "suppression":
      return value.value === true;
    case "category-catalog":
      return (
        value.id === "custom" &&
        isCustomTransactionCategoryList(value.value)
      );
    case "credit-card":
      return isCreditCard(value.value) && value.value.id === value.id;
    case "credit-purchase":
      return isCreditPurchase(value.value) && value.value.id === value.id;
    case "credit-installment":
      return isInstallmentSnapshot(value.value) && value.value.id === value.id;
    case "invoice-payment":
      return isInvoicePayment(value.value) && value.value.id === value.id;
    case "reporting-preference":
      return value.id === "global" && isReportingBasis(value.value);
    default:
      return false;
  }
}

function makeMemoryStorage(): {
  readonly storage: SyncWritableStorage;
  readonly values: Map<string, string>;
} {
  const values = new Map<string, string>();
  return {
    values,
    storage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
      removeItem: (key) => {
        values.delete(key);
      },
    },
  };
}

function isCreditLedgerRecordKind(kind: SyncRecordKind): boolean {
  return (
    kind === "credit-card" ||
    kind === "credit-purchase" ||
    kind === "credit-installment" ||
    kind === "invoice-payment"
  );
}

function creditCardIdForSyncRecord(record: SyncRecord): string | null {
  switch (record.kind) {
    case "credit-card":
      return record.value.id;
    case "credit-purchase":
    case "credit-installment":
    case "invoice-payment":
      return record.value.cardId;
    default:
      return null;
  }
}

function assertCreditLedgerFacts(
  cards: readonly CreditCard[],
  purchases: readonly CreditPurchase[],
  installments: readonly InstallmentSnapshot[],
  payments: readonly InvoicePayment[],
): void {
  try {
    const cardIds = new Set(cards.map((card) => card.id));
    if (
      purchases.some((purchase) => !cardIds.has(purchase.cardId)) ||
      payments.some((payment) => !cardIds.has(payment.cardId))
    ) {
      throw new RangeError("Um fato de cartão referencia um cartão ausente.");
    }
    assertCreditLedgerIntegrity({ purchases, installments, payments });
  } catch (cause) {
    throw new SyncDataError(
      "A sincronização encontrou fatos de cartão incompatíveis. Os dados foram preservados.",
      { cause },
    );
  }
}

function assertCreditLedgerRecords(
  records: ReadonlyMap<string, SyncRecord>,
): void {
  const cards: CreditCard[] = [];
  const purchases: CreditPurchase[] = [];
  const installments: InstallmentSnapshot[] = [];
  const payments: InvoicePayment[] = [];
  for (const record of records.values()) {
    switch (record.kind) {
      case "credit-card":
        cards.push(record.value);
        break;
      case "credit-purchase":
        purchases.push(record.value);
        break;
      case "credit-installment":
        installments.push(record.value);
        break;
      case "invoice-payment":
        payments.push(record.value);
        break;
    }
  }
  assertCreditLedgerFacts(cards, purchases, installments, payments);
}

function creditLedgerRecordsAreValid(
  records: ReadonlyMap<string, SyncRecord>,
): boolean {
  try {
    assertCreditLedgerRecords(records);
    return true;
  } catch (error) {
    if (error instanceof SyncDataError) {
      return false;
    }
    throw error;
  }
}

function creditLedgerRecordsForCardAreValid(
  records: ReadonlyMap<string, SyncRecord>,
  cardId: string,
): boolean {
  return creditLedgerRecordsAreValid(
    new Map(
      [...records].filter(
        ([, record]) => creditCardIdForSyncRecord(record) === cardId,
      ),
    ),
  );
}

export function writeSyncRecords(
  records: ReadonlyMap<string, SyncRecord>,
  storage: SyncWritableStorage,
): void {
  const entries: FinancialEntry[] = [];
  const templates: FixedEntryTemplate[] = [];
  const budgets: MonthlyBudget[] = [];
  const assets: FinancialAsset[] = [];
  const suppressions: string[] = [];
  const cards: CreditCard[] = [];
  const purchases: CreditPurchase[] = [];
  const installments: InstallmentSnapshot[] = [];
  const payments: InvoicePayment[] = [];
  let reportingBasis: ReportingBasis | null = null;
  let customCategories: readonly CustomTransactionCategory[] = [];

  for (const [key, record] of records) {
    if (key !== record.key || !validateSyncRecord(record)) {
      throw new SyncDataError(
        "A sincronização encontrou um registro financeiro incompatível. Os dados locais foram preservados.",
      );
    }
    switch (record.kind) {
      case "transaction":
        entries.push(record.value);
        break;
      case "template":
        templates.push(record.value);
        break;
      case "budget":
        budgets.push(record.value);
        break;
      case "asset":
        assets.push(record.value);
        break;
      case "suppression":
        suppressions.push(record.id);
        break;
      case "category-catalog":
        customCategories = record.value;
        break;
      case "credit-card":
        cards.push(record.value);
        break;
      case "credit-purchase":
        purchases.push(record.value);
        break;
      case "credit-installment":
        installments.push(record.value);
        break;
      case "invoice-payment":
        payments.push(record.value);
        break;
      case "reporting-preference":
        reportingBasis = record.value;
        break;
    }
  }

  assertCreditLedgerFacts(cards, purchases, installments, payments);

  const previousCategories = getCustomTransactionCategories();
  setCustomTransactionCategories(customCategories);
  const staged = makeMemoryStorage();
  try {
    saveTransactions(entries, staged.storage, suppressions);
    saveFixedTemplates(templates, staged.storage);
    saveBudgets(budgets, staged.storage);
    saveInvestments(assets, staged.storage);
    saveCustomCategories(customCategories, staged.storage);
    saveCreditLedger({ cards, purchases, installments, payments }, staged.storage);
    if (reportingBasis !== null) {
      saveReportingBasis(reportingBasis, staged.storage);
    }
  } catch (cause) {
    setCustomTransactionCategories(previousCategories);
    throw cause;
  }

  const previous = new Map(
    storageKeys.map((key) => [key, storage.getItem(key)] as const),
  );
  try {
    for (const key of storageKeys) {
      const value = staged.values.get(key);
      if (value === undefined) {
        if (
          key === categoryStorageKey ||
          key === reportingBasisStorageKey
        ) {
          storage.removeItem(key);
          continue;
        }
        throw new SyncDataError("A preparação local da sincronização falhou.");
      }
      storage.setItem(key, value);
    }
  } catch (cause) {
    const rollbackErrors: unknown[] = [];
    for (const [key, value] of previous) {
      try {
        if (value === null) {
          storage.removeItem?.(key);
        } else {
          storage.setItem(key, value);
        }
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError);
      }
    }
    setCustomTransactionCategories(previousCategories);
    throw new SyncDataError(
      rollbackErrors.length === 0
        ? "Não foi possível atualizar os dados locais. A versão anterior foi restaurada."
        : "A atualização local falhou e nem todos os dados anteriores puderam ser restaurados.",
      {
        cause:
          rollbackErrors.length === 0
            ? cause
            : new AggregateError([cause, ...rollbackErrors]),
      },
    );
  }
}

function stableValue(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableValue).join(",")}]`;
  }
  if (isRecord(value)) {
    const fields = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableValue(value[key])}`);
    return `{${fields.join(",")}}`;
  }
  return JSON.stringify(value) ?? "undefined";
}

function sameRecord(
  first: SyncRecord | null,
  second: SyncRecord | null,
): boolean {
  return (
    first === second ||
    (first !== null &&
      second !== null &&
      stableValue(first) === stableValue(second))
  );
}

function setOrDelete(
  records: Map<string, SyncRecord>,
  key: string,
  value: SyncRecord | null,
): void {
  if (value) {
    records.set(key, value);
  } else {
    records.delete(key);
  }
}

export function applySyncConflictChoice(
  records: ReadonlyMap<string, SyncRecord>,
  conflicts: readonly SyncConflict[],
  key: string,
  choice: "local" | "remote",
): Map<string, SyncRecord> {
  const conflict = conflicts.find((item) => item.key === key);
  if (!conflict) {
    throw new SyncDataError("O conflito selecionado não está mais disponível.");
  }

  const selectedConflicts =
    conflict.group
      ? conflicts.filter((item) => item.group === conflict.group)
      : [conflict];
  const result = new Map(records);
  for (const related of selectedConflicts) {
    setOrDelete(result, related.key, related[choice]);
  }
  assertCreditLedgerRecords(result);
  return result;
}

export function syncRecordsEqual(
  first: SyncRecord | null | undefined,
  second: SyncRecord | null | undefined,
): boolean {
  return sameRecord(first ?? null, second ?? null);
}

export function syncRecordMapsEqual(
  first: ReadonlyMap<string, SyncRecord>,
  second: ReadonlyMap<string, SyncRecord>,
): boolean {
  if (first.size !== second.size) {
    return false;
  }
  for (const [key, record] of first) {
    if (!syncRecordsEqual(record, second.get(key))) {
      return false;
    }
  }
  return true;
}

export function mergeSyncRecords(
  baseline: ReadonlyMap<string, SyncRecord>,
  local: ReadonlyMap<string, SyncRecord>,
  remote: ReadonlyMap<string, SyncRecord>,
  existingConflicts: readonly SyncConflict[] = [],
): SyncMergeResult {
  assertCreditLedgerRecords(baseline);
  assertCreditLedgerRecords(local);
  assertCreditLedgerRecords(remote);

  const localResult = new Map(local);
  const remoteResult = new Map(remote);
  const baselineResult = new Map(baseline);
  const conflictsByKey = new Map(
    existingConflicts.map((conflict) => [conflict.key, conflict]),
  );
  const conflicts: SyncConflict[] = [];
  const keys = new Set([
    ...baseline.keys(),
    ...local.keys(),
    ...remote.keys(),
    ...conflictsByKey.keys(),
  ]);

  for (const key of keys) {
    const baseRecord = baseline.get(key) ?? null;
    const localRecord = local.get(key) ?? null;
    const remoteRecord = remote.get(key) ?? null;
    const priorConflict = conflictsByKey.get(key);

    if (priorConflict) {
      conflicts.push({
        ...priorConflict,
        local: localRecord,
        remote: remoteRecord,
      });
      continue;
    }

    let selected: SyncRecord | null;
    if (sameRecord(localRecord, remoteRecord)) {
      selected = localRecord;
    } else if (sameRecord(localRecord, baseRecord)) {
      selected = remoteRecord;
    } else if (sameRecord(remoteRecord, baseRecord)) {
      selected = localRecord;
    } else {
      const record = localRecord ?? remoteRecord ?? baseRecord;
      if (!record) {
        continue;
      }
      conflicts.push({
        key,
        kind: record.kind,
        id: record.id,
        base: baseRecord,
        local: localRecord,
        remote: remoteRecord,
      });
      continue;
    }

    setOrDelete(localResult, key, selected);
    setOrDelete(remoteResult, key, selected);
    setOrDelete(baselineResult, key, selected);
  }

  const cardIds = new Set<string>();
  for (const records of [baseline, local, remote]) {
    for (const record of records.values()) {
      if (isCreditLedgerRecordKind(record.kind)) {
        const cardId = creditCardIdForSyncRecord(record);
        if (cardId) {
          cardIds.add(cardId);
        }
      }
    }
  }

  const cardsToGroup = new Set<string>();
  for (const cardId of cardIds) {
    if (
      !creditLedgerRecordsForCardAreValid(localResult, cardId) ||
      !creditLedgerRecordsForCardAreValid(remoteResult, cardId) ||
      !creditLedgerRecordsForCardAreValid(baselineResult, cardId)
    ) {
      cardsToGroup.add(cardId);
    }
  }
  for (const conflict of conflicts) {
    const record =
      local.get(conflict.key) ??
      remote.get(conflict.key) ??
      baseline.get(conflict.key);
    const cardId = record ? creditCardIdForSyncRecord(record) : null;
    if (cardId) {
      cardsToGroup.add(cardId);
    }
  }

  for (const cardId of cardsToGroup) {
    for (const key of keys) {
      const record = local.get(key) ?? remote.get(key) ?? baseline.get(key);
      if (!record || creditCardIdForSyncRecord(record) !== cardId) {
        continue;
      }
      const baseRecord = baseline.get(key) ?? null;
      const localRecord = local.get(key) ?? null;
      const remoteRecord = remote.get(key) ?? null;
      setOrDelete(localResult, key, localRecord);
      setOrDelete(remoteResult, key, remoteRecord);
      setOrDelete(baselineResult, key, baseRecord);

      if (sameRecord(localRecord, remoteRecord)) {
        continue;
      }
      const groupConflict: SyncConflict = {
        key,
        kind: record.kind,
        id: record.id,
        base: baseRecord,
        local: localRecord,
        remote: remoteRecord,
        group: creditLedgerConflictGroup(cardId),
      };
      const existingIndex = conflicts.findIndex((item) => item.key === key);
      if (existingIndex >= 0) {
        conflicts[existingIndex] = groupConflict;
      } else {
        conflicts.push(groupConflict);
      }
    }
  }

  if (
    !creditLedgerRecordsAreValid(localResult) ||
    !creditLedgerRecordsAreValid(remoteResult) ||
    !creditLedgerRecordsAreValid(baselineResult)
  ) {
    throw new SyncDataError(
      "Não foi possível separar as alterações conflitantes dos cartões. Os dados foram preservados.",
    );
  }

  return {
    local: localResult,
    remote: remoteResult,
    baseline: baselineResult,
    conflicts,
  };
}

export function recordCountByKind(
  records: ReadonlyMap<string, SyncRecord>,
): Readonly<Record<SyncRecordKind, number>> {
  const counts: Record<SyncRecordKind, number> = {
    transaction: 0,
    template: 0,
    budget: 0,
    asset: 0,
    suppression: 0,
    "category-catalog": 0,
    "credit-card": 0,
    "credit-purchase": 0,
    "credit-installment": 0,
    "invoice-payment": 0,
    "reporting-preference": 0,
  };
  for (const record of records.values()) {
    counts[record.kind] +=
      record.kind === "category-catalog" ? record.value.length : 1;
  }
  return counts;
}

export function readSyncRecordsSafely(
  storage: KeyValueStorage,
): Map<string, SyncRecord> {
  try {
    return readSyncRecords(storage);
  } catch (cause) {
    throw new SyncDataError(
      "Não foi possível validar os dados financeiros antes da sincronização. Nada foi enviado.",
      { cause },
    );
  }
}
