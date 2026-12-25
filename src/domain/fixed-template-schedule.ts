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

export interface TemplateCycleInfo {
  readonly activeOccurrenceDate: LocalDate | null;
  readonly nextOccurrenceDate: LocalDate | null;
  readonly expired: boolean;
}

export function resolveTemplateCycle(
  template: FixedEntryTemplate,
  today: LocalDate,
): TemplateCycleInfo {
  if (
    template.kind === "one-time-expense" ||
    template.kind === "one-time-income"
  ) {
    return {
      activeOccurrenceDate: template.dueOn,
      nextOccurrenceDate: null,
      expired: false,
    };
  }

  const start = utcDate(template.createdOn);
  const todayDate = utcDate(today);
  const expiryDate =
    template.kind === "bill" && template.expiresOn
      ? utcDate(template.expiresOn)
      : null;

  if (expiryDate !== null && expiryDate.getTime() < start.getTime()) {
    return {
      activeOccurrenceDate: null,
      nextOccurrenceDate: null,
      expired: true,
    };
  }

  const expired =
    expiryDate !== null && expiryDate.getTime() < todayDate.getTime();
  const effectiveThrough = expired && expiryDate !== null ? expiryDate : todayDate;
  const months = intervalInMonths(template.schedule);
  const days = intervalInDays(template.schedule);
  const cycleDay =
    template.kind === "bill" ? start.getUTCDate() : template.cycleDay;

  if (days !== null) {
    const stepMs = days * 24 * 60 * 60 * 1000;
    if (effectiveThrough.getTime() < start.getTime()) {
      const nextAfterFirst = new Date(start.getTime() + stepMs);
      const hasFirst =
        expiryDate === null || start.getTime() <= expiryDate.getTime();
      const hasNext =
        !expired &&
        (expiryDate === null || nextAfterFirst.getTime() <= expiryDate.getTime());
      return {
        activeOccurrenceDate: hasFirst ? localDate(start) : null,
        nextOccurrenceDate: hasNext ? localDate(nextAfterFirst) : null,
        expired: expired || !hasFirst,
      };
    }

    const index = Math.floor(
      (effectiveThrough.getTime() - start.getTime()) / stepMs,
    );
    const latestDue = new Date(start.getTime() + index * stepMs);
    const nextCandidate = new Date(start.getTime() + (index + 1) * stepMs);
    const hasNext =
      !expired &&
      (expiryDate === null || nextCandidate.getTime() <= expiryDate.getTime());

    return {
      activeOccurrenceDate: localDate(latestDue),
      nextOccurrenceDate: hasNext ? localDate(nextCandidate) : null,
      expired,
    };
  }

  if (months !== null) {
    if (effectiveThrough.getTime() < start.getTime()) {
      let index = 0;
      let firstUpcoming: Date;
      while (true) {
        const candidate = dateInCycleMonth(start, cycleDay, index * months);
        if (candidate.getTime() >= start.getTime()) {
          firstUpcoming = candidate;
          break;
        }
        index += 1;
      }
      const afterFirst = dateInCycleMonth(start, cycleDay, (index + 1) * months);
      const hasFirst =
        expiryDate === null || firstUpcoming.getTime() <= expiryDate.getTime();
      const hasNext =
        !expired &&
        (expiryDate === null || afterFirst.getTime() <= expiryDate.getTime());

      return {
        activeOccurrenceDate: hasFirst ? localDate(firstUpcoming) : null,
        nextOccurrenceDate: hasNext ? localDate(afterFirst) : null,
        expired: expired || !hasFirst,
      };
    }

    const monthDiff =
      (effectiveThrough.getUTCFullYear() - start.getUTCFullYear()) * 12 +
      (effectiveThrough.getUTCMonth() - start.getUTCMonth());
    let index = Math.max(0, Math.floor(monthDiff / months) - 1);
    let latestDue: Date | null = null;

    while (true) {
      const candidate = dateInCycleMonth(start, cycleDay, index * months);
      if (candidate.getTime() > effectiveThrough.getTime()) {
        if (latestDue === null) {
          const afterFirst = dateInCycleMonth(
            start,
            cycleDay,
            (index + 1) * months,
          );
          const hasFirst =
            expiryDate === null || candidate.getTime() <= expiryDate.getTime();
          const hasNext =
            !expired &&
            (expiryDate === null || afterFirst.getTime() <= expiryDate.getTime());
          return {
            activeOccurrenceDate: hasFirst ? localDate(candidate) : null,
            nextOccurrenceDate: hasNext ? localDate(afterFirst) : null,
            expired: expired || !hasFirst,
          };
        }

        const hasNext =
          !expired &&
          (expiryDate === null || candidate.getTime() <= expiryDate.getTime());
        return {
          activeOccurrenceDate: localDate(latestDue),
          nextOccurrenceDate: hasNext ? localDate(candidate) : null,
          expired,
        };
      }

      if (candidate.getTime() >= start.getTime()) {
        latestDue = candidate;
      }
      index += 1;
    }
  }

  throw new Error("A frequência do modelo fixo não é compatível.");
}