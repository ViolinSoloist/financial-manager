import { mergeSyncRecords, readSyncRecordsSafely, writeSyncRecords } from "./data-state";
import type { SyncRecord, SyncWritableStorage } from "./data-state";
import { categoryStorageKey } from "../storage/category-repository";

export const legacyMigrationDecisionKey = "organiza.firebase-migration.v1";
export const legacyMigrationOwnerKey = "organiza.firebase-migration-owner.v1";

const legacyDataKeys = [
  "organiza.transactions.v1",
  "organiza.fixed-templates.v1",
  "organiza.budgets.v1",
  "organiza.assets.v1",
  categoryStorageKey,
] as const;

export interface LegacyMigrationSummary {
  readonly imported: number;
  readonly transactions: number;
  readonly commitments: number;
  readonly budgets: number;
  readonly assets: number;
}

export class LegacyMigrationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "LegacyMigrationError";
  }
}

export function hasLegacyFinancialData(storage: SyncWritableStorage): boolean {
  return legacyDataKeys.some((key) => storage.getItem(key) !== null);
}

export function readLegacyFinancialRecords(
  storage: SyncWritableStorage,
): Map<string, SyncRecord> {
  if (!hasLegacyFinancialData(storage)) {
    return new Map();
  }
  return readSyncRecordsSafely(storage);
}

export function migrateLegacyFinancialRecords(
  source: SyncWritableStorage,
  destination: SyncWritableStorage,
): LegacyMigrationSummary {
  let legacy: Map<string, SyncRecord>;
  let current: Map<string, SyncRecord>;
  try {
    legacy = readLegacyFinancialRecords(source);
    current = readSyncRecordsSafely(destination);
  } catch (cause) {
    throw new LegacyMigrationError(
      "Os dados locais não passaram pela validação. Nenhum registro foi transferido.",
      { cause },
    );
  }

  const merged = mergeSyncRecords(new Map(), current, legacy);
  if (merged.conflicts.length > 0) {
    throw new LegacyMigrationError(
      "Há registros com o mesmo identificador e conteúdos diferentes. Resolva-os antes de importar; nenhuma versão foi substituída.",
    );
  }

  const added = [...merged.local.values()].filter(
    (record) => !current.has(record.key),
  );
  writeSyncRecords(merged.local, destination);

  return {
    imported: added.length,
    transactions: added.filter((record) => record.kind === "transaction").length,
    commitments: added.filter((record) => record.kind === "template").length,
    budgets: added.filter((record) => record.kind === "budget").length,
    assets: added.filter((record) => record.kind === "asset").length,
  };
}
