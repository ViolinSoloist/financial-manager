import { moneyFromCents } from "./money";
import type { FinancialAsset } from "./model";
import type { MoneyCents } from "./money";

export interface InvestmentSummary {
  readonly reserveValueCents: MoneyCents;
  readonly restrictedReserveCents: MoneyCents;
  readonly investmentPrincipalCents: MoneyCents;
  readonly investmentValueCents: MoneyCents;
  readonly investmentEarningsCents: MoneyCents;
  readonly totalCurrentValueCents: MoneyCents;
}

export function parseAnnualRateBasisPoints(value: string): number | null {
  const normalized = value.trim().replace(",", ".");
  if (normalized === "") {
    return null;
  }
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) {
    return null;
  }
  const [whole = "0", fraction = ""] = normalized.split(".");
  const basisPoints =
    Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(basisPoints) && basisPoints <= 100_000
    ? basisPoints
    : null;
}

export function formatAnnualRateBasisPoints(rate: number): string {
  return `${new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(rate / 100)}% a.a.`;
}

export function accumulatedEarningsCents(asset: FinancialAsset): MoneyCents {
  return moneyFromCents(asset.currentValueCents - asset.principalCents);
}

export function returnBasisPoints(
  principalCents: number,
  earningsCents: number,
): number {
  if (principalCents <= 0 || !Number.isSafeInteger(principalCents)) {
    throw new RangeError("O principal deve ser maior que zero.");
  }
  if (!Number.isSafeInteger(earningsCents)) {
    throw new RangeError("O rendimento deve ser um valor inteiro seguro.");
  }
  return Math.round((earningsCents * 10_000) / principalCents);
}

export function summarizeInvestments(
  assets: readonly FinancialAsset[],
): InvestmentSummary {
  let reserveValue = 0;
  let restrictedReserve = 0;
  let investmentPrincipal = 0;
  let investmentValue = 0;
  let investmentEarnings = 0;
  let totalCurrentValue = 0;

  for (const asset of assets) {
    totalCurrentValue += asset.currentValueCents;
    if (asset.kind === "reserve") {
      reserveValue += asset.currentValueCents;
      if (asset.restricted) {
        restrictedReserve += asset.currentValueCents;
      }
    } else {
      investmentPrincipal += asset.principalCents;
      investmentValue += asset.currentValueCents;
      investmentEarnings += asset.currentValueCents - asset.principalCents;
    }
  }

  return {
    reserveValueCents: moneyFromCents(reserveValue),
    restrictedReserveCents: moneyFromCents(restrictedReserve),
    investmentPrincipalCents: moneyFromCents(investmentPrincipal),
    investmentValueCents: moneyFromCents(investmentValue),
    investmentEarningsCents: moneyFromCents(investmentEarnings),
    totalCurrentValueCents: moneyFromCents(totalCurrentValue),
  };
}
