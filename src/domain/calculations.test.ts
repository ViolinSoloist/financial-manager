import { describe, expect, it } from "vitest";
import {
  calculatePeriodTotals,
  calculateSpendableBalance,
} from "./calculations";
import { addMoney, moneyFromCents } from "./money";
import type { FinancialEntry } from "./model";

const cents = moneyFromCents;

describe("calculatePeriodTotals", () => {
  it("separates settled cash flow from pending entries", () => {
    const entries: Pick<
      FinancialEntry,
      "amountCents" | "direction" | "status"
    >[] = [
      { amountCents: cents(650_000), direction: "income", status: "settled" },
      { amountCents: cents(32_500), direction: "income", status: "pending" },
      { amountCents: cents(42_500), direction: "expense", status: "settled" },
      { amountCents: cents(18_000), direction: "expense", status: "pending" },
    ];

    expect(calculatePeriodTotals(entries)).toEqual({
      incomeCents: cents(650_000),
      expenseCents: cents(42_500),
      pendingIncomeCents: cents(32_500),
      pendingExpenseCents: cents(18_000),
      netCashFlowCents: cents(607_500),
    });
  });
});

describe("calculateSpendableBalance", () => {
  it("does not claim a balance when no opening cash amount is known", () => {
    expect(
      calculateSpendableBalance({
        openingCashBalanceCents: null,
        receivedIncomeCents: cents(650_000),
        paidExpensesCents: cents(42_500),
        pendingExpensesCents: cents(18_000),
        reserveTransfersCents: cents(25_000),
        investmentTransfersCents: cents(10_000),
      }),
    ).toBeNull();
  });

  it("keeps pending bills and protected transfers out of spendable cash", () => {
    expect(
      calculateSpendableBalance({
        openingCashBalanceCents: cents(100_000),
        receivedIncomeCents: cents(50_000),
        paidExpensesCents: cents(10_000),
        pendingExpensesCents: cents(20_000),
        reserveTransfersCents: cents(15_000),
        investmentTransfersCents: cents(5_000),
      }),
    ).toBe(cents(100_000));
  });
});

describe("money helpers", () => {
  it("rejects fractional or unsafe cent values", () => {
    expect(() => moneyFromCents(1.5)).toThrow(RangeError);
    expect(() => moneyFromCents(Number.MAX_SAFE_INTEGER + 1)).toThrow(RangeError);
  });

  it("rejects arithmetic that exceeds the safe integer range", () => {
    expect(() =>
      addMoney(cents(Number.MAX_SAFE_INTEGER), cents(1)),
    ).toThrow(RangeError);
  });
});
