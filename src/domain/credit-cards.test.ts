import { describe, expect, it } from "vitest";
import { calculatePeriodTotals } from "./calculations";
import { expensesByCategory } from "./analytics";
import {
  allocateInstallmentAmounts,
  archiveCreditCard,
  assertPurchaseCanChange,
  cashBalanceInvoiceDeductionsCents,
  createInstallmentSnapshots,
  createInvoicePayment,
  creditCardRemovalAction,
  creditCardStatementMonth,
  installmentSnapshotId,
  invoiceDueDate,
  invoicePaymentId,
  isCreditCategoryInUse,
  isCreditCard,
  isPurchaseLockedByPaidInvoice,
  monthlyReportingEntriesAsFinancialEntries,
  reactivateCreditCard,
  removeInvoicePayment,
  selectCreditCardTransactionProjections,
  selectReportingEntries,
  summarizeCreditInvoice,
  summarizeOpenInstallments,
} from "./credit-cards";
import { moneyFromCents } from "./money";
import type {
  CreditCard,
  CreditPurchase,
  FinancialEntry,
  InstallmentSnapshot,
} from "./model";

const card: CreditCard = {
  id: "card-1",
  name: "Cartão principal",
  closingDay: 20,
  dueDay: 10,
};

function purchase(
  id: string,
  cardId = card.id,
  options: Partial<Omit<CreditPurchase, "id" | "cardId">> = {},
): CreditPurchase {
  return {
    id,
    cardId,
    description: `Compra ${id}`,
    totalAmountCents: moneyFromCents(1_000),
    categoryId: "food",
    purchaseDate: "2026-06-10",
    installmentCount: 1,
    ...options,
  };
}

function ledgerFor(
  purchases: readonly CreditPurchase[],
  installments: readonly InstallmentSnapshot[],
  payments: ReturnType<typeof createInvoicePayment>[] = [],
) {
  return { purchases, installments, payments };
}

describe("credit card statement dates", () => {
  it("assigns purchases on closing day to the current statement and later purchases to the next", () => {
    expect(creditCardStatementMonth("2026-12-20", 20)).toBe("2026-12");
    expect(creditCardStatementMonth("2026-12-21", 20)).toBe("2027-01");
  });

  it("clamps closing and due days to the last day of shorter months", () => {
    expect(creditCardStatementMonth("2026-02-28", 31)).toBe("2026-02");
    expect(creditCardStatementMonth("2026-04-30", 31)).toBe("2026-04");
    expect(invoiceDueDate("2026-01", 31)).toBe("2026-02-28");
    expect(invoiceDueDate("2024-01", 31)).toBe("2024-02-29");
    expect(invoiceDueDate("2026-03", 31)).toBe("2026-04-30");
  });

  it("accepts closing and due days only from 1 through 31", () => {
    expect(isCreditCard({ ...card, closingDay: 1, dueDay: 31 })).toBe(true);
    expect(isCreditCard({ ...card, closingDay: 0 })).toBe(false);
    expect(isCreditCard({ ...card, dueDay: 32 })).toBe(false);
    expect(() => creditCardStatementMonth("2026-06-10", 32)).toThrow(
      "entre 1 e 31",
    );
  });
});

