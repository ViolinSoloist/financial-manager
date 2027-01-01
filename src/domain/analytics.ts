import { calculatePeriodTotals } from "./calculations";
import { categoryName } from "./categories";
import { addMoney, formatMoney, moneyFromCents } from "./money";
import type {
  FinancialEntry,
  LocalDate,
  ReportingBasis,
  TransactionClassification,
  TransactionDirection,
} from "./model";
import type { DateRange } from "./date-range";

export interface MonthlyFinancialFlow {
  readonly month: LocalDate;
  readonly label: string;
  readonly isPartial: boolean;
  readonly incomeCents: ReturnType<typeof moneyFromCents>;
  readonly expenseCents: ReturnType<typeof moneyFromCents>;
  readonly netCents: ReturnType<typeof moneyFromCents>;
}

export interface DailyFinancialFlow {
  readonly date: LocalDate;
  readonly label: string;
  readonly incomeCents: ReturnType<typeof moneyFromCents>;
  readonly expenseCents: ReturnType<typeof moneyFromCents>;
  readonly netCents: ReturnType<typeof moneyFromCents>;
}

export interface AnalyticsMonthOption {
  readonly month: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly range: DateRange;
  readonly referenceDate: LocalDate;
  readonly isCurrent: boolean;
  readonly settledCount: number;
  readonly pendingCount: number;
  readonly totalCount: number;
}

export interface CategoryExpense {
  readonly categoryId: string;
  readonly label: string;
  readonly amountCents: ReturnType<typeof moneyFromCents>;
  readonly percentage: number;
}

export interface ClassificationFlow {
  readonly direction: TransactionDirection;
  readonly classification: TransactionClassification;
  readonly amountCents: ReturnType<typeof moneyFromCents>;
  readonly percentage: number;
}

export interface PeriodComparison {
  readonly currentRange: DateRange;
  readonly previousRange: DateRange;
  readonly current: ReturnType<typeof calculatePeriodTotals>;
  readonly previous: ReturnType<typeof calculatePeriodTotals>;
  readonly hasCurrentData: boolean;
  readonly hasPreviousData: boolean;
}

export interface FinancialInsight {
  readonly kind: "neutral" | "positive" | "caution";
  readonly title: string;
  readonly detail: string;
}

function utcDate(date: LocalDate): Date {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== date
  ) {
    throw new RangeError("A data deve estar no formato AAAA-MM-DD.");
  }
  return parsed;
}

function asLocalDate(date: Date): LocalDate {
  return date.toISOString().slice(0, 10);
}

function capitalize(value: string): string {
  const first = value[0];
  return first ? first.toLocaleUpperCase("pt-BR") + value.slice(1) : value;
}

function monthStart(date: LocalDate, offset: number): LocalDate {
  const parsed = utcDate(date);
  return asLocalDate(
    new Date(
      Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth() + offset, 1),
    ),
  );
}

function monthEnd(month: LocalDate): LocalDate {
  const parsed = utcDate(month);
  return asLocalDate(
    new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth() + 1, 0)),
  );
}

function addDays(date: LocalDate, days: number): LocalDate {
  const parsed = utcDate(date);
  return asLocalDate(
    new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate() + days)),
  );
}

function dayLabel(date: LocalDate): string {
  const parsed = utcDate(date);
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "short",
    timeZone: "UTC",
  })
    .format(parsed)
    .replace(/\./g, "");
}

function isInRange(entry: FinancialEntry, range: DateRange): boolean {
  return entry.date >= range.startOn && entry.date <= range.endOn;
}

function rangeForMonth(month: LocalDate, endOn: LocalDate): DateRange {
  return {
    startOn: month,
    endOn,
    label: monthLabel(month),
  };
}

function monthLabel(month: LocalDate, includeYear = false): string {
  const date = utcDate(month);
  return new Intl.DateTimeFormat(
    "pt-BR",
    includeYear
      ? { month: "short", year: "numeric", timeZone: "UTC" }
      : { month: "short", timeZone: "UTC" },
  )
    .format(date)
    .replace(/\./g, "")
    .replace(/\s+de\s+(\d{4})$/, ", $1");
}

