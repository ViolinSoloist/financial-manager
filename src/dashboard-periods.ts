import { calculatePeriodTotals } from "./domain/calculations";
import type { DateRange } from "./domain/date-range";
import type { PeriodTotals } from "./domain/calculations";
import type { FinancialEntry, LocalDate } from "./domain/model";

export const dashboardPeriodLabels = {
  day: "Dia",
  week: "Semana",
  month: "Mês",
  year: "Ano",
} as const;

export type DashboardPeriod = keyof typeof dashboardPeriodLabels;

export type DashboardDateRange = DateRange;

export interface DashboardPeriodTotals extends PeriodTotals {
  readonly rangeLabel: string;
  readonly startOn: LocalDate;
  readonly endOn: LocalDate;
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

function addDays(date: LocalDate, days: number): LocalDate {
  const result = utcDate(date);
  result.setUTCDate(result.getUTCDate() + days);
  return asLocalDate(result);
}

function dateParts(date: LocalDate): {
  readonly year: number;
  readonly month: number;
  readonly day: number;
} {
  const parsed = utcDate(date);
  return {
    year: parsed.getUTCFullYear(),
    month: parsed.getUTCMonth() + 1,
    day: parsed.getUTCDate(),
  };
}

function formatDayMonth(date: LocalDate): string {
  return new Intl.DateTimeFormat("pt-BR", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  })
    .format(utcDate(date))
    .replace(/\./g, "");
}

function formatRangeLabel(
  period: DashboardPeriod,
  startOn: LocalDate,
  endOn: LocalDate,
): string {
  const start = dateParts(startOn);
  const end = dateParts(endOn);
  const year = String(end.year);
  if (period === "day") {
    return `Hoje · ${formatDayMonth(endOn)} ${year}`;
  }
  if (period === "week") {
    return `Semana · ${formatDayMonth(startOn)}–${formatDayMonth(endOn)} ${year}`;
  }
  if (period === "month") {
    return `Mês · ${start.day}–${end.day} ${formatDayMonth(endOn).replace(/^\d+\s*/, "")} ${year}`;
  }
  return `Ano · ${start.day} ${formatDayMonth(startOn).replace(/^\d+\s*/, "")}–${end.day} ${formatDayMonth(endOn).replace(/^\d+\s*/, "")} ${year}`;
}

export function dashboardPeriodRange(
  period: DashboardPeriod,
  today: LocalDate,
): DashboardDateRange {
  const date = utcDate(today);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  let startOn: LocalDate;

  switch (period) {
    case "day":
      startOn = today;
      break;
    case "week": {
      const daysSinceMonday = (date.getUTCDay() + 6) % 7;
      startOn = addDays(today, -daysSinceMonday);
      break;
    }
    case "month":
      startOn = asLocalDate(new Date(Date.UTC(year, month, 1)));
      break;
    case "year":
      startOn = `${year}-01-01`;
      break;
  }

  return {
    startOn,
    endOn: today,
    label: formatRangeLabel(period, startOn, today),
  };
}

export function dashboardPeriodTotals(
  entries: readonly FinancialEntry[],
  period: DashboardPeriod,
  today: LocalDate,
): DashboardPeriodTotals {
  const range = dashboardPeriodRange(period, today);
  const periodEntries = entries.filter(
    (entry) => entry.date >= range.startOn && entry.date <= range.endOn,
  );
  return {
    ...calculatePeriodTotals(periodEntries),
    rangeLabel: range.label,
    startOn: range.startOn,
    endOn: range.endOn,
  };
}

export function nextDashboardPeriod(
  period: DashboardPeriod,
): DashboardPeriod {
  switch (period) {
    case "day":
      return "week";
    case "week":
      return "month";
    case "month":
      return "year";
    case "year":
      return "day";
  }
}
