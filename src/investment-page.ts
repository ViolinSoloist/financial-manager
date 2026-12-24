import {
  accumulatedEarningsCents,
  formatAnnualRateBasisPoints,
  parseAnnualRateBasisPoints,
  returnBasisPoints,
  summarizeInvestments,
} from "./domain/investments";
import { formatMoney, moneyFromCents, parseBrlMoney } from "./domain/money";
import type { FinancialAsset, LocalDate } from "./domain/model";
import { financialDataChangedEvent, notifyFinancialDataChanged } from "./financial-data-events";
import {
  InvestmentStorageError,
  investmentStorageKey,
  loadInvestments,
  saveInvestments,
} from "./storage/investment-repository";
import type { KeyValueStorage } from "./storage/transaction-repository";

function requiredElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) {
    throw new Error(`Elemento obrigatório não encontrado: ${selector}`);
  }
  return element;
}

function localToday(): LocalDate {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function dateLabel(date: LocalDate): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
    .format(new Date(Date.UTC(year, month - 1, day)))
    .replace(/\./g, "");
}

function signedMoney(value: number): string {
  const formatted = formatMoney(moneyFromCents(Math.abs(value)));
  return value > 0 ? `+ ${formatted}` : value < 0 ? `− ${formatted}` : formatted;
}

function returnPercent(value: number): string {
  return `${new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value / 100)}% acumulado`;
}

function makeButton(
  label: string,
  className: string,
  accessibleName: string,
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = label;
  button.setAttribute("aria-label", accessibleName);
  return button;
}

