import type { ReportingBasis } from "../domain/model";
import type { KeyValueStorage } from "./transaction-repository";

export const reportingBasisStorageKey = "organiza.reporting-basis.v1";
export const defaultReportingBasis: ReportingBasis = "cash";

interface StoredReportingBasis {
  readonly schemaVersion: 1;
  readonly basis: ReportingBasis;
}

export class ReportingBasisStorageError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ReportingBasisStorageError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isReportingBasis(value: unknown): value is ReportingBasis {
  return value === "accrual" || value === "cash";
}

export function loadStoredReportingBasis(
  storage: KeyValueStorage,
): ReportingBasis | null {
  let serialized: string | null;
  try {
    serialized = storage.getItem(reportingBasisStorageKey);
  } catch (cause) {
    throw new ReportingBasisStorageError(
      "Não foi possível acessar a preferência de relatórios salva.",
      { cause },
    );
  }
  if (serialized === null) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch (cause) {
    throw new ReportingBasisStorageError(
      "A preferência de relatórios está inválida e foi preservada.",
      { cause },
    );
  }
  if (
    !isRecord(parsed) ||
    parsed.schemaVersion !== 1 ||
    !isReportingBasis(parsed.basis)
  ) {
    throw new ReportingBasisStorageError(
      "O formato da preferência de relatórios não é compatível. O dado foi preservado.",
    );
  }
  return parsed.basis;
}

export function loadReportingBasis(storage: KeyValueStorage): ReportingBasis {
  return loadStoredReportingBasis(storage) ?? defaultReportingBasis;
}

export function saveReportingBasis(
  basis: ReportingBasis,
  storage: KeyValueStorage,
): void {
  if (!isReportingBasis(basis)) {
    throw new ReportingBasisStorageError(
      "Não foi possível salvar: a base contábil selecionada é inválida.",
    );
  }
  const document: StoredReportingBasis = { schemaVersion: 1, basis };
  try {
    storage.setItem(reportingBasisStorageKey, JSON.stringify(document));
  } catch (cause) {
    throw new ReportingBasisStorageError(
      "Não foi possível salvar a preferência de relatórios neste dispositivo.",
      { cause },
    );
  }
}
