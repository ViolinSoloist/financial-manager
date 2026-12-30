import { financialDataChangedEvent, notifyFinancialDataChanged } from "../financial-data-events";
import {
  FirebaseSyncStoreError,
  watchRemoteRecords,
  writeRemoteRecords,
} from "../firebase-sync-store";
import type {
  RemoteSyncSnapshot,
} from "../firebase-sync-store";
import {
  applySyncConflictChoice,
  isCreditLedgerConflictGroup,
  mergeSyncRecords,
  readSyncRecordsSafely,
  syncRecordMapsEqual,
  syncRecordsEqual,
  validateSyncRecord,
  writeSyncRecords,
} from "./data-state";
import type {
  SyncConflict,
  SyncRecord,
  SyncWritableStorage,
} from "./data-state";
import type { Firestore } from "firebase/firestore";

const baselineStorageKey = "organiza.sync.baseline.v1";
const conflictsStorageKey = "organiza.sync.conflicts.v1";

export type SyncIndicator =
  | "connecting"
  | "online"
  | "offline"
  | "syncing"
  | "conflicts"
  | "error";

export interface SyncStatus {
  readonly indicator: SyncIndicator;
  readonly message: string;
}

export type ConflictChoice = "local" | "remote";

export interface FinancialSyncOptions {
  readonly database: Firestore;
  readonly userId: string;
  readonly storage: SyncWritableStorage;
  readonly onStatus: (status: SyncStatus) => void;
  readonly onConflicts: (conflicts: readonly SyncConflict[]) => void;
}

interface StoredRecordSet {
  readonly schemaVersion: 1;
  readonly records: readonly SyncRecord[];
}