function monthLongLabel(month: LocalDate): string {
  const formatted = new Intl.DateTimeFormat("pt-BR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(utcDate(month));
  return capitalize(formatted.replace(/\s+de\s+(\d{4})$/, ", $1"));
}

function totalsForRange(
  entries: readonly FinancialEntry[],
  range: DateRange,
): ReturnType<typeof calculatePeriodTotals> {
  return calculatePeriodTotals(
    entries.filter((entry) => isInRange(entry, range)),
  );
}

export function listAnalyticsMonths(
  entries: readonly FinancialEntry[],
  today: LocalDate,
  minSettledEntries = 1,
): AnalyticsMonthOption[] {
  if (!Number.isInteger(minSettledEntries) || minSettledEntries < 0) {
    throw new RangeError(
      "O mínimo de lançamentos liquidados deve ser um inteiro maior ou igual a zero.",
    );
  }

  const currentMonthStart = monthStart(today, 0);
  const currentMonthKey = currentMonthStart.slice(0, 7);
  const counts = new Map<
    string,
    { settledCount: number; pendingCount: number; totalCount: number }
  >();

  for (const entry of entries) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.date) || entry.date > today) {
      continue;
    }
    const monthNumber = Number(entry.date.slice(5, 7));
    if (monthNumber < 1 || monthNumber > 12) {
      continue;
    }
    const monthKey = entry.date.slice(0, 7);
    if (monthKey > currentMonthKey) {
      continue;
    }

    const bucket = counts.get(monthKey) ?? {
      settledCount: 0,
      pendingCount: 0,
      totalCount: 0,
    };
    bucket.totalCount += 1;
    if (entry.status === "settled") {
      bucket.settledCount += 1;
    } else {
      bucket.pendingCount += 1;
    }
    counts.set(monthKey, bucket);
  }

  return [...counts.entries()]
    .filter(([, bucket]) => bucket.settledCount >= minSettledEntries)
    .sort(([first], [second]) => first.localeCompare(second))
    .map(([monthKey, bucket]) => {
      const start = `${monthKey}-01`;
      const isCurrent = monthKey === currentMonthKey;
      const end = isCurrent ? today : monthEnd(start);
      const label = monthLongLabel(start);
      const shortLabel = capitalize(
        monthLabel(start, true).replace(/\s+de\s+/gi, " "),
      );

      return {
        month: monthKey,
        label,
        shortLabel,
        range: {
          startOn: start,
          endOn: end,
          label: shortLabel,
        },
        referenceDate: end,
        isCurrent,
        settledCount: bucket.settledCount,
        pendingCount: bucket.pendingCount,
        totalCount: bucket.totalCount,
      };
    });
}

export function monthlyFinancialFlow(
  entries: readonly FinancialEntry[],
  today: LocalDate,
  numberOfMonths: number,
): MonthlyFinancialFlow[] {
  if (
    !Number.isInteger(numberOfMonths) ||
    numberOfMonths < 1 ||
    numberOfMonths > 24
  ) {
    throw new RangeError("O histórico deve conter entre 1 e 24 meses.");
  }

  const currentMonth = monthStart(today, 0);
  return Array.from({ length: numberOfMonths }, (_, index) => {
    const month = monthStart(currentMonth, index - numberOfMonths + 1);
    const endOn = month === currentMonth ? today : monthEnd(month);
    const totals = totalsForRange(entries, rangeForMonth(month, endOn));
    return {
      month,
      label: monthLabel(month, true),
      isPartial: month === currentMonth,
      incomeCents: totals.incomeCents,
      expenseCents: totals.expenseCents,
      netCents: totals.netCashFlowCents,
    };
  });
}

export function dailyFinancialFlow(
  entries: readonly FinancialEntry[],
  today: LocalDate,
  numberOfDays: number,
): DailyFinancialFlow[] {
  if (
    !Number.isInteger(numberOfDays) ||
    numberOfDays < 1 ||
    numberOfDays > 30
  ) {
    throw new RangeError("O histórico diário deve conter entre 1 e 30 dias.");
  }

  return Array.from({ length: numberOfDays }, (_, index) => {
    const date = addDays(today, index - numberOfDays + 1);
    const totals = totalsForRange(entries, {
      startOn: date,
      endOn: date,
      label: dayLabel(date),
    });
    return {
      date,
      label: dayLabel(date),
      incomeCents: totals.incomeCents,
      expenseCents: totals.expenseCents,
      netCents: totals.netCashFlowCents,
    };
  });
}

export function expensesByCategory(
  entries: readonly FinancialEntry[],
  range: DateRange,
): CategoryExpense[] {
  const totals = new Map<string, ReturnType<typeof moneyFromCents>>();
  for (const entry of entries) {
    if (
      !isInRange(entry, range) ||
      entry.direction !== "expense" ||
      entry.status !== "settled"
    ) {
      continue;
    }
    totals.set(
      entry.categoryId,
      addMoney(
        totals.get(entry.categoryId) ?? moneyFromCents(0),
        entry.amountCents,
      ),
    );
  }

  const overall = Array.from(totals.values()).reduce(
    (total, value) => addMoney(total, value),
    moneyFromCents(0),
  );
  return Array.from(totals.entries())
    .map(([categoryId, amountCents]) => ({
      categoryId,
      label: categoryName(categoryId) ?? "Outras saídas",
      amountCents,
      percentage:
        overall > 0 ? Math.round((amountCents / overall) * 10_000) / 100 : 0,
    }))
    .sort((first, second) => second.amountCents - first.amountCents);
}

export function classificationFlows(
  entries: readonly FinancialEntry[],
  range: DateRange,
): ClassificationFlow[] {
  const combinations: readonly {
    readonly direction: TransactionDirection;
    readonly classification: TransactionClassification;
  }[] = [
    { direction: "income", classification: "fixed" },
    { direction: "income", classification: "dynamic" },
    { direction: "expense", classification: "fixed" },
    { direction: "expense", classification: "dynamic" },
  ];
  const totals = combinations.map(({ direction, classification }) => ({
    direction,
    classification,
    amountCents: entries
      .filter(
        (entry) =>
          isInRange(entry, range) &&
          entry.status === "settled" &&
          entry.direction === direction &&
          entry.classification === classification,
      )
      .reduce(
        (total, entry) => addMoney(total, entry.amountCents),
        moneyFromCents(0),
      ),
  }));

  return totals.map((flow) => {
    const totalForDirection = totals
      .filter((candidate) => candidate.direction === flow.direction)
      .reduce(
        (total, candidate) => addMoney(total, candidate.amountCents),
        moneyFromCents(0),
      );
    return {
      ...flow,
      percentage:
        totalForDirection > 0
          ? Math.round((flow.amountCents / totalForDirection) * 10_000) / 100
          : 0,
    };
  });
}

export function compareWithPreviousMonth(
  entries: readonly FinancialEntry[],
  today: LocalDate,
  compareFullMonth = false,
): PeriodComparison {
  const currentMonth = monthStart(today, 0);
  const currentEndOn = compareFullMonth ? monthEnd(currentMonth) : today;
  const currentRange: DateRange = {
    startOn: currentMonth,
    endOn: currentEndOn,
    label: monthLabel(currentMonth, true),
  };
  const previousMonth = monthStart(today, -1);
  const previousMonthEnd = monthEnd(previousMonth);
  let previousEndOn = previousMonthEnd;

  if (!compareFullMonth) {
    const currentDay = utcDate(today).getUTCDate();
    const previousMonthLastDay = utcDate(previousMonthEnd).getUTCDate();
    previousEndOn = asLocalDate(
      new Date(
        Date.UTC(
          utcDate(previousMonth).getUTCFullYear(),
          utcDate(previousMonth).getUTCMonth(),
          Math.min(currentDay, previousMonthLastDay),
        ),
      ),
    );
  }

  const previousRange: DateRange = {
    startOn: previousMonth,
    endOn: previousEndOn,
    label: monthLabel(previousMonth, true),
  };
  const currentEntries = entries.filter((entry) =>
    isInRange(entry, currentRange),
  );
  const previousEntries = entries.filter((entry) =>
    isInRange(entry, previousRange),
  );

  return {
    currentRange,
    previousRange,
    current: calculatePeriodTotals(currentEntries),
    previous: calculatePeriodTotals(previousEntries),
    hasCurrentData: currentEntries.some((entry) => entry.status === "settled"),
    hasPreviousData: previousEntries.some((entry) => entry.status === "settled"),
  };
}

