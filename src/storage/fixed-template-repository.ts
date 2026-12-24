import type {
  FixedEntryTemplate,
  LocalDate,
  RecurrenceSchedule,
} from "../domain/model";
import { moneyFromCents } from "../domain/money";
import type { KeyValueStorage } from "./transaction-repository";

export const fixedTemplateStorageKey = "organiza.fixed-templates.v1";

interface StoredFixedTemplates {
  readonly schemaVersion: 2;
  readonly templates: readonly FixedEntryTemplate[];
}

export class FixedTemplateStorageError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "FixedTemplateStorageError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLocalDate(value: unknown): value is LocalDate {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isSchedule(value: unknown): value is RecurrenceSchedule {
  if (!isRecord(value)) {
    return false;
  }
  if (
    value.frequency === "daily" ||
    value.frequency === "weekly" ||
    value.frequency === "monthly" ||
    value.frequency === "semiannual" ||
    value.frequency === "annual"
  ) {
    return true;
  }
  return (
    value.frequency === "custom" &&
    Number.isSafeInteger(value.interval) &&
    Number(value.interval) > 0 &&
    (value.unit === "days" || value.unit === "weeks" || value.unit === "months")
  );
}

export function isFixedEntryTemplate(
  value: unknown,
): value is FixedEntryTemplate {
  if (!isRecord(value)) {
    return false;
  }

  const baseIsValid =
    typeof value.id === "string" &&
    value.id.length > 0 &&
    typeof value.name === "string" &&
    value.name.trim().length > 0 &&
    typeof value.amountCents === "number" &&
    Number.isSafeInteger(value.amountCents) &&
    value.amountCents > 0 &&
    typeof value.categoryId === "string" &&
    value.categoryId.length > 0 &&
    isLocalDate(value.createdOn);

  if (!baseIsValid) {
    return false;
  }

  switch (value.kind) {
    case "subscription":
      return (
        value.direction === "expense" &&
        isSchedule(value.schedule) &&
        Number.isInteger(value.cycleDay) &&
        Number(value.cycleDay) >= 1 &&
        Number(value.cycleDay) <= 31
      );
    case "bill":
      return (
        value.direction === "expense" &&
        isSchedule(value.schedule) &&
        (value.expiresOn === undefined || isLocalDate(value.expiresOn))
      );
    case "fixed-income":
      return (
        value.direction === "income" &&
        isSchedule(value.schedule) &&
        Number.isInteger(value.cycleDay) &&
        Number(value.cycleDay) >= 1 &&
        Number(value.cycleDay) <= 31 &&
        typeof value.autoGenerate === "boolean"
      );
    case "one-time-expense":
      return value.direction === "expense" && isLocalDate(value.dueOn);
    case "one-time-income":
      return value.direction === "income" && isLocalDate(value.dueOn);
    default:
      return false;
  }
}

function isLegacyTemplate(
  value: unknown,
): value is {
  id: string;
  name: string;
  amountCents: number;
  direction: "income" | "expense";
  categoryId: string;
} {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    value.id.length > 0 &&
    typeof value.name === "string" &&
    value.name.trim().length > 0 &&
    typeof value.amountCents === "number" &&
    Number.isSafeInteger(value.amountCents) &&
    value.amountCents > 0 &&
    (value.direction === "income" || value.direction === "expense") &&
    typeof value.categoryId === "string" &&
    value.categoryId.length > 0
  );
}

function today(): LocalDate {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function migrateLegacyTemplates(
  templates: readonly {
    id: string;
    name: string;
    amountCents: number;
    direction: "income" | "expense";
    categoryId: string;
  }[],
): FixedEntryTemplate[] {
  const createdOn = today();
  return templates.map((template) =>
    template.direction === "expense"
      ? {
          ...template,
          amountCents: moneyFromCents(template.amountCents),
          kind: "bill",
          direction: "expense",
          schedule: { frequency: "monthly" },
          createdOn,
        }
      : {
          ...template,
          amountCents: moneyFromCents(template.amountCents),
          kind: "fixed-income",
          direction: "income",
          schedule: { frequency: "monthly" },
          cycleDay: 1,
          autoGenerate: false,
          createdOn,
        },
  );
}

export function loadFixedTemplates(
  storage: KeyValueStorage,
): FixedEntryTemplate[] {
  let serialized: string | null;
  try {
    serialized = storage.getItem(fixedTemplateStorageKey);
  } catch (cause) {
    throw new FixedTemplateStorageError(
      "Não foi possível acessar os modelos fixos salvos neste navegador.",
      { cause },
    );
  }

  if (serialized === null) {
    return [];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch (cause) {
    throw new FixedTemplateStorageError(
      "Os modelos fixos salvos estão inválidos e foram preservados.",
      { cause },
    );
  }

  if (!isRecord(parsed) || !Array.isArray(parsed.templates)) {
    throw new FixedTemplateStorageError(
      "O formato dos modelos fixos salvos não é compatível. Os dados foram preservados.",
    );
  }

  if (
    parsed.schemaVersion === 2 &&
    parsed.templates.every(isFixedEntryTemplate)
  ) {
    return parsed.templates;
  }

  if (
    parsed.schemaVersion === 1 &&
    parsed.templates.every(isLegacyTemplate)
  ) {
    const migrated = migrateLegacyTemplates(parsed.templates);
    saveFixedTemplates(migrated, storage);
    return migrated;
  }

  throw new FixedTemplateStorageError(
    "O formato dos modelos fixos salvos não é compatível. Os dados foram preservados.",
  );
}

export function saveFixedTemplates(
  templates: readonly FixedEntryTemplate[],
  storage: KeyValueStorage,
): void {
  if (!templates.every(isFixedEntryTemplate)) {
    throw new FixedTemplateStorageError(
      "Não foi possível salvar: há um modelo fixo com dados inválidos.",
    );
  }

  const document: StoredFixedTemplates = {
    schemaVersion: 2,
    templates,
  };

  try {
    storage.setItem(fixedTemplateStorageKey, JSON.stringify(document));
  } catch (cause) {
    throw new FixedTemplateStorageError(
      "Não foi possível salvar o modelo fixo neste navegador. Confira o espaço disponível e tente novamente.",
      { cause },
    );
  }
}