interface StoredConflictSet {
  readonly schemaVersion: 1;
  readonly conflicts: readonly SyncConflict[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mapRecords(records: readonly SyncRecord[]): Map<string, SyncRecord> {
  const result = new Map<string, SyncRecord>();
  for (const record of records) {
    if (!validateSyncRecord(record) || result.has(record.key)) {
      throw new Error("O estado local de sincronização está inválido.");
    }
    result.set(record.key, record);
  }
  return result;
}

function readRecordSet(
  storage: SyncWritableStorage,
  key: string,
): Map<string, SyncRecord> | null {
  const serialized = storage.getItem(key);
  if (serialized === null) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch (cause) {
    throw new Error("O histórico local de sincronização está inválido.", {
      cause,
    });
  }
  if (
    !isRecord(parsed) ||
    parsed.schemaVersion !== 1 ||
    !Array.isArray(parsed.records) ||
    !parsed.records.every(validateSyncRecord)
  ) {
    throw new Error(
      "O formato do histórico local de sincronização não é compatível.",
    );
  }
  return mapRecords(parsed.records);
}

function writeRecordSet(
  storage: SyncWritableStorage,
  key: string,
  records: ReadonlyMap<string, SyncRecord>,
): void {
  const document: StoredRecordSet = {
    schemaVersion: 1,
    records: [...records.values()],
  };
  storage.setItem(key, JSON.stringify(document));
}

function isOptionalSyncRecord(value: unknown): value is SyncRecord | null {
  return value === null || validateSyncRecord(value);
}

function isSyncConflict(value: unknown): value is SyncConflict {
  if (
    !isRecord(value) ||
    typeof value.key !== "string" ||
    typeof value.id !== "string" ||
    typeof value.kind !== "string" ||
    (value.group !== undefined &&
      !isCreditLedgerConflictGroup(value.group)) ||
    !isOptionalSyncRecord(value.base) ||
    !isOptionalSyncRecord(value.local) ||
    !isOptionalSyncRecord(value.remote)
  ) {
    return false;
  }
  const records = [value.base, value.local, value.remote];
  if (
    isCreditLedgerConflictGroup(value.group) &&
    (![
      "credit-card",
      "credit-purchase",
      "credit-installment",
      "invoice-payment",
    ].includes(value.kind) ||
      !records.some((record) => record !== null) ||
      records.some(
        (record) =>
          record !== null &&
          ![
            "credit-card",
            "credit-purchase",
            "credit-installment",
            "invoice-payment",
          ].includes(record.kind),
      ))
  ) {
    return false;
  }
  if (isCreditLedgerConflictGroup(value.group)) {
    const encodedCardId = value.group.slice("credit-ledger:".length);
    if (
      records.some((record) => {
        if (record === null) {
          return false;
        }
        let cardId: string;
        switch (record.kind) {
          case "credit-card":
            cardId = record.value.id;
            break;
          case "credit-purchase":
          case "credit-installment":
          case "invoice-payment":
            cardId = record.value.cardId;
            break;
          default:
            return true;
        }
        return encodeURIComponent(cardId) !== encodedCardId;
      })
    ) {
      return false;
    }
  }
  return records.every(
    (record) =>
      record === null ||
      (record.key === value.key &&
        record.id === value.id &&
        record.kind === value.kind),
  );
}

function readConflicts(storage: SyncWritableStorage): SyncConflict[] {
  const serialized = storage.getItem(conflictsStorageKey);
  if (serialized === null) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch (cause) {
    throw new Error("A lista local de conflitos está inválida.", { cause });
  }
  if (
    !isRecord(parsed) ||
    parsed.schemaVersion !== 1 ||
    !Array.isArray(parsed.conflicts) ||
    !parsed.conflicts.every(isSyncConflict)
  ) {
    throw new Error("O formato local dos conflitos não é compatível.");
  }
  return parsed.conflicts;
}

function writeConflicts(
  storage: SyncWritableStorage,
  conflicts: readonly SyncConflict[],
): void {
  if (conflicts.length === 0) {
    storage.removeItem(conflictsStorageKey);
    return;
  }
  const document: StoredConflictSet = {
    schemaVersion: 1,
    conflicts,
  };
  storage.setItem(conflictsStorageKey, JSON.stringify(document));
}

function updateMap(
  target: Map<string, SyncRecord>,
  key: string,
  value: SyncRecord | null | undefined,
): void {
  if (value) {
    target.set(key, value);
  } else {
    target.delete(key);
  }
}

export class FirebaseFinancialSync {
  private baseline = new Map<string, SyncRecord>();
  private conflicts: SyncConflict[] = [];
  private currentRemote = new Map<string, SyncRecord>();
  private hasBaseline = false;
  private hasServerSnapshot = false;
  private ignoreNextLocalChange = false;
  private unsubscribe: (() => void) | null = null;
  private processing: Promise<void> = Promise.resolve();

  constructor(private readonly options: FinancialSyncOptions) {}

  start(): void {
    this.baseline =
      readRecordSet(this.options.storage, baselineStorageKey) ?? new Map();
    this.hasBaseline =
      this.options.storage.getItem(baselineStorageKey) !== null;
    this.conflicts = readConflicts(this.options.storage);
    readSyncRecordsSafely(this.options.storage);
    this.options.onConflicts(this.conflicts);
    this.options.onStatus({
      indicator: "connecting",
      message: this.hasBaseline
        ? "Atualizando seus dados a partir da última sincronização…"
        : "Conectando seus dados à nuvem…",
    });

    window.addEventListener(
      financialDataChangedEvent,
      this.handleLocalDataChanged,
    );
    window.addEventListener("online", this.handleOnline);
    window.addEventListener("offline", this.handleOffline);
    this.unsubscribe = watchRemoteRecords(
      this.options.database,
      this.options.userId,
      (snapshot) => this.enqueue(() => this.processSnapshot(snapshot)),
      (cause) => this.reportError(cause),
    );
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    window.removeEventListener(
      financialDataChangedEvent,
      this.handleLocalDataChanged,
    );
    window.removeEventListener("online", this.handleOnline);
    window.removeEventListener("offline", this.handleOffline);
  }

  resolveConflict(key: string, choice: ConflictChoice): Promise<void> {
    const operation = this.processing.then(() =>
      this.resolveConflictInQueue(key, choice),
    );
    this.processing = operation.catch((cause: unknown) => {
      this.reportError(cause);
    });
    return operation;
  }

  private async resolveConflictInQueue(
    key: string,
    choice: ConflictChoice,
  ): Promise<void> {
    const conflict = this.conflicts.find((item) => item.key === key);
    if (!conflict) {
      return;
    }
    const currentLocal = readSyncRecordsSafely(this.options.storage);
    const relatedConflicts =
      conflict.group
        ? this.conflicts.filter((item) => item.group === conflict.group)
        : [conflict];
    const nextLocal = applySyncConflictChoice(
      currentLocal,
      this.conflicts,
      key,
      choice,
    );
    const nextRemote = applySyncConflictChoice(
      this.currentRemote,
      this.conflicts,
      key,
      choice,
    );

    if (!syncRecordMapsEqual(nextRemote, this.currentRemote)) {
      await writeRemoteRecords(
        this.options.database,
        this.options.userId,
        nextRemote,
        this.currentRemote,
      );
    }

    writeSyncRecords(nextLocal, this.options.storage);
    this.currentRemote = nextRemote;
    for (const related of relatedConflicts) {
      updateMap(
        this.baseline,
        related.key,
        choice === "local" ? related.local : related.remote,
      );
    }
    const resolvedKeys = new Set(relatedConflicts.map((item) => item.key));
    this.conflicts = this.conflicts.filter(
      (item) => !resolvedKeys.has(item.key),
    );
    writeRecordSet(this.options.storage, baselineStorageKey, this.baseline);
    this.hasBaseline = true;
    writeConflicts(this.options.storage, this.conflicts);
    this.options.onConflicts(this.conflicts);
    this.ignoreNextLocalChange = true;
    notifyFinancialDataChanged();
    this.setStableStatus();
  }

  private readonly handleLocalDataChanged = (): void => {
    if (this.ignoreNextLocalChange) {
      this.ignoreNextLocalChange = false;
      return;
    }
    if (this.hasServerSnapshot) {
      this.enqueue(() =>
        this.processSnapshot({
          records: this.currentRemote,
          fromCache: false,
          hasPendingWrites: false,
        }),
      );
    }
  };

  private readonly handleOnline = (): void => {
    if (this.hasServerSnapshot) {
      this.enqueue(() =>
        this.processSnapshot({
          records: this.currentRemote,
          fromCache: false,
          hasPendingWrites: false,
        }),
      );
    } else {
      this.options.onStatus({
        indicator: "connecting",
        message: "Conectando seus dados à nuvem…",
      });
    }
  };

  private readonly handleOffline = (): void => {
    this.options.onStatus({
      indicator: "offline",
      message:
        "Sem conexão. Seus registros continuam neste dispositivo e serão comparados ao reconectar.",
    });
  };

  private enqueue(task: () => Promise<void>): void {
    this.processing = this.processing
      .then(task)
      .catch((cause: unknown) => {
        this.reportError(cause);
      });
  }

  private async processSnapshot(snapshot: RemoteSyncSnapshot): Promise<void> {
    if (snapshot.fromCache || snapshot.hasPendingWrites) {
      if (snapshot.fromCache || !navigator.onLine) {
        this.options.onStatus({
          indicator: "offline",
          message:
            "Sem confirmação do servidor. Os dados deste dispositivo foram preservados.",
        });
      }
      return;
    }

    this.hasServerSnapshot = true;
    this.currentRemote = new Map(snapshot.records);
    const local = readSyncRecordsSafely(this.options.storage);
    const merged = mergeSyncRecords(
      this.baseline,
      local,
      this.currentRemote,
      this.conflicts,
    );
    const localChanged = !syncRecordMapsEqual(local, merged.local);
    if (localChanged) {
      writeSyncRecords(merged.local, this.options.storage);
    }
    this.conflicts = [...merged.conflicts];
    writeConflicts(this.options.storage, this.conflicts);
    this.options.onConflicts(this.conflicts);

    const nextBaseline = new Map(this.baseline);
    const keys = new Set([
      ...nextBaseline.keys(),
      ...merged.baseline.keys(),
      ...merged.remote.keys(),
      ...this.currentRemote.keys(),
    ]);
    for (const key of keys) {
      if (
        syncRecordsEqual(merged.remote.get(key), this.currentRemote.get(key))
      ) {
        updateMap(nextBaseline, key, merged.baseline.get(key));
      }
    }
    this.baseline = nextBaseline;
    this.hasBaseline = true;
    writeRecordSet(this.options.storage, baselineStorageKey, this.baseline);

    if (localChanged) {
      this.ignoreNextLocalChange = true;
      notifyFinancialDataChanged();
    }

    if (syncRecordMapsEqual(merged.remote, this.currentRemote)) {
      this.baseline = new Map(merged.baseline);
      writeRecordSet(this.options.storage, baselineStorageKey, this.baseline);
      this.setStableStatus();
      return;
    }

    this.options.onStatus({
      indicator: "syncing",
      message: "Enviando alterações protegidas para sua conta…",
    });
    const expectedRemote = new Map(this.currentRemote);
    const desiredRemote = new Map(merged.remote);
    try {
      await writeRemoteRecords(
        this.options.database,
        this.options.userId,
        desiredRemote,
        expectedRemote,
      );
    } catch (cause) {
      if (
        cause instanceof FirebaseSyncStoreError &&
        cause.message.includes("mudou em outro dispositivo")
      ) {
        this.options.onStatus({
          indicator: "conflicts",
          message:
            "Uma alteração concorrente foi detectada. A nuvem será atualizada para revisar sem sobrescrever.",
        });
        return;
      }
      throw cause;
    }
    this.currentRemote = desiredRemote;
    this.baseline = new Map(merged.baseline);
    writeRecordSet(this.options.storage, baselineStorageKey, this.baseline);
    this.setStableStatus();
  }

  private setStableStatus(): void {
    if (this.conflicts.length > 0) {
      const reviewCount = new Set(
        this.conflicts.map((conflict) => conflict.group ?? conflict.key),
      ).size;
      this.options.onStatus({
        indicator: "conflicts",
        message: `${reviewCount} conflito(s) precisam de revisão antes de escolher qual versão manter.`,
      });
      return;
    }
    this.options.onStatus({
      indicator: "online",
      message: "Seus dados estão sincronizados com segurança.",
    });
  }

  private reportError(cause: unknown): void {
    const message =
      cause instanceof Error
        ? cause.message
        : "Não foi possível sincronizar. Seus dados locais foram preservados.";
    console.error("Firebase synchronization error", cause);
    this.options.onStatus({ indicator: "error", message });
  }
}
