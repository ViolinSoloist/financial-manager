import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  getFirestore,
  collection,
  doc,
  onSnapshot,
  runTransaction,
} from "firebase/firestore";
import type { DocumentSnapshot, Firestore } from "firebase/firestore";
import type { FirebaseApp } from "firebase/app";
import {
  syncRecordKey,
  syncRecordsEqual,
  validateSyncRecord,
} from "./sync/data-state";
import type { SyncRecord } from "./sync/data-state";

export interface RemoteSyncSnapshot {
  readonly records: ReadonlyMap<string, SyncRecord>;
  readonly fromCache: boolean;
  readonly hasPendingWrites: boolean;
}

export class FirebaseSyncStoreError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "FirebaseSyncStoreError";
  }
}

function firebaseErrorCode(cause: unknown): string | null {
  if (
    typeof cause === "object" &&
    cause !== null &&
    "code" in cause &&
    typeof cause.code === "string"
  ) {
    return cause.code;
  }
  return null;
}

export function createFirestoreClient(app: FirebaseApp): Firestore {
  try {
    return initializeFirestore(app, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    });
  } catch (cause) {
    const code = firebaseErrorCode(cause);
    if (code === "failed-precondition" || code === "unimplemented") {
      return getFirestore(app);
    }
    throw new FirebaseSyncStoreError(
      "Não foi possível iniciar o armazenamento seguro do Firebase.",
      { cause },
    );
  }
}

function recordsCollection(database: Firestore, userId: string) {
  return collection(database, "users", userId, "financialRecords");
}

function documentId(key: string): string {
  const id = `record_${encodeURIComponent(key)}`;
  if (new TextEncoder().encode(id).length > 1400) {
    throw new FirebaseSyncStoreError(
      "Um registro tem identificador longo demais para a sincronização.",
    );
  }
  return id;
}

function recordFromDocument(
  snapshot: DocumentSnapshot,
  expectedKey: string,
): SyncRecord | null {
  if (!snapshot.exists()) {
    return null;
  }
  const document = snapshot.data();
  if (
    document.schemaVersion !== 1 ||
    !validateSyncRecord(document.record) ||
    document.record.key !== expectedKey ||
    snapshot.id !== documentId(expectedKey)
  ) {
    throw new FirebaseSyncStoreError(
      "Há um registro incompatível na nuvem. Os dados locais foram preservados.",
    );
  }
  return document.record;
}

export function watchRemoteRecords(
  database: Firestore,
  userId: string,
  next: (snapshot: RemoteSyncSnapshot) => void,
  error: (cause: Error) => void,
): () => void {
  return onSnapshot(
    recordsCollection(database, userId),
    { includeMetadataChanges: true },
    (snapshot) => {
      const records = new Map<string, SyncRecord>();
      for (const item of snapshot.docs) {
        const document = item.data();
        if (
          document.schemaVersion !== 1 ||
          !validateSyncRecord(document.record) ||
          item.id !== documentId(document.record.key) ||
          document.record.key !==
            syncRecordKey(document.record.kind, document.record.id)
        ) {
          error(
            new FirebaseSyncStoreError(
              "Há um registro incompatível na nuvem. Os dados locais foram preservados.",
            ),
          );
          return;
        }
        records.set(document.record.key, document.record);
      }
      next({
        records,
        fromCache: snapshot.metadata.fromCache,
        hasPendingWrites: snapshot.metadata.hasPendingWrites,
      });
    },
    (cause) => {
      error(
        new FirebaseSyncStoreError(
          firebaseErrorCode(cause) === "permission-denied"
            ? "O Firebase recusou o acesso. Confira as regras de segurança por usuário."
            : "Não foi possível receber os dados do Firebase.",
          { cause },
        ),
      );
    },
  );
}

export async function writeRemoteRecords(
  database: Firestore,
  userId: string,
  desired: ReadonlyMap<string, SyncRecord>,
  current: ReadonlyMap<string, SyncRecord>,
): Promise<void> {
  const changes: Array<{
    readonly key: string;
    readonly record: SyncRecord | null;
  }> = [];
  const keys = new Set([...desired.keys(), ...current.keys()]);

  for (const key of keys) {
    const record = desired.get(key) ?? null;
    if (!syncRecordsEqual(record, current.get(key))) {
      changes.push({ key, record });
    }
  }

  for (let offset = 0; offset < changes.length; offset += 200) {
    const chunk = changes.slice(offset, offset + 200);
    try {
      await runTransaction(database, async (transaction) => {
        const references = chunk.map((change) =>
          doc(
            recordsCollection(database, userId),
            documentId(change.key),
          ),
        );
        const snapshots = await Promise.all(
          references.map((reference) => transaction.get(reference)),
        );
        for (let index = 0; index < chunk.length; index += 1) {
          const change = chunk[index];
          const snapshot = snapshots[index];
          if (!change || !snapshot) {
            throw new FirebaseSyncStoreError(
              "A sincronização recebeu um conjunto incompleto de alterações.",
            );
          }
          const actual = recordFromDocument(snapshot, change.key);
          if (!syncRecordsEqual(actual, current.get(change.key))) {
            throw new FirebaseSyncStoreError(
              "Um registro mudou em outro dispositivo durante a sincronização. A edição foi preservada para revisão.",
            );
          }
        }
        for (let index = 0; index < chunk.length; index += 1) {
          const change = chunk[index];
          const reference = references[index];
          if (!change || !reference) {
            throw new FirebaseSyncStoreError(
              "A sincronização recebeu um conjunto incompleto de alterações.",
            );
          }
          if (change.record === null) {
            transaction.delete(reference);
            continue;
          }

          const plainRecord: unknown = JSON.parse(
            JSON.stringify(change.record),
          );
          if (!validateSyncRecord(plainRecord)) {
            throw new FirebaseSyncStoreError(
              "Um registro local não pôde ser preparado para a sincronização.",
            );
          }
          transaction.set(reference, {
            schemaVersion: 1,
            record: plainRecord,
          });
        }
      });
    } catch (cause) {
      const code = firebaseErrorCode(cause);
      throw new FirebaseSyncStoreError(
        cause instanceof FirebaseSyncStoreError
          ? cause.message
          : code === "permission-denied"
            ? "A gravação foi recusada pelas regras do Firestore. Nenhum dado local foi removido."
            : code === "unavailable"
              ? "Sem conexão com o Firebase. As alterações locais serão mantidas e tentarão sincronizar novamente."
              : "Não foi possível gravar os dados na nuvem. Os dados locais foram mantidos.",
        { cause },
      );
    }
  }
}
