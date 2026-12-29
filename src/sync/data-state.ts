import type {
  FinancialAsset,
  FinancialEntry,
  FixedEntryTemplate,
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

export type SyncRecordKind =
  | "transaction"
  | "template"
  | "budget"
  | "asset"
  | "suppression"
  | "category-catalog";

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
  | SyncRecordBase<"category-catalog", readonly CustomTransactionCategory[]>;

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

export function readSyncRecords(
  storage: KeyValueStorage,
): Map<string, SyncRecord> {
  const transactionState = loadTransactionState(storage);
  const templates = loadFixedTemplates(storage);
  const monthlyBudgets = loadBudgets(storage);
  const assets = loadInvestments(storage);
  const customCategories = loadCustomCategories(storage);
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
    value === "category-catalog"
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

export function writeSyncRecords(
  records: ReadonlyMap<string, SyncRecord>,
  storage: SyncWritableStorage,
): void {
  const entries: FinancialEntry[] = [];
  const templates: FixedEntryTemplate[] = [];
  const budgets: MonthlyBudget[] = [];
  const assets: FinancialAsset[] = [];
  const suppressions: string[] = [];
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
    }
  }

  const previousCategories = getCustomTransactionCategories();
  setCustomTransactionCategories(customCategories);
  const staged = makeMemoryStorage();
  try {
    saveTransactions(entries, staged.storage, suppressions);
    saveFixedTemplates(templates, staged.storage);
    saveBudgets(budgets, staged.storage);
    saveInvestments(assets, staged.storage);
    saveCustomCategories(customCategories, staged.storage);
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
        if (key === categoryStorageKey) {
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
