import { addMoney, moneyFromCents, subtractMoney } from "./money";
import type { FinancialEntry } from "./model";

export interface PeriodTotals {
  readonly incomeCents: ReturnType<typeof moneyFromCents>;
  readonly expenseCents: ReturnType<typeof moneyFromCents>;
  readonly pendingIncomeCents: ReturnType<typeof moneyFromCents>;
  readonly pendingExpenseCents: ReturnType<typeof moneyFromCents>;
  readonly netCashFlowCents: ReturnType<typeof moneyFromCents>;
}

export function calculatePeriodTotals(
  entries: readonly Pick<
    FinancialEntry,
    "amountCents" | "direction" | "status"
  >[],
): PeriodTotals {
  let incomeCents = moneyFromCents(0);
  let expenseCents = moneyFromCents(0);
  let pendingIncomeCents = moneyFromCents(0);
  let pendingExpenseCents = moneyFromCents(0);

  for (const entry of entries) {
    if (entry.status === "pending") {
      if (entry.direction === "income") {
        pendingIncomeCents = addMoney(pendingIncomeCents, entry.amountCents);
      } else {
        pendingExpenseCents = addMoney(pendingExpenseCents, entry.amountCents);
      }
    } else if (entry.direction === "income") {
      incomeCents = addMoney(incomeCents, entry.amountCents);
    } else {
      expenseCents = addMoney(expenseCents, entry.amountCents);
    }
  }

  return {
    incomeCents,
    expenseCents,
    pendingIncomeCents,
    pendingExpenseCents,
    netCashFlowCents: subtractMoney(incomeCents, expenseCents),
  };
}

export interface SpendableBalanceInput {
  readonly openingCashBalanceCents: ReturnType<typeof moneyFromCents> | null;
  readonly receivedIncomeCents: ReturnType<typeof moneyFromCents>;
  readonly paidExpensesCents: ReturnType<typeof moneyFromCents>;
  readonly pendingExpensesCents: ReturnType<typeof moneyFromCents>;
  readonly reserveTransfersCents: ReturnType<typeof moneyFromCents>;
  readonly investmentTransfersCents: ReturnType<typeof moneyFromCents>;
}

export function calculateSpendableBalance(
  input: SpendableBalanceInput,
): ReturnType<typeof moneyFromCents> | null {
  if (input.openingCashBalanceCents === null) {
    return null;
  }

  const afterIncome = addMoney(
    input.openingCashBalanceCents,
    input.receivedIncomeCents,
  );
  const afterPaidExpenses = subtractMoney(afterIncome, input.paidExpensesCents);
  const afterPendingExpenses = subtractMoney(
    afterPaidExpenses,
    input.pendingExpensesCents,
  );
  const afterReserveTransfers = subtractMoney(
    afterPendingExpenses,
    input.reserveTransfersCents,
  );

  return subtractMoney(afterReserveTransfers, input.investmentTransfersCents);
}
