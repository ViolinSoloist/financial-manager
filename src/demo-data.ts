import { budgetStorageKey, loadBudgets, saveBudgets } from "./storage/budget-repository";
import type { MonthlyBudget } from "./domain/budgets";
import type { FinancialAsset, FinancialEntry, FixedEntryTemplate, LocalDate } from "./domain/model";
import { moneyFromCents } from "./domain/money";
import type { KeyValueStorage } from "./storage/transaction-repository";
import {
  loadFixedTemplates,
  saveFixedTemplates,
  fixedTemplateStorageKey,
} from "./storage/fixed-template-repository";
import {
  investmentStorageKey,
  loadInvestments,
  saveInvestments,
} from "./storage/investment-repository";
import {
  loadTransactionState,
  saveTransactions,
  transactionStorageKey,
} from "./storage/transaction-repository";

export const demoDataPrefix = "organiza-demo-v1:";

const dataKeys = [
  transactionStorageKey,
  fixedTemplateStorageKey,
  budgetStorageKey,
  investmentStorageKey,
] as const;

interface DemoStorage extends KeyValueStorage {
  removeItem(key: string): void;
}

interface DemoExamples {
  readonly entries: readonly FinancialEntry[];
  readonly templates: readonly FixedEntryTemplate[];
  readonly budgets: readonly MonthlyBudget[];
  readonly assets: readonly FinancialAsset[];
}

export interface DemoDataChange {
  readonly transactions: number;
  readonly commitments: number;
  readonly budgets: number;
  readonly assets: number;
  readonly skippedBudgets: number;
}

export class DemoDataStorageError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "DemoDataStorageError";
  }
}

