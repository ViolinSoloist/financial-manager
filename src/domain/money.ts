declare const moneyCentsBrand: unique symbol;

export type MoneyCents = number & {
  readonly [moneyCentsBrand]: "MoneyCents";
};

const brlFormatter = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

export function moneyFromCents(cents: number): MoneyCents {
  if (!Number.isSafeInteger(cents)) {
    throw new RangeError("O valor em centavos deve ser um inteiro seguro.");
  }

  return cents as MoneyCents;
}

export function addMoney(...values: readonly MoneyCents[]): MoneyCents {
  return moneyFromCents(values.reduce((total, value) => total + value, 0));
}

export function subtractMoney(
  minuend: MoneyCents,
  subtrahend: MoneyCents,
): MoneyCents {
  return moneyFromCents(minuend - subtrahend);
}

export function formatMoney(value: MoneyCents): string {
  return brlFormatter.format(value / 100);
}

export function parseBrlMoney(value: string): MoneyCents | null {
  const normalized = value
    .trim()
    .replace(/^R\$\s*/i, "")
    .replace(/\s/g, "");

  if (!/^(?:(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?|,\d{1,2})$/.test(normalized)) {
    return null;
  }

  const [wholeValue = "", fractionalValue = ""] = normalized
    .replace(/\./g, "")
    .split(",");
  const cents =
    Number(wholeValue || "0") * 100 +
    Number(fractionalValue.padEnd(2, "0"));

  if (!Number.isSafeInteger(cents)) {
    return null;
  }

  return moneyFromCents(cents);
}
