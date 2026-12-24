import { moneyFromCents } from "../domain/money";
import type { FinancialAsset, LocalDate } from "../domain/model";
import type { KeyValueStorage } from "./transaction-repository";

export const investmentStorageKey = "organiza.assets.v1";

interface StoredAssets {
  readonly schemaVersion: 1;
  readonly assets: readonly FinancialAsset[];
}

export class InvestmentStorageError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "InvestmentStorageError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLocalDate(value: unknown): value is LocalDate {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
}

export function isFinancialAsset(value: unknown): value is FinancialAsset {
  if (!isRecord(value)) {
    return false;
  }
  const baseIsValid =
    typeof value.id === "string" &&
    value.id.length > 0 &&
    typeof value.name === "string" &&
    value.name.trim().length > 0 &&
    typeof value.institution === "string" &&
    value.institution.trim().length > 0 &&
    typeof value.principalCents === "number" &&
    Number.isSafeInteger(value.principalCents) &&
    value.principalCents > 0 &&
    typeof value.currentValueCents === "number" &&
    Number.isSafeInteger(value.currentValueCents) &&
    value.currentValueCents >= 0 &&
    (value.annualRateBasisPoints === null ||
      (Number.isSafeInteger(value.annualRateBasisPoints) &&
        Number(value.annualRateBasisPoints) >= 0 &&
        Number(value.annualRateBasisPoints) <= 100_000)) &&
    isLocalDate(value.updatedOn);
  if (!baseIsValid) {
    return false;
  }
  if (value.kind === "reserve") {
    return typeof value.restricted === "boolean";
  }
  return value.kind === "investment" && value.restricted === undefined;
}

export function loadInvestments(storage: KeyValueStorage): FinancialAsset[] {
  let serialized: string | null;
  try {
    serialized = storage.getItem(investmentStorageKey);
  } catch (cause) {
    throw new InvestmentStorageError(
      "Não foi possível acessar os saldos de reserva e investimentos salvos.",
      { cause },
    );
  }
  if (serialized === null) {
    return [];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch (cause) {
    throw new InvestmentStorageError(
      "Os dados de reserva e investimentos estão inválidos e foram preservados.",
      { cause },
    );
  }
  if (
    !isRecord(parsed) ||
    parsed.schemaVersion !== 1 ||
    !Array.isArray(parsed.assets) ||
    !parsed.assets.every(isFinancialAsset)
  ) {
    throw new InvestmentStorageError(
      "O formato de reserva e investimentos não é compatível. Os dados foram preservados.",
    );
  }

  return parsed.assets.map((asset) => ({
    ...asset,
    principalCents: moneyFromCents(asset.principalCents),
    currentValueCents: moneyFromCents(asset.currentValueCents),
  }));
}

export function saveInvestments(
  assets: readonly FinancialAsset[],
  storage: KeyValueStorage,
): void {
  if (!assets.every(isFinancialAsset)) {
    throw new InvestmentStorageError(
      "Não foi possível salvar: confira os dados de cada reserva ou investimento.",
    );
  }
  const document: StoredAssets = {
    schemaVersion: 1,
    assets,
  };
  try {
    storage.setItem(investmentStorageKey, JSON.stringify(document));
  } catch (cause) {
    throw new InvestmentStorageError(
      "Não foi possível salvar os valores neste navegador.",
      { cause },
    );
  }
}