function addDays(date: LocalDate, days: number): LocalDate {
  const result = new Date(`${date}T00:00:00.000Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

function monthOffsetDate(
  date: LocalDate,
  monthsAgo: number,
  day: number,
): LocalDate {
  const current = new Date(`${date}T00:00:00.000Z`);
  const priorMonth = new Date(
    Date.UTC(current.getUTCFullYear(), current.getUTCMonth() - monthsAgo, 1),
  );
  const finalDay = new Date(
    Date.UTC(
      priorMonth.getUTCFullYear(),
      priorMonth.getUTCMonth() + 1,
      0,
    ),
  ).getUTCDate();
  priorMonth.setUTCDate(Math.min(day, finalDay));
  return priorMonth.toISOString().slice(0, 10);
}

function priorMonthDate(date: LocalDate, day: number): LocalDate {
  return monthOffsetDate(date, 1, day);
}

function demoEntryDate(
  date: LocalDate,
  monthsAgo: number,
  day: number,
): LocalDate {
  const currentDay = Number(date.slice(8, 10));
  return monthOffsetDate(
    date,
    monthsAgo,
    monthsAgo === 0 ? Math.min(day, currentDay) : day,
  );
}

function exampleData(
  today: LocalDate,
  existingSalaryCycleDay?: number,
): DemoExamples {
  const currentDay = Number(today.slice(8, 10));
  const salaryCycleDay = existingSalaryCycleDay ?? currentDay;
  const templateIds = {
    subscription: `${demoDataPrefix}template:music`,
    bill: `${demoDataPrefix}template:energy`,
    automaticIncome: `${demoDataPrefix}template:salary`,
    manualIncome: `${demoDataPrefix}template:lesson`,
    oneTimeExpense: `${demoDataPrefix}template:repair`,
    oneTimeIncome: `${demoDataPrefix}template:reimbursement`,
  };
  const chartHistory = [
    {
      monthsAgo: 5,
      extraIncome: { description: "Projeto de revisão", amountCents: 55_000 },
      expenses: [
        {
          id: "rent",
          day: 6,
          description: "Aluguel pago",
          amountCents: 145_000,
          categoryId: "housing",
          classification: "fixed",
        },
        {
          id: "market",
          day: 12,
          description: "Compras de mercado",
          amountCents: 68_000,
          categoryId: "food",
          classification: "dynamic",
        },
        {
          id: "transport",
          day: 22,
          description: "Combustível e transporte",
          amountCents: 24_000,
          categoryId: "transport",
          classification: "dynamic",
        },
      ],
    },
    {
      monthsAgo: 4,
      extraIncome: { description: "Consultoria pontual", amountCents: 28_000 },
      expenses: [
        {
          id: "rent",
          day: 6,
          description: "Aluguel pago",
          amountCents: 145_000,
          categoryId: "housing",
          classification: "fixed",
        },
        {
          id: "health",
          day: 14,
          description: "Consulta e exames",
          amountCents: 33_000,
          categoryId: "health",
          classification: "dynamic",
        },
        {
          id: "market",
          day: 22,
          description: "Compras de mercado",
          amountCents: 74_000,
          categoryId: "food",
          classification: "dynamic",
        },
      ],
    },
    {
      monthsAgo: 3,
      extraIncome: { description: "Trabalho de fim de semana", amountCents: 82_000 },
      expenses: [
        {
          id: "rent",
          day: 6,
          description: "Aluguel pago",
          amountCents: 150_000,
          categoryId: "housing",
          classification: "fixed",
        },
        {
          id: "market",
          day: 14,
          description: "Compras de mercado",
          amountCents: 82_000,
          categoryId: "food",
          classification: "dynamic",
        },
        {
          id: "leisure",
          day: 24,
          description: "Passeio de fim de semana",
          amountCents: 65_000,
          categoryId: "leisure",
          classification: "dynamic",
        },
      ],
    },
    {
      monthsAgo: 2,
      extraIncome: { description: "Serviço de manutenção", amountCents: 35_000 },
      expenses: [
        {
          id: "rent",
          day: 6,
          description: "Aluguel pago",
          amountCents: 150_000,
          categoryId: "housing",
          classification: "fixed",
        },
        {
          id: "market",
          day: 12,
          description: "Compras de mercado",
          amountCents: 70_000,
          categoryId: "food",
          classification: "dynamic",
        },
        {
          id: "transport",
          day: 18,
          description: "Combustível e transporte",
          amountCents: 35_000,
          categoryId: "transport",
          classification: "dynamic",
        },
        {
          id: "repair",
          day: 25,
          description: "Manutenção do carro",
          amountCents: 265_000,
          categoryId: "other-expense",
          classification: "dynamic",
        },
      ],
    },
    {
      monthsAgo: 1,
      extraIncome: { description: "Projeto especial", amountCents: 125_000 },
      expenses: [
        {
          id: "rent",
          day: 6,
          description: "Aluguel pago",
          amountCents: 150_000,
          categoryId: "housing",
          classification: "fixed",
        },
        {
          id: "market",
          day: 12,
          description: "Compras de mercado",
          amountCents: 88_000,
          categoryId: "food",
          classification: "dynamic",
        },
        {
          id: "education",
          day: 18,
          description: "Curso de aperfeiçoamento",
          amountCents: 42_000,
          categoryId: "education",
          classification: "dynamic",
        },
        {
          id: "leisure",
          day: 25,
          description: "Viagem de fim de semana",
          amountCents: 115_000,
          categoryId: "leisure",
          classification: "dynamic",
        },
      ],
    },
    {
      monthsAgo: 0,
      extraIncome: null,
      expenses: [
        {
          id: "rent",
          day: 6,
          description: "Aluguel pago",
          amountCents: 150_000,
          categoryId: "housing",
          classification: "fixed",
        },
        {
          id: "market",
          day: 12,
          description: "Compras de mercado",
          amountCents: 70_000,
          categoryId: "food",
          classification: "dynamic",
        },
        {
          id: "leisure",
          day: 20,
          description: "Cinema e jantar",
          amountCents: 42_000,
          categoryId: "leisure",
          classification: "dynamic",
        },
      ],
    },
  ] as const;
  const templates: FixedEntryTemplate[] = [
    {
      id: templateIds.subscription,
      kind: "subscription",
      direction: "expense",
      name: "Assinatura de música (exemplo)",
      amountCents: moneyFromCents(3_990),
      categoryId: "subscriptions",
      schedule: { frequency: "monthly" },
      cycleDay: currentDay,
      createdOn: today,
    },
    {
      id: templateIds.bill,
      kind: "bill",
      direction: "expense",
      name: "Conta de energia (exemplo)",
      amountCents: moneyFromCents(18_500),
      categoryId: "housing",
      schedule: { frequency: "monthly" },
      expiresOn: addDays(today, 365),
      createdOn: today,
    },
    {
      id: templateIds.automaticIncome,
      kind: "fixed-income",
      direction: "income",
      name: "Salário (exemplo)",
      amountCents: moneyFromCents(420_000),
      categoryId: "other-income",
      schedule: { frequency: "monthly" },
      cycleDay: salaryCycleDay,
      autoGenerate: true,
      createdOn: today,
    },
    {
      id: templateIds.manualIncome,
      kind: "fixed-income",
      direction: "income",
      name: "Aulas particulares (exemplo)",
      amountCents: moneyFromCents(65_000),
      categoryId: "other-income",
      schedule: { frequency: "monthly" },
      cycleDay: currentDay,
      autoGenerate: false,
      createdOn: today,
    },
    {
      id: templateIds.oneTimeExpense,
      kind: "one-time-expense",
      direction: "expense",
      name: "Conserto do computador (exemplo)",
      amountCents: moneyFromCents(26_000),
      categoryId: "other-expense",
      dueOn: addDays(today, 6),
      createdOn: today,
    },
    {
      id: templateIds.oneTimeIncome,
      kind: "one-time-income",
      direction: "income",
      name: "Reembolso previsto (exemplo)",
      amountCents: moneyFromCents(35_000),
      categoryId: "other-income",
      dueOn: addDays(today, 10),
      createdOn: today,
    },
  ];
  const entries: FinancialEntry[] = [
    {
      id: `${demoDataPrefix}transaction:market`,
      description: "Mercado da semana (exemplo)",
      amountCents: moneyFromCents(28_090),
      direction: "expense",
      classification: "dynamic",
      categoryId: "food",
      date: addDays(today, -2),
      status: "settled",
    },
    {
      id: `${demoDataPrefix}transaction:pharmacy`,
      description: "Farmácia (exemplo)",
      amountCents: moneyFromCents(9_250),
      direction: "expense",
      classification: "dynamic",
      categoryId: "health",
      date: addDays(today, -4),
      status: "settled",
    },
    {
      id: `${demoDataPrefix}transaction:transport`,
      description: "Transporte por aplicativo (exemplo)",
      amountCents: moneyFromCents(6_800),
      direction: "expense",
      classification: "dynamic",
      categoryId: "transport",
      date: addDays(today, -1),
      status: "settled",
    },
    {
      id: `${demoDataPrefix}transaction:prior-market`,
      description: "Mercado do mês anterior (exemplo)",
      amountCents: moneyFromCents(31_000),
      direction: "expense",
      classification: "dynamic",
      categoryId: "food",
      date: priorMonthDate(today, 12),
      status: "settled",
    },
    {
      id: `${demoDataPrefix}transaction:freelance`,
      description: "Trabalho extra (exemplo)",
      amountCents: moneyFromCents(45_000),
      direction: "income",
      classification: "dynamic",
      categoryId: "freelance",
      date: addDays(today, -3),
      status: "settled",
    },
    {
      id: `${demoDataPrefix}transaction:bill`,
      description: "Conta de energia (exemplo)",
      amountCents: moneyFromCents(18_500),
      direction: "expense",
      classification: "fixed",
      categoryId: "housing",
      date: today,
      status: "pending",
      fixedTemplateId: templateIds.bill,
    },
    {
      id: `${demoDataPrefix}transaction:manual-income`,
      description: "Aulas particulares (exemplo)",
      amountCents: moneyFromCents(65_000),
      direction: "income",
      classification: "fixed",
      categoryId: "other-income",
      date: today,
      status: "pending",
      fixedTemplateId: templateIds.manualIncome,
    },
    {
      id: `${demoDataPrefix}transaction:one-time-expense`,
      description: "Conserto do computador (exemplo)",
      amountCents: moneyFromCents(26_000),
      direction: "expense",
      classification: "fixed",
      categoryId: "other-expense",
      date: addDays(today, 6),
      status: "pending",
      fixedTemplateId: templateIds.oneTimeExpense,
    },
    {
      id: `${demoDataPrefix}transaction:one-time-income`,
      description: "Reembolso previsto (exemplo)",
      amountCents: moneyFromCents(35_000),
      direction: "income",
      classification: "fixed",
      categoryId: "other-income",
      date: addDays(today, 10),
      status: "pending",
      fixedTemplateId: templateIds.oneTimeIncome,
    },
  ];
  const chartEntries = chartHistory.flatMap((month) => {
    const salaryDate = monthOffsetDate(
      today,
      month.monthsAgo,
      salaryCycleDay,
    );
    const monthKey = salaryDate.slice(0, 7);
    const salary: FinancialEntry = {
      id: `fixed:${templateIds.automaticIncome}:${salaryDate}`,
      description: "Salário (exemplo)",
      amountCents: moneyFromCents(420_000),
      direction: "income",
      classification: "fixed",
      categoryId: "other-income",
      date: salaryDate,
      status: "settled",
      fixedTemplateId: templateIds.automaticIncome,
      autoGenerated: true,
    };
    const extraIncome: FinancialEntry[] = month.extraIncome
      ? [
          {
            id: `${demoDataPrefix}transaction:history:${monthKey}:freelance`,
            description: `${month.extraIncome.description} (exemplo)`,
            amountCents: moneyFromCents(month.extraIncome.amountCents),
            direction: "income",
            classification: "dynamic",
            categoryId: "freelance",
            date: demoEntryDate(today, month.monthsAgo, 16),
            status: "settled",
          },
        ]
      : [];
    const expenses: FinancialEntry[] = month.expenses.map((expense) => ({
      id: `${demoDataPrefix}transaction:history:${monthKey}:${expense.id}`,
      description: `${expense.description} (exemplo)`,
      amountCents: moneyFromCents(expense.amountCents),
      direction: "expense",
      classification: expense.classification,
      categoryId: expense.categoryId,
      date: demoEntryDate(today, month.monthsAgo, expense.day),
      status: "settled",
    }));
    const salaryIsDue =
      month.monthsAgo > 0 || salaryCycleDay <= currentDay;
    return [...(salaryIsDue ? [salary] : []), ...extraIncome, ...expenses];
  });
  entries.push(...chartEntries);
  const month = today.slice(0, 7);
  const budgets: MonthlyBudget[] = [
    {
      id: `${demoDataPrefix}budget:food:${month}`,
      month,
      categoryId: "food",
      limitCents: moneyFromCents(90_000),
    },
    {
      id: `${demoDataPrefix}budget:housing:${month}`,
      month,
      categoryId: "housing",
      limitCents: moneyFromCents(150_000),
    },
    {
      id: `${demoDataPrefix}budget:transport:${month}`,
      month,
      categoryId: "transport",
      limitCents: moneyFromCents(25_000),
    },
  ];
  const assets: FinancialAsset[] = [
    {
      id: `${demoDataPrefix}asset:reserve`,
      kind: "reserve",
      name: "Reserva de emergência (exemplo)",
      institution: "Banco Horizonte",
      principalCents: moneyFromCents(1_500_000),
      currentValueCents: moneyFromCents(1_561_000),
      annualRateBasisPoints: 820,
      updatedOn: today,
      restricted: true,
    },
    {
      id: `${demoDataPrefix}asset:cdb`,
      kind: "investment",
      name: "CDB pós-fixado (exemplo)",
      institution: "Banco Horizonte",
      principalCents: moneyFromCents(800_000),
      currentValueCents: moneyFromCents(846_800),
      annualRateBasisPoints: 1_065,
      updatedOn: today,
    },
    {
      id: `${demoDataPrefix}asset:treasury`,
      kind: "investment",
      name: "Tesouro IPCA (exemplo)",
      institution: "Corretora Aurora",
      principalCents: moneyFromCents(1_200_000),
      currentValueCents: moneyFromCents(1_255_200),
      annualRateBasisPoints: 1_090,
      updatedOn: today,
    },
    {
      id: `${demoDataPrefix}asset:fund`,
      kind: "investment",
      name: "Fundo de ações (exemplo)",
      institution: "Corretora Aurora",
      principalCents: moneyFromCents(400_000),
      currentValueCents: moneyFromCents(392_000),
      annualRateBasisPoints: null,
      updatedOn: today,
    },
  ];

  return { entries, templates, budgets, assets };
}

function writeAtomically(
  storage: DemoStorage,
  stagedWrites: ReadonlyMap<string, string>,
): void {
  const before = new Map(
    dataKeys.map((key) => [key, storage.getItem(key)] as const),
  );
  try {
    for (const [key, value] of stagedWrites) {
      storage.setItem(key, value);
    }
  } catch (cause) {
    const rollbackErrors: unknown[] = [];
    for (const [key, value] of before) {
      try {
        if (value === null) {
          storage.removeItem(key);
        } else {
          storage.setItem(key, value);
        }
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError);
      }
    }
    if (rollbackErrors.length > 0) {
      throw new DemoDataStorageError(
        "A gravação dos exemplos falhou e o navegador também não conseguiu restaurar todos os dados anteriores.",
        { cause: new AggregateError([cause, ...rollbackErrors]) },
      );
    }
    throw new DemoDataStorageError(
      "Os exemplos não foram gravados; os dados anteriores foram restaurados.",
      { cause },
    );
  }
}

function stageStorage(): {
  readonly storage: KeyValueStorage;
  readonly values: Map<string, string>;
} {
  const values = new Map<string, string>();
  return {
    storage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value);
      },
    },
    values,
  };
}

export function addDemoData(
  storage: DemoStorage,
  today: LocalDate,
): DemoDataChange {
  const existingTransactions = loadTransactionState(storage);
  const existingTemplates = loadFixedTemplates(storage);
  const existingBudgets = loadBudgets(storage);
  const existingAssets = loadInvestments(storage);
  const existingSalaryTemplate = existingTemplates.find(
    (template) =>
      template.id === `${demoDataPrefix}template:salary` &&
      template.kind === "fixed-income" &&
      template.name === "Salário (exemplo)",
  );
  const samples = exampleData(
    today,
    existingSalaryTemplate?.kind === "fixed-income"
      ? existingSalaryTemplate.cycleDay
      : undefined,
  );

  const existingTemplateIds = new Set(
    existingTemplates.map((template) => template.id),
  );
  const templatesToAdd = samples.templates.filter(
    (template) => !existingTemplateIds.has(template.id),
  );
  const compatibleTemplateIds = new Set(
    samples.templates
      .filter((sample) => {
        const stored = existingTemplates.find(
          (template) => template.id === sample.id,
        );
        return (
          !stored ||
          (stored.name === sample.name && stored.kind === sample.kind)
        );
      })
      .map((template) => template.id),
  );
  const existingTransactionIds = new Set(
    existingTransactions.entries.map((entry) => entry.id),
  );
  const transactionsToAdd = samples.entries.filter(
    (entry) =>
      !existingTransactionIds.has(entry.id) &&
      !existingTransactions.suppressedAutomaticOccurrenceIds.includes(entry.id) &&
      (!entry.fixedTemplateId ||
        compatibleTemplateIds.has(entry.fixedTemplateId)),
  );
  const existingBudgetCategories = new Set(
    existingBudgets.map(
      (budget) => `${budget.month}:${budget.categoryId}`,
    ),
  );
  const existingBudgetIds = new Set(
    existingBudgets.map((budget) => budget.id),
  );
  const budgetsToAdd = samples.budgets.filter(
    (budget) =>
      !existingBudgets.some((existing) => existing.id === budget.id) &&
      !existingBudgetCategories.has(`${budget.month}:${budget.categoryId}`),
  );
  const existingAssetIds = new Set(
    existingAssets.map((asset) => asset.id),
  );
  const assetsToAdd = samples.assets.filter(
    (asset) => !existingAssetIds.has(asset.id),
  );
  const staged = stageStorage();
  if (transactionsToAdd.length > 0) {
    saveTransactions(
      [...existingTransactions.entries, ...transactionsToAdd],
      staged.storage,
      existingTransactions.suppressedAutomaticOccurrenceIds,
    );
  }
  if (templatesToAdd.length > 0) {
    saveFixedTemplates([...existingTemplates, ...templatesToAdd], staged.storage);
  }
  if (budgetsToAdd.length > 0) {
    saveBudgets([...existingBudgets, ...budgetsToAdd], staged.storage);
  }
  if (assetsToAdd.length > 0) {
    saveInvestments([...existingAssets, ...assetsToAdd], staged.storage);
  }
  writeAtomically(storage, staged.values);

  return {
    transactions: transactionsToAdd.length,
    commitments: templatesToAdd.length,
    budgets: budgetsToAdd.length,
    assets: assetsToAdd.length,
    skippedBudgets: samples.budgets.filter(
      (budget) =>
        !existingBudgetIds.has(budget.id) &&
        existingBudgetCategories.has(`${budget.month}:${budget.categoryId}`),
    ).length,
  };
}

export function removeDemoData(storage: DemoStorage): DemoDataChange {
  const transactionState = loadTransactionState(storage);
  const templates = loadFixedTemplates(storage);
  const budgets = loadBudgets(storage);
  const assets = loadInvestments(storage);
  const removedTransactions = transactionState.entries.filter(
    (entry) =>
      entry.id.startsWith(demoDataPrefix) ||
      (entry.fixedTemplateId?.startsWith(demoDataPrefix) ?? false),
  );
  const entries = transactionState.entries.filter(
    (entry) => !removedTransactions.includes(entry),
  );
  const templatesToRemove = templates.filter((template) =>
    template.id.startsWith(demoDataPrefix),
  );
  const budgetsToRemove = budgets.filter((budget) =>
    budget.id.startsWith(demoDataPrefix),
  );
  const assetsToRemove = assets.filter((asset) =>
    asset.id.startsWith(demoDataPrefix),
  );
  const suppressions = transactionState.suppressedAutomaticOccurrenceIds.filter(
    (id) => !id.startsWith(`fixed:${demoDataPrefix}`),
  );
  const staged = stageStorage();
  if (
    removedTransactions.length > 0 ||
    suppressions.length !==
      transactionState.suppressedAutomaticOccurrenceIds.length
  ) {
    saveTransactions(entries, staged.storage, suppressions);
  }
  if (templatesToRemove.length > 0) {
    saveFixedTemplates(
      templates.filter((template) => !template.id.startsWith(demoDataPrefix)),
      staged.storage,
    );
  }
  if (budgetsToRemove.length > 0) {
    saveBudgets(
      budgets.filter((budget) => !budget.id.startsWith(demoDataPrefix)),
      staged.storage,
    );
  }
  if (assetsToRemove.length > 0) {
    saveInvestments(
      assets.filter((asset) => !asset.id.startsWith(demoDataPrefix)),
      staged.storage,
    );
  }
  writeAtomically(storage, staged.values);

  return {
    transactions: removedTransactions.length,
    commitments: templatesToRemove.length,
    budgets: budgetsToRemove.length,
    assets: assetsToRemove.length,
    skippedBudgets: 0,
  };
}
