import { describe, expect, it } from "vitest";
import { moneyFromCents } from "./money";
import type { FinancialAsset } from "./model";
import {
  accumulatedEarningsCents,
  formatAnnualRateBasisPoints,
  parseAnnualRateBasisPoints,
  returnBasisPoints,
  summarizeInvestments,
} from "./investments";
import {
  InvestmentStorageError,
  investmentStorageKey,
  loadInvestments,
  saveInvestments,
} from "../storage/investment-repository";
import type { KeyValueStorage } from "../storage/transaction-repository";

class MemoryStorage implements KeyValueStorage {
  private readonly values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

const assets: FinancialAsset[] = [
  {
    id: "reserve",
    kind: "reserve",
    name: "Reserva de emergência",
    institution: "Banco Azul",
    principalCents: moneyFromCents(100_000),
    currentValueCents: moneyFromCents(102_500),
    annualRateBasisPoints: 820,
    updatedOn: "2026-12-23",
    restricted: true,
  },
  {
    id: "cdb",
    kind: "investment",
    name: "CDB",
    institution: "Corretora Clara",
    principalCents: moneyFromCents(50_000),
    currentValueCents: moneyFromCents(54_000),
    annualRateBasisPoints: 1_050,
    updatedOn: "2026-12-22",
  },
  {
    id: "fund",
    kind: "investment",
    name: "Fundo de exemplo",
    institution: "Corretora Clara",
    principalCents: moneyFromCents(30_000),
    currentValueCents: moneyFromCents(29_000),
    annualRateBasisPoints: null,
    updatedOn: "2026-12-20",
  },
];

describe("investment calculations", () => {
  it("parses explicit annual rates in Brazilian decimal notation", () => {
    expect(parseAnnualRateBasisPoints("10,50")).toBe(1_050);
    expect(parseAnnualRateBasisPoints("8.2")).toBe(820);
    expect(parseAnnualRateBasisPoints("")).toBeNull();
    expect(parseAnnualRateBasisPoints("1000,01")).toBeNull();
    expect(parseAnnualRateBasisPoints("-2")).toBeNull();
    expect(parseAnnualRateBasisPoints("1.234")).toBeNull();
  });

  it("formats rates and calculates accumulated return from entered values", () => {
    expect(formatAnnualRateBasisPoints(1_050)).toBe("10,50% a.a.");
    expect(accumulatedEarningsCents(assets[1])).toBe(
      moneyFromCents(4_000),
    );
    expect(returnBasisPoints(50_000, 4_000)).toBe(800);
    expect(returnBasisPoints(30_000, -1_000)).toBe(-333);
  });

  it("keeps reserve balances, restrictions and investment returns distinct", () => {
    expect(summarizeInvestments(assets)).toEqual({
      reserveValueCents: moneyFromCents(102_500),
      restrictedReserveCents: moneyFromCents(102_500),
      investmentPrincipalCents: moneyFromCents(80_000),
      investmentValueCents: moneyFromCents(83_000),
      investmentEarningsCents: moneyFromCents(3_000),
      totalCurrentValueCents: moneyFromCents(185_500),
    });
  });

  it("rejects a zero principal when calculating a return percentage", () => {
    expect(() => returnBasisPoints(0, 100)).toThrow(RangeError);
  });
});

describe("investment repository", () => {
  it("stores and validates reserve and investment records", () => {
    const storage = new MemoryStorage();
    saveInvestments(assets, storage);
    expect(loadInvestments(storage)).toEqual(assets);
    expect(storage.getItem(investmentStorageKey)).toContain(
      '"schemaVersion":1',
    );
  });

  it("preserves malformed saved values", () => {
    const storage = new MemoryStorage();
    storage.setItem(investmentStorageKey, "{invalid");
    expect(() => loadInvestments(storage)).toThrow(InvestmentStorageError);
    expect(storage.getItem(investmentStorageKey)).toBe("{invalid");
  });
});