export function initializeInvestmentPage(
  storage: KeyValueStorage = window.localStorage,
): void {
  const dialog = requiredElement<HTMLDialogElement>("#asset-dialog");
  const form = requiredElement<HTMLFormElement>("#asset-form");
  const kindInput = requiredElement<HTMLSelectElement>("#asset-kind");
  const nameInput = requiredElement<HTMLInputElement>("#asset-name");
  const institutionInput =
    requiredElement<HTMLInputElement>("#asset-institution");
  const principalInput =
    requiredElement<HTMLInputElement>("#asset-principal");
  const currentValueInput =
    requiredElement<HTMLInputElement>("#asset-current-value");
  const updatedOnInput =
    requiredElement<HTMLInputElement>("#asset-updated-on");
  const annualRateInput =
    requiredElement<HTMLInputElement>("#asset-annual-rate");
  const restrictedInput =
    requiredElement<HTMLInputElement>("#asset-restricted");
  const restrictedField =
    requiredElement<HTMLElement>("#asset-restricted-field");
  const dialogTitle =
    requiredElement<HTMLElement>("#asset-dialog-title");
  const formError = requiredElement<HTMLElement>("#asset-form-error");
  const storageError = requiredElement<HTMLElement>("#asset-data-error");
  const feedback = requiredElement<HTMLElement>("#asset-feedback");
  const reserveTotal = requiredElement<HTMLElement>("#asset-reserve-total");
  const restrictedTotal =
    requiredElement<HTMLElement>("#asset-restricted-total");
  const principalTotal =
    requiredElement<HTMLElement>("#asset-invested-principal");
  const currentTotal =
    requiredElement<HTMLElement>("#asset-invested-current");
  const yieldTotal =
    requiredElement<HTMLElement>("#asset-investment-yield");
  const reserveList = requiredElement<HTMLElement>("#reserve-list");
  const reserveEmpty = requiredElement<HTMLElement>("#reserve-empty");
  const investmentList = requiredElement<HTMLElement>("#investment-list");
  const investmentEmpty =
    requiredElement<HTMLElement>("#investment-empty");
  const addButton = requiredElement<HTMLButtonElement>("#asset-add");

  let assets: FinancialAsset[] = [];
  let assetsAvailable = true;
  let editingId: string | null = null;

  function clearError(): void {
    formError.textContent = "";
    formError.hidden = true;
  }

  function updateConditionalFields(): void {
    const isReserve = kindInput.value === "reserve";
    restrictedField.hidden = !isReserve;
    restrictedInput.disabled = !isReserve;
    if (!isReserve) {
      restrictedInput.checked = false;
    }
  }

  function refreshData(): void {
    try {
      assets = loadInvestments(storage);
      assetsAvailable = true;
      storageError.textContent = "";
      storageError.hidden = true;
    } catch (error) {
      if (error instanceof InvestmentStorageError) {
        storageError.textContent = error.message;
        storageError.hidden = false;
        assetsAvailable = false;
      } else if (error instanceof DOMException) {
        storageError.textContent =
          "O navegador não permitiu acessar os valores salvos.";
        storageError.hidden = false;
        assetsAvailable = false;
      } else {
        throw error;
      }
    }
    render();
  }

  function renderAsset(asset: FinancialAsset): HTMLElement {
    const card = document.createElement("article");
    card.className = `asset-card ${asset.kind}`;
    const details = document.createElement("div");
    details.className = "asset-card-copy";
    const name = document.createElement("h3");
    name.textContent = asset.name;
    const institution = document.createElement("p");
    institution.textContent = asset.institution;
    const tags = document.createElement("div");
    tags.className = "asset-tags";
    const updated = document.createElement("span");
    updated.textContent = `Saldo de ${dateLabel(asset.updatedOn)}`;
    tags.append(updated);
    if (asset.kind === "reserve") {
      const restricted = document.createElement("span");
      restricted.className = `asset-tag ${asset.restricted ? "restricted" : ""}`;
      restricted.textContent = asset.restricted
        ? "Protegida para emergências"
        : "Disponível";
      tags.append(restricted);
    }
    if (asset.annualRateBasisPoints !== null) {
      const rate = document.createElement("span");
      rate.className = "asset-tag";
      rate.textContent = formatAnnualRateBasisPoints(
        asset.annualRateBasisPoints,
      );
      tags.append(rate);
    }
    details.append(name, institution, tags);

    const values = document.createElement("div");
    values.className = "asset-card-values";
    const current = document.createElement("strong");
    current.className = "asset-current-value";
    current.textContent = formatMoney(asset.currentValueCents);
    const principal = document.createElement("span");
    principal.textContent = `Principal: ${formatMoney(asset.principalCents)}`;
    const earningsCents = accumulatedEarningsCents(asset);
    const earnings = document.createElement("span");
    earnings.className =
      earningsCents > 0 ? "asset-return positive" : earningsCents < 0 ? "asset-return negative" : "asset-return";
    earnings.textContent = `Rendimento acumulado: ${signedMoney(earningsCents)}`;
    const percentage = document.createElement("small");
    percentage.textContent = returnPercent(
      returnBasisPoints(asset.principalCents, earningsCents),
    );
    values.append(current, principal, earnings, percentage);

    const actions = document.createElement("div");
    actions.className = "asset-actions";
    const edit = makeButton("Editar", "entry-action", `Editar ${asset.name}`);
    edit.addEventListener("click", () => openForm(asset));
    const remove = makeButton(
      "Remover",
      "entry-action remove-action",
      `Remover ${asset.name}`,
    );
    remove.addEventListener("click", () => {
      if (!window.confirm(`Remover ${asset.name} de ${asset.institution}?`)) {
        return;
      }
      commit(
        assets.filter((currentAsset) => currentAsset.id !== asset.id),
        "Valor removido.",
      );
    });
    actions.append(edit, remove);
    card.append(details, values, actions);
    return card;
  }

  function render(): void {
    const reserveAssets = assets.filter((asset) => asset.kind === "reserve");
    const investmentAssets = assets.filter(
      (asset) => asset.kind === "investment",
    );
    const summary = summarizeInvestments(assets);
    reserveTotal.textContent = assetsAvailable
      ? formatMoney(summary.reserveValueCents)
      : "—";
    restrictedTotal.textContent = assetsAvailable
      ? `Parte restrita: ${formatMoney(summary.restrictedReserveCents)}`
      : "Dados indisponíveis";
    principalTotal.textContent = assetsAvailable
      ? formatMoney(summary.investmentPrincipalCents)
      : "—";
    currentTotal.textContent = assetsAvailable
      ? formatMoney(summary.investmentValueCents)
      : "—";
    yieldTotal.textContent =
      assetsAvailable && investmentAssets.length > 0
        ? signedMoney(summary.investmentEarningsCents)
        : "—";
    reserveList.replaceChildren(...reserveAssets.map(renderAsset));
    investmentList.replaceChildren(...investmentAssets.map(renderAsset));
    reserveList.hidden = reserveAssets.length === 0 || !assetsAvailable;
    reserveEmpty.hidden = reserveAssets.length > 0 || !assetsAvailable;
    investmentList.hidden =
      investmentAssets.length === 0 || !assetsAvailable;
    investmentEmpty.hidden =
      investmentAssets.length > 0 || !assetsAvailable;
  }

  function openForm(asset?: FinancialAsset): void {
    if (!assetsAvailable) {
      return;
    }
    form.reset();
    clearError();
    editingId = asset?.id ?? null;
    kindInput.value = asset?.kind ?? "reserve";
    nameInput.value = asset?.name ?? "";
    institutionInput.value = asset?.institution ?? "";
    principalInput.value = asset
      ? `${Math.floor(asset.principalCents / 100)},${String(asset.principalCents % 100).padStart(2, "0")}`
      : "";
    currentValueInput.value = asset
      ? `${Math.floor(asset.currentValueCents / 100)},${String(asset.currentValueCents % 100).padStart(2, "0")}`
      : "";
    updatedOnInput.value = asset?.updatedOn ?? localToday();
    annualRateInput.value =
      asset?.annualRateBasisPoints === null ||
      asset?.annualRateBasisPoints === undefined
        ? ""
        : (asset.annualRateBasisPoints / 100).toFixed(2).replace(".", ",");
    restrictedInput.checked =
      asset?.kind === "reserve" ? asset.restricted : false;
    dialogTitle.textContent = asset ? "Editar valor" : "Cadastrar valor";
    updateConditionalFields();
    dialog.showModal();
    nameInput.focus();
  }

  function commit(nextAssets: FinancialAsset[], message: string): void {
    try {
      saveInvestments(nextAssets, storage);
    } catch (error) {
      if (error instanceof InvestmentStorageError) {
        formError.textContent = error.message;
        formError.hidden = false;
        return;
      }
      if (error instanceof DOMException) {
        storageError.textContent =
          "O navegador não permitiu salvar os valores.";
        storageError.hidden = false;
        return;
      }
      throw error;
    }
    assets = nextAssets;
    feedback.textContent = message;
    feedback.hidden = false;
    render();
    notifyFinancialDataChanged();
  }

  form.addEventListener("input", clearError);
  kindInput.addEventListener("change", updateConditionalFields);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    clearError();
    const principal = parseBrlMoney(principalInput.value);
    const currentValue = parseBrlMoney(currentValueInput.value);
    const rateText = annualRateInput.value.trim();
    const annualRate = parseAnnualRateBasisPoints(rateText);
    const name = nameInput.value.trim();
    const institution = institutionInput.value.trim();
    const updatedOn = updatedOnInput.value;
    if (!name || !institution) {
      formError.textContent = "Informe o nome e a instituição.";
      formError.hidden = false;
      return;
    }
    if (principal === null || principal <= 0) {
      formError.textContent = "Informe um principal maior que zero.";
      formError.hidden = false;
      return;
    }
    if (currentValue === null || currentValue < 0) {
      formError.textContent = "Informe um valor atual válido.";
      formError.hidden = false;
      return;
    }
    if (rateText && annualRate === null) {
      formError.textContent =
        "Informe uma taxa anual válida, com até duas casas decimais.";
      formError.hidden = false;
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(updatedOn)) {
      formError.textContent = "Informe a data deste saldo.";
      formError.hidden = false;
      return;
    }
    const date = new Date(`${updatedOn}T00:00:00.000Z`);
    if (
      !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== updatedOn
    ) {
      formError.textContent = "Informe uma data válida.";
      formError.hidden = false;
      return;
    }
    if (kindInput.value !== "reserve" && kindInput.value !== "investment") {
      formError.textContent = "Selecione um tipo válido.";
      formError.hidden = false;
      return;
    }

    const base = {
      id: editingId ?? crypto.randomUUID(),
      name,
      institution,
      principalCents: principal,
      currentValueCents: currentValue,
      annualRateBasisPoints: annualRate,
      updatedOn,
    };
    const nextAsset: FinancialAsset =
      kindInput.value === "reserve"
        ? {
            ...base,
            kind: "reserve",
            restricted: restrictedInput.checked,
          }
        : {
            ...base,
            kind: "investment",
          };
    const nextAssets = editingId
      ? assets.map((asset) => (asset.id === editingId ? nextAsset : asset))
      : [...assets, nextAsset];
    commit(nextAssets, editingId ? "Valor atualizado." : "Valor cadastrado.");
    if (!formError.hidden) {
      return;
    }
    dialog.close();
  });

  addButton.addEventListener("click", () => openForm());
  for (const button of document.querySelectorAll<HTMLElement>(
    "[data-close-asset-dialog]",
  )) {
    button.addEventListener("click", () => dialog.close());
  }
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) {
      dialog.close();
    }
  });
  window.addEventListener(financialDataChangedEvent, refreshData);
  window.addEventListener("storage", (event) => {
    if (event.key === investmentStorageKey) {
      refreshData();
    }
  });
  window.addEventListener("focus", refreshData);
  refreshData();
}
