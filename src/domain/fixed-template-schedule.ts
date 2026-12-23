import type {
  FixedEntryTemplate,
  LocalDate,
  RecurrenceSchedule,
} from "./model";

const averageDaysPerYear = 365.2425;
const averageDaysPerMonth = averageDaysPerYear / 12;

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

function localDate(date: Date): LocalDate {
  return date.toISOString().slice(0, 10);
}

function dateInCycleMonth(
  start: Date,
  cycleDay: number,
  monthOffset: number,
): Date {
  const firstOfMonth = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + monthOffset, 1),
  );
  const finalDay = new Date(
    Date.UTC(firstOfMonth.getUTCFullYear(), firstOfMonth.getUTCMonth() + 1, 0),
  ).getUTCDate();
  firstOfMonth.setUTCDate(Math.min(cycleDay, finalDay));
  return firstOfMonth;
}

function intervalInDays(schedule: RecurrenceSchedule): number | null {
  switch (schedule.frequency) {
    case "daily":
      return 1;
    case "weekly":
      return 7;
    case "monthly":
      return null;
    case "semiannual":
    case "annual":
      return null;
    case "custom":
      return schedule.unit === "days"
        ? schedule.interval
        : schedule.unit === "weeks"
          ? schedule.interval * 7
          : null;
  }
}

function intervalInMonths(schedule: RecurrenceSchedule): number | null {
  switch (schedule.frequency) {
    case "monthly":
      return 1;
    case "semiannual":
      return 6;
    case "annual":
      return 12;
    case "custom":
      return schedule.unit === "months" ? schedule.interval : null;
    case "daily":
    case "weekly":
      return null;
  }
}

export function monthlyEquivalentCents(
  template: FixedEntryTemplate,
): number | null {
  if (template.kind === "one-time-expense" || template.kind === "one-time-income") {
    return null;
  }

  const schedule = template.schedule;
  const months = intervalInMonths(schedule);
  const days = intervalInDays(schedule);
  const occurrencesPerMonth =
    months !== null
      ? 1 / months
      : days !== null
        ? averageDaysPerMonth / days
        : schedule.frequency === "custom" && schedule.unit === "weeks"
          ? averageDaysPerMonth / (schedule.interval * 7)
          : 0;
  const cents = Math.round(template.amountCents * occurrencesPerMonth);

  if (!Number.isSafeInteger(cents)) {
    throw new RangeError("O valor mensal equivalente ultrapassa o limite seguro.");
  }
  return cents;
}

export function automaticOccurrenceDates(
  template: FixedEntryTemplate,
  today: LocalDate,
): LocalDate[] {
  if (
    template.kind !== "subscription" &&
    !(template.kind === "fixed-income" && template.autoGenerate)
  ) {
    return [];
  }

  const start = utcDate(template.createdOn);
  const through = utcDate(today);
  if (start.getTime() > through.getTime()) {
    return [];
  }

  const schedule = template.schedule;
  const months = intervalInMonths(schedule);
  const days = intervalInDays(schedule);
  const cycleDay = template.cycleDay;
  let index = 0;
  const dates: LocalDate[] = [];

  while (true) {
    const occurrence =
      months !== null
        ? dateInCycleMonth(start, cycleDay, index * months)
        : days !== null
          ? new Date(start.getTime() + index * days * 24 * 60 * 60 * 1000)
          : null;

    if (occurrence === null) {
      throw new Error("A frequência do modelo fixo não é compatível.");
    }
    if (occurrence.getTime() > through.getTime()) {
      break;
    }
    if (occurrence.getTime() >= start.getTime()) {
      dates.push(localDate(occurrence));
    }
    index += 1;
  }

  return dates;
}

export function recurrenceLabel(schedule: RecurrenceSchedule): string {
  switch (schedule.frequency) {
    case "daily":
      return "Diária";
    case "weekly":
      return "Semanal";
    case "monthly":
      return "Mensal";
    case "semiannual":
      return "Semestral";
    case "annual":
      return "Anual";
    case "custom":
      return `A cada ${schedule.interval} ${
        schedule.unit === "days"
          ? schedule.interval === 1
            ? "dia"
            : "dias"
          : schedule.unit === "weeks"
            ? schedule.interval === 1
              ? "semana"
              : "semanas"
            : schedule.interval === 1
              ? "mês"
              : "meses"
      }`;
  }
}
