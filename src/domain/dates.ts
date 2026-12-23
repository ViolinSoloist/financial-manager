import type { LocalDate } from "./model";

const millisecondsPerDay = 24 * 60 * 60 * 1000;

function utcMidnight(date: LocalDate): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) {
    throw new RangeError("A data deve estar no formato AAAA-MM-DD.");
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const timestamp = Date.UTC(year, month - 1, day);
  const parsed = new Date(timestamp);

  if (
    year < 1000 ||
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new RangeError("A data informada não existe.");
  }

  return timestamp;
}

function formatDuration(days: number): string {
  if (days <= 6) {
    return `${days} ${days === 1 ? "dia" : "dias"}`;
  }

  const weeks = Math.floor(days / 7);
  const remainingDays = days % 7;
  const weekLabel = `${weeks} ${weeks === 1 ? "semana" : "semanas"}`;

  if (remainingDays === 0) {
    return weekLabel;
  }

  return `${weekLabel} e ${remainingDays} ${
    remainingDays === 1 ? "dia" : "dias"
  }`;
}

export function formatDueCountdown(
  dueOn: LocalDate | null | undefined,
  today: LocalDate,
): string {
  if (!dueOn) {
    return "Pendente";
  }

  const daysRemaining = Math.round(
    (utcMidnight(dueOn) - utcMidnight(today)) / millisecondsPerDay,
  );

  if (daysRemaining === 0) {
    return "Vence hoje";
  }

  if (daysRemaining > 0) {
    return `Vence em ${formatDuration(daysRemaining)}`;
  }

  return `Atrasada há ${formatDuration(Math.abs(daysRemaining))}`;
}
