import { calculatePeriodTotals } from "./calculations";
import { categoryName } from "./categories";
import { addMoney, formatMoney, moneyFromCents } from "./money";
import type {
  FinancialEntry,
  LocalDate,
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

function monthStart(date: LocalDate, offset: number): LocalDate {
  const parsed = utcDate(date);
  return asLocalDate(
    new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth() + offset, 1)),
  );
}

function monthEnd(month: LocalDate): LocalDate {
  const parsed = utcDate(month);
  return asLocalDate(
    new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth() + 1, 0)),
  );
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
    .replace(/\./g, "");
}

function totalsForRange(
  entries: readonly FinancialEntry[],
  range: DateRange,
): ReturnType<typeof calculatePeriodTotals> {
  return calculatePeriodTotals(entries.filter((entry) => isInRange(entry, range)));
}

export function monthlyFinancialFlow(
  entries: readonly FinancialEntry[],
  today: LocalDate,
  numberOfMonths: number,
): MonthlyFinancialFlow[] {
  if (!Number.isInteger(numberOfMonths) || numberOfMonths < 1 || numberOfMonths > 24) {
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
      addMoney(totals.get(entry.categoryId) ?? moneyFromCents(0), entry.amountCents),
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
        overall > 0
          ? Math.round((amountCents / overall) * 10_000) / 100
          : 0,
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
): PeriodComparison {
  const currentMonth = monthStart(today, 0);
  const currentRange: DateRange = {
    startOn: currentMonth,
    endOn: today,
    label: monthLabel(currentMonth, true),
  };
  const previousMonth = monthStart(today, -1);
  const currentDay = utcDate(today).getUTCDate();
  const previousMonthLastDay = utcDate(monthEnd(previousMonth)).getUTCDate();
  const previousEndOn = asLocalDate(
    new Date(
      Date.UTC(
        utcDate(previousMonth).getUTCFullYear(),
        utcDate(previousMonth).getUTCMonth(),
        Math.min(currentDay, previousMonthLastDay),
      ),
    ),
  );
  const previousRange: DateRange = {
    startOn: previousMonth,
    endOn: previousEndOn,
    label: monthLabel(previousMonth, true),
  };
  const currentEntries = entries.filter((entry) => isInRange(entry, currentRange));
  const previousEntries = entries.filter((entry) => isInRange(entry, previousRange));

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
): FinancialInsight[] {
  const comparison = compareWithPreviousMonth(entries, today);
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

  if (change > 0) {
    insights.push({
      kind: "caution",
      title:
        changePercent === null
          ? "Há saídas pagas neste intervalo e nenhuma no período anterior."
          : `As saídas pagas aumentaram ${changePercent}% no período comparável.`,
      detail: `Foram ${formatMoney(currentExpenses)} neste mês, contra ${formatMoney(previousExpenses)} no mesmo intervalo do mês passado.`,
    });
  } else if (change < 0) {
    insights.push({
      kind: "positive",
      title:
        changePercent === null
          ? "As saídas pagas diminuíram em relação ao período anterior."
          : `As saídas pagas diminuíram ${changePercent}% no período comparável.`,
      detail: `Foram ${formatMoney(currentExpenses)} neste mês, contra ${formatMoney(previousExpenses)} no mesmo intervalo do mês passado.`,
    });
  } else {
    insights.push({
      kind: "neutral",
      title: "As saídas pagas mantiveram o mesmo valor do período anterior.",
      detail: `Nos dois intervalos, foram pagos ${formatMoney(currentExpenses)}.`,
    });
  }

  const currentRange: DateRange = {
    ...comparison.currentRange,
    label: "Mês atual",
  };
  const categories = expensesByCategory(entries, currentRange);
  const leadingCategory = categories[0];
  if (leadingCategory && leadingCategory.percentage >= 50) {
    insights.push({
      kind: "neutral",
      title: `${leadingCategory.label} representa ${leadingCategory.percentage}% das saídas pagas.`,
      detail: `${formatMoney(leadingCategory.amountCents)} de ${formatMoney(currentExpenses)} neste mês.`,
    });
  }

  if (comparison.current.netCashFlowCents < 0) {
    insights.push({
      kind: "caution",
      title: "As saídas pagas superaram as entradas recebidas neste intervalo.",
      detail: `A diferença foi de ${formatMoney(moneyFromCents(Math.abs(comparison.current.netCashFlowCents)))}.`,
    });
  }

  return insights.slice(0, 3);
}