describe("installment snapshots", () => {
  it("allocates any cent remainder to the first installment", () => {
    const amounts = allocateInstallmentAmounts(1_001, 4);
    expect(amounts).toEqual([
      moneyFromCents(251),
      moneyFromCents(250),
      moneyFromCents(250),
      moneyFromCents(250),
    ]);
    expect(amounts.reduce((total, amount) => total + amount, 0)).toBe(1_001);
  });

  it("uses deterministic installment and payment IDs", () => {
    expect(installmentSnapshotId("purchase-a", 3)).toBe("purchase-a::3");
    expect(installmentSnapshotId("purchase-a", 3)).toBe(
      installmentSnapshotId("purchase-a", 3),
    );
    expect(invoicePaymentId("card-a", "2026-06")).toBe("card-a::2026-06");
  });

  it("freezes statement months in generated snapshots when the card closing day changes", () => {
    const originalCard = { ...card, closingDay: 15 };
    const originalPurchase = purchase("frozen", card.id, {
      purchaseDate: "2026-06-18",
      installmentCount: 2,
      totalAmountCents: moneyFromCents(2_001),
    });
    const originalSnapshots = createInstallmentSnapshots(
      originalCard,
      originalPurchase,
    );
    const changedCard = { ...card, closingDay: 25 };
    const laterSnapshots = createInstallmentSnapshots(
      changedCard,
      purchase("new-purchase", card.id, {
        purchaseDate: "2026-06-18",
        installmentCount: 2,
        totalAmountCents: moneyFromCents(2_001),
      }),
    );

    expect(originalSnapshots.map((item) => item.statementMonth)).toEqual([
      "2026-07",
      "2026-08",
    ]);
    expect(laterSnapshots.map((item) => item.statementMonth)).toEqual([
      "2026-06",
      "2026-07",
    ]);
    expect(originalSnapshots.map((item) => item.statementMonth)).toEqual([
      "2026-07",
      "2026-08",
    ]);
  });
});

describe("invoice payment lifecycle", () => {
  it("records a full payment idempotently and derives pending again when it is removed", () => {
    const firstPurchase = purchase("first", card.id, {
      totalAmountCents: moneyFromCents(600),
      installmentCount: 2,
      purchaseDate: "2026-06-10",
    });
    const secondPurchase = purchase("second", card.id, {
      totalAmountCents: moneyFromCents(400),
      categoryId: "transport",
      purchaseDate: "2026-06-10",
    });
    const installments = [
      ...createInstallmentSnapshots(card, firstPurchase),
      ...createInstallmentSnapshots(card, secondPurchase),
    ];
    const payment = createInvoicePayment(
      card.id,
      "2026-06",
      "2026-06-25",
      installments,
    );
    const repeatedPayment = createInvoicePayment(
      card.id,
      "2026-06",
      "2026-06-26",
      installments,
      [payment],
    );

    expect(payment).toMatchObject({
      id: "card-1::2026-06",
      amountCents: 700,
      paidDate: "2026-06-25",
    });
    expect(repeatedPayment).toBe(payment);
    expect(
      summarizeCreditInvoice(card, "2026-06", installments, [payment]),
    ).toMatchObject({ status: "paid", totalAmountCents: 700 });
    expect(
      summarizeCreditInvoice(
        card,
        "2026-06",
        installments,
        removeInvoicePayment([payment], card.id, "2026-06"),
      ),
    ).toMatchObject({ status: "pending", payment: null });
  });

  it("rejects payment totals that do not exactly match their installments", () => {
    const item = createInstallmentSnapshots(card, purchase("exact"))[0]!;
    const mismatched = {
      id: invoicePaymentId(card.id, item.statementMonth),
      cardId: card.id,
      statementMonth: item.statementMonth,
      paidDate: "2026-06-25",
      amountCents: moneyFromCents(999),
    };
    expect(() =>
      selectReportingEntries(
        [],
        ledgerFor([purchase("exact")], [item], [mismatched]),
        "cash",
        "monthly",
      ),
    ).toThrow("total exato");
  });

  it("supports zero-cent remainder installments without creating cash deductions", () => {
    const smallPurchase = purchase("one-cent", card.id, {
      totalAmountCents: moneyFromCents(1),
      installmentCount: 2,
      purchaseDate: "2026-06-10",
    });
    const installments = createInstallmentSnapshots(card, smallPurchase);
    const zeroValuePayment = createInvoicePayment(
      card.id,
      installments[1]!.statementMonth,
      "2026-07-25",
      installments,
    );
    const ledger = ledgerFor(
      [smallPurchase],
      installments,
      [zeroValuePayment],
    );

    expect(installments.map((item) => item.amountCents)).toEqual([
      moneyFromCents(1),
      moneyFromCents(0),
    ]);
    expect(zeroValuePayment.amountCents).toBe(0);
    expect(cashBalanceInvoiceDeductionsCents(ledger)).toBe(0);
    expect(
      selectReportingEntries([], ledger, "cash", "daily"),
    ).toEqual([]);
  });

  it("prevents editing or deleting a purchase once any of its installments is paid", () => {
    const item = createInstallmentSnapshots(card, purchase("locked"))[0]!;
    const payment = createInvoicePayment(
      card.id,
      item.statementMonth,
      "2026-06-25",
      [item],
    );

    expect(isPurchaseLockedByPaidInvoice("locked", [item], [payment])).toBe(
      true,
    );
    expect(() =>
      assertPurchaseCanChange("locked", [item], [payment]),
    ).toThrow("fatura paga");
    expect(isPurchaseLockedByPaidInvoice("locked", [item], [])).toBe(false);
  });

  it("summarizes unpaid installments for archived-card notices", () => {
    const snapshots = createInstallmentSnapshots(
      card,
      purchase("three-months", card.id, {
        totalAmountCents: moneyFromCents(3_000),
        installmentCount: 3,
        purchaseDate: "2026-06-10",
      }),
    );
    const firstPayment = createInvoicePayment(
      card.id,
      snapshots[0]!.statementMonth,
      "2026-06-25",
      snapshots,
    );

    expect(
      summarizeOpenInstallments(card.id, snapshots, [firstPayment]),
    ).toEqual({ count: 2, finalStatementMonth: "2026-08" });
  });
});

describe("credit card removal lifecycle", () => {
  it("allows hard deletion only with no linked purchase or invoice payment", () => {
    const historicalPurchase = purchase("history");
    const snapshot = createInstallmentSnapshots(card, historicalPurchase)[0]!;
    const payment = createInvoicePayment(
      card.id,
      snapshot.statementMonth,
      "2026-06-25",
      [snapshot],
    );

    expect(creditCardRemovalAction(card.id, [], [])).toBe("hard-delete");
    expect(creditCardRemovalAction(card.id, [historicalPurchase], [])).toBe(
      "archive",
    );
    expect(creditCardRemovalAction(card.id, [], [payment])).toBe("archive");
    expect(creditCardRemovalAction(card.id, [], [], [snapshot])).toBe("archive");

    const archived = archiveCreditCard(card, "2026-06-25T12:00:00.000Z");
    expect(archived.archivedAt).toBe("2026-06-25T12:00:00.000Z");
    expect(card.archivedAt).toBeUndefined();
    expect(reactivateCreditCard(archived)).toEqual(card);
  });
});

describe("reporting-basis projections", () => {
  const ordinaryExpense: FinancialEntry = {
    id: "cash-expense",
    description: "Compra em dinheiro",
    amountCents: moneyFromCents(100),
    direction: "expense",
    classification: "dynamic",
    categoryId: "food",
    date: "2026-06-12",
    status: "settled",
  };

  function reportingLedger() {
    const paidFood = purchase("paid-food", card.id, {
      totalAmountCents: moneyFromCents(501),
      categoryId: "food",
      purchaseDate: "2026-06-10",
    });
    const paidTransport = purchase("paid-transport", card.id, {
      totalAmountCents: moneyFromCents(500),
      categoryId: "transport",
      purchaseDate: "2026-06-10",
    });
    const unpaid = purchase("unpaid", card.id, {
      totalAmountCents: moneyFromCents(600),
      categoryId: "housing",
      purchaseDate: "2026-07-10",
    });
    const purchases = [paidFood, paidTransport, unpaid];
    const installments = purchases.flatMap((item) =>
      createInstallmentSnapshots(card, item),
    );
    const payment = createInvoicePayment(
      card.id,
      "2026-06",
      "2026-07-05",
      installments,
    );
    return ledgerFor(purchases, installments, [payment]);
  }

  it("does not double count paid invoices or include unpaid installments in cash totals", () => {
    const ledger = reportingLedger();
    const accrualEntries = selectReportingEntries(
      [ordinaryExpense],
      ledger,
      "accrual",
      "monthly",
    );
    const cashEntries = selectReportingEntries(
      [ordinaryExpense],
      ledger,
      "cash",
      "monthly",
    );

    expect(calculatePeriodTotals(accrualEntries).expenseCents).toBe(1_701);
    expect(calculatePeriodTotals(cashEntries).expenseCents).toBe(1_101);
    expect(cashBalanceInvoiceDeductionsCents(ledger)).toBe(1_001);
  });

  it("uses statement months for monthly accrual and paid dates for cash daily charts only", () => {
    const ledger = reportingLedger();
    const accrualDaily = selectReportingEntries(
      [],
      ledger,
      "accrual",
      "daily",
    );
    const cashDaily = selectReportingEntries([], ledger, "cash", "daily");
    const accrualMonthly = selectReportingEntries(
      [],
      ledger,
      "accrual",
      "monthly",
    );

    expect(accrualDaily).toEqual([]);
    expect(
      accrualMonthly.map((entry) => entry.month).sort(),
    ).toEqual(["2026-06", "2026-06", "2026-07"]);
    expect(
      monthlyReportingEntriesAsFinancialEntries(accrualMonthly).map(
        (entry) => entry.date,
      ),
    ).toEqual(["2026-06-01", "2026-06-01", "2026-07-01"]);
    expect(cashDaily).toHaveLength(2);
    expect(cashDaily.every((entry) => entry.date === "2026-07-05")).toBe(true);
    expect(calculatePeriodTotals(cashDaily).expenseCents).toBe(1_001);
  });

  it("exposes card installment context without inventing dates for accrual rows", () => {
    const ledger = reportingLedger();
    const cashProjections = selectCreditCardTransactionProjections(
      ledger,
      "cash",
      "daily",
    );
    const accrualProjections = selectCreditCardTransactionProjections(
      ledger,
      "accrual",
      "monthly",
    );
    const foodPayment = cashProjections.find(
      ({ entry }) => entry.description === "Compra paid-food",
    );
    const foodAccrual = accrualProjections.find(
      ({ entry }) =>
        entry.description === "Compra paid-food" &&
        entry.month === "2026-06",
    );

    expect(foodPayment).toMatchObject({
      cardId: card.id,
      statementMonth: "2026-06",
      installmentSequence: 1,
      installmentCount: 1,
      paidDate: "2026-07-05",
      entry: { date: "2026-07-05" },
    });
    expect(foodAccrual).toMatchObject({
      cardId: card.id,
      statementMonth: "2026-06",
      installmentSequence: 1,
      installmentCount: 1,
      entry: { month: "2026-06" },
    });
    expect(foodAccrual).not.toHaveProperty("paidDate");
  });

  it("expands cash payments into installment categories and falls back for deleted categories", () => {
    const deletedCategoryPurchase = purchase("deleted-category", card.id, {
      totalAmountCents: moneyFromCents(200),
      categoryId: "custom-removed-category",
      purchaseDate: "2026-06-10",
    });
    const regular = purchase("regular-category", card.id, {
      totalAmountCents: moneyFromCents(300),
      categoryId: "food",
      purchaseDate: "2026-06-10",
    });
    const purchases = [deletedCategoryPurchase, regular];
    const installments = purchases.flatMap((item) =>
      createInstallmentSnapshots(card, item),
    );
    expect(
      isCreditCategoryInUse("custom-removed-category", {
        purchases,
        installments,
      }),
    ).toBe(true);
    expect(
      isCreditCategoryInUse("unused-category", { purchases, installments }),
    ).toBe(false);
    const payment = createInvoicePayment(
      card.id,
      "2026-06",
      "2026-07-05",
      installments,
    );
    const entries = selectReportingEntries(
      [],
      ledgerFor(purchases, installments, [payment]),
      "cash",
      "daily",
    );
    const categories = expensesByCategory(entries, {
      startOn: "2026-07-01",
      endOn: "2026-07-31",
      label: "Julho",
    });

    expect(categories).toMatchObject([
      { categoryId: "food", label: "Alimentação", amountCents: 300 },
      {
        categoryId: "custom-removed-category",
        label: "Outras saídas",
        amountCents: 200,
      },
    ]);
  });

  it("does not mutate any stored facts when the reporting basis changes", () => {
    const ledger = reportingLedger();
    const before = structuredClone(ledger);

    selectReportingEntries([], ledger, "accrual", "monthly");
    selectReportingEntries([], ledger, "cash", "monthly");
    selectCreditCardTransactionProjections(ledger, "accrual", "monthly");
    selectCreditCardTransactionProjections(ledger, "cash", "daily");

    expect(ledger).toEqual(before);
  });
});