export function financialInsights(
  entries: readonly FinancialEntry[],
  today: LocalDate,
  compareFullMonth = false,
  basis: ReportingBasis = "cash",
): FinancialInsight[] {
  const comparison = compareWithPreviousMonth(entries, today, compareFullMonth);
  if (!comparison.hasCurrentData || !comparison.hasPreviousData) {
    return [];
  }

  const insights: FinancialInsight[] = [];
  const currentExpenses = comparison.current.expenseCents;
  const previousExpenses = comparison.previous.expenseCents;
  const change = currentExpenses - previousExpenses;
  const changePercent =
    previousExpenses > 0
      ? Math.round((Math.abs(change) / previousExpenses) * 100)
      : null;

  const currentPeriodCopy = compareFullMonth
    ? `em ${comparison.currentRange.label}`
    : "neste mês";
  const previousPeriodCopy = compareFullMonth
    ? `em ${comparison.previousRange.label}`
    : "no mesmo intervalo do mês passado";
  const expenseLabel =
    basis === "accrual" ? "despesas por competência" : "saídas pagas";

  if (change > 0) {
    insights.push({
      kind: "caution",
      title:
        changePercent === null
          ? `Há ${expenseLabel} neste intervalo e nenhuma no período anterior.`
          : `As ${expenseLabel} aumentaram ${changePercent}% no período comparável.`,
      detail: `Foram ${formatMoney(currentExpenses)} ${currentPeriodCopy}, contra ${formatMoney(previousExpenses)} ${previousPeriodCopy}.`,
    });
  } else if (change < 0) {
    insights.push({
      kind: "positive",
      title:
        changePercent === null
          ? `As ${expenseLabel} diminuíram em relação ao período anterior.`
          : `As ${expenseLabel} diminuíram ${changePercent}% no período comparável.`,
      detail: `Foram ${formatMoney(currentExpenses)} ${currentPeriodCopy}, contra ${formatMoney(previousExpenses)} ${previousPeriodCopy}.`,
    });
  } else {
    insights.push({
      kind: "neutral",
      title: `As ${expenseLabel} mantiveram o mesmo valor do período anterior.`,
      detail:
        basis === "accrual"
          ? `Nos dois intervalos, foram contabilizados ${formatMoney(currentExpenses)}.`
          : `Nos dois intervalos, foram pagos ${formatMoney(currentExpenses)}.`,
    });
  }

  const currentRange: DateRange = {
    ...comparison.currentRange,
    label: compareFullMonth ? comparison.currentRange.label : "Mês atual",
  };
  const categories = expensesByCategory(entries, currentRange);
  const leadingCategory = categories[0];
  if (leadingCategory && leadingCategory.percentage >= 50) {
    insights.push({
      kind: "neutral",
      title: `${leadingCategory.label} representa ${leadingCategory.percentage}% das ${expenseLabel}.`,
      detail: `${formatMoney(leadingCategory.amountCents)} de ${formatMoney(currentExpenses)} ${currentPeriodCopy}.`,
    });
  }

  if (comparison.current.netCashFlowCents < 0) {
    insights.push({
      kind: "caution",
      title: `As ${expenseLabel} superaram as entradas recebidas neste intervalo.`,
      detail: `A diferença foi de ${formatMoney(moneyFromCents(Math.abs(comparison.current.netCashFlowCents)))}.`,
    });
  }

  return insights.slice(0, 3);
}