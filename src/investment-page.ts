import {
  accumulatedEarningsCents,
  formatAnnualRateBasisPoints,
  parseAnnualRateBasisPoints,
  returnBasisPoints,
  summarizeInvestments,
} from "./domain/investments";
import { formatMoney, moneyFromCents, parseBrlMoney } from "./domain/money";
import type { FinancialAsset, LocalDate } from "./domain/model";
import {
  financialDataChangedEvent,
  notifyFinancialDataChanged,
} from "./financial-data-events";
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

function createChevronRightSvg(): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M9 18l6-6-6-6");
  svg.append(path);
  return svg;
}

function setupStickyColumns(
  first: HTMLElement,
  second: HTMLElement,
): () => void {
  const scrollContainer =
    first.closest<HTMLElement>(".scroll-content") ??
    document.querySelector<HTMLElement>(".scroll-content");
  const edgeGap = 20;

  function update(): void {
    const viewportHeight = scrollContainer?.clientHeight || window.innerHeight;
    const firstHeight = first.offsetHeight;
    const secondHeight = second.offsetHeight;

    if (firstHeight === 0 || secondHeight === 0 || viewportHeight === 0) {
      first.classList.remove("is-sticky-column");
      second.classList.remove("is-sticky-column");
      first.style.removeProperty("--sticky-column-top");
      second.style.removeProperty("--sticky-column-top");
      return;
    }

    const tolerance = 2;
    let shorter: HTMLElement | null = null;
    let taller: HTMLElement | null = null;

    if (firstHeight < secondHeight - tolerance) {
      shorter = first;
      taller = second;
    } else if (secondHeight < firstHeight - tolerance) {
      shorter = second;
      taller = first;
    }

    if (!shorter || !taller) {
      first.classList.remove("is-sticky-column");
      second.classList.remove("is-sticky-column");
      first.style.removeProperty("--sticky-column-top");
      second.style.removeProperty("--sticky-column-top");
      return;
    }

    taller.classList.remove("is-sticky-column");
    taller.style.removeProperty("--sticky-column-top");

    const shorterHeight = shorter.offsetHeight;
    const topOffset =
      shorterHeight + edgeGap * 2 <= viewportHeight
        ? edgeGap
        : viewportHeight - shorterHeight - edgeGap;

    shorter.style.setProperty(
      "--sticky-column-top",
      `${Math.round(topOffset)}px`,
    );
    shorter.classList.add("is-sticky-column");
  }

  if (typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver(update);
    observer.observe(first);
    observer.observe(second);
    if (scrollContainer) {
      observer.observe(scrollContainer);
    }
  }
  window.addEventListener("resize", update);
  update();
  return update;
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
  const dialogEyebrow = requiredElement<HTMLElement>("#asset-dialog-eyebrow");
  const dialogTitle = requiredElement<HTMLElement>("#asset-dialog-title");
  const submitButton = requiredElement<HTMLButtonElement>("#asset-submit");
  const deleteConfirm = requiredElement<HTMLElement>("#asset-delete-confirm");
  const deleteConfirmText = requiredElement<HTMLElement>(
    "#asset-delete-confirm-text",
  );
  const deleteCancelButton = requiredElement<HTMLButtonElement>(
    "#asset-delete-cancel",
  );
  const deleteConfirmButton = requiredElement<HTMLButtonElement>(
    "#asset-delete-confirm-btn",
  );
  const deleteTriggerButton = requiredElement<HTMLButtonElement>(
    "#asset-delete-trigger",
  );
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
  const reserveGroup = requiredElement<HTMLElement>(
    "#assets .asset-group.reserve-group",
  );
  const investmentGroup = requiredElement<HTMLElement>(
    "#assets .asset-group.investment-group",
  );
  const reserveList = requiredElement<HTMLElement>("#reserve-list");
  const reserveEmpty = requiredElement<HTMLElement>("#reserve-empty");
  const investmentList = requiredElement<HTMLElement>("#investment-list");
  const investmentEmpty = requiredElement<HTMLElement>("#investment-empty");
  const addButton = requiredElement<HTMLButtonElement>("#asset-add");

  let assets: FinancialAsset[] = [];
  let assetsAvailable = true;
  let editingId: string | null = null;

  const updateStickyColumns = setupStickyColumns(reserveGroup, investmentGroup);

  let closeTimer: number | null = null;
  let onCloseAnimationEnd: ((event: AnimationEvent) => void) | null = null;
  let heightAnimation: Animation | null = null;

  function cancelPendingClose(): void {
    if (closeTimer !== null) {
      window.clearTimeout(closeTimer);
      closeTimer = null;
    }
    if (onCloseAnimationEnd) {
      dialog.removeEventListener("animationend", onCloseAnimationEnd);
      onCloseAnimationEnd = null;
    }
    dialog.classList.remove("is-closing");
  }

  function cancelHeightAnimation(): void {
    if (heightAnimation) {
      const active = heightAnimation;
      heightAnimation = null;
      active.cancel();
    }
    dialog.classList.remove("is-resizing");
  }

  function animateDialogResize<T>(applyChanges: () => T): T {
    if (
      !dialog.open ||
      dialog.classList.contains("is-closing") ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      cancelHeightAnimation();
      return applyChanges();
    }

    const startHeight = dialog.offsetHeight;
    cancelHeightAnimation();
    const result = applyChanges();
    const endHeight = dialog.offsetHeight;

    if (Math.abs(startHeight - endHeight) >= 1) {
      dialog.classList.add("is-resizing");
      const animation = dialog.animate(
        [{ height: `${startHeight}px` }, { height: `${endHeight}px` }],
        {
          duration: 280,
          easing: "cubic-bezier(0.2, 0.75, 0.25, 1)",
        },
      );
      heightAnimation = animation;

      const cleanup = (): void => {
        if (heightAnimation === animation) {
          heightAnimation = null;
          dialog.classList.remove("is-resizing");
        }
      };
      animation.addEventListener("finish", cleanup);
      animation.addEventListener("cancel", cleanup);
    }

    return result;
  }

  function closeDialog(): void {
    if (!dialog.open || dialog.classList.contains("is-closing")) {
      return;
    }
    cancelHeightAnimation();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      dialog.close();
      return;
    }
    dialog.classList.add("is-closing");

    const finish = (): void => {
      if (dialog.open) {
        dialog.close();
      }
      cancelPendingClose();
    };

    onCloseAnimationEnd = (event: AnimationEvent) => {
      if (
        event.target === dialog &&
        event.animationName === "budget-dialog-close"
      ) {
        finish();
      }
    };
    dialog.addEventListener("animationend", onCloseAnimationEnd);
    closeTimer = window.setTimeout(finish, 260);
  }

  function clearError(): void {
    formError.textContent = "";
    formError.hidden = true;
  }

  function resetDeleteConfirmation(): void {
    deleteConfirm.hidden = true;
    deleteTriggerButton.disabled = false;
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
    const card = document.createElement("button");
    card.type = "button";
    card.className = `asset-card ${asset.kind}`;
    card.setAttribute(
      "aria-label",
      `Editar ${asset.name} (${asset.institution}): ${formatMoney(asset.currentValueCents)}`,
    );

    const details = document.createElement("span");
    details.className = "asset-card-copy";
    const name = document.createElement("span");
    name.className = "asset-card-title";
    name.textContent = asset.name;
    const institution = document.createElement("span");
    institution.className = "asset-card-institution";
    institution.textContent = asset.institution;
    const tags = document.createElement("span");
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

    const values = document.createElement("span");
    values.className = "asset-card-values";
    const current = document.createElement("strong");
    current.className = "asset-current-value";
    current.textContent = formatMoney(asset.currentValueCents);
    const principal = document.createElement("span");
    principal.textContent = `Principal: ${formatMoney(asset.principalCents)}`;
    const earningsCents = accumulatedEarningsCents(asset);
    const earnings = document.createElement("span");
    earnings.className =
      earningsCents > 0
        ? "asset-return positive"
        : earningsCents < 0
          ? "asset-return negative"
          : "asset-return";
    earnings.textContent = `Rendimento acumulado: ${signedMoney(earningsCents)}`;
    const percentage = document.createElement("small");
    percentage.textContent = returnPercent(
      returnBasisPoints(asset.principalCents, earningsCents),
    );
    values.append(current, principal, earnings, percentage);

    const foot = document.createElement("span");
    foot.className = "asset-card-foot";
    const editHint = document.createElement("span");
    editHint.className = "asset-card-edit-hint";
    editHint.setAttribute("aria-hidden", "true");
    editHint.textContent = "Editar";
    editHint.append(createChevronRightSvg());
    foot.append(editHint);

    card.append(details, values, foot);
    card.addEventListener("click", () => openForm(asset));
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
    investmentList.hidden = investmentAssets.length === 0 || !assetsAvailable;
    investmentEmpty.hidden = investmentAssets.length > 0 || !assetsAvailable;
    updateStickyColumns();
  }

  function openForm(asset?: FinancialAsset): void {
    if (!assetsAvailable) {
      return;
    }
    form.reset();
    clearError();
    resetDeleteConfirmation();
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

    dialogEyebrow.textContent = asset
      ? "Editar patrimônio"
      : "Patrimônio financeiro";
    dialogTitle.textContent = asset ? "Editar valor" : "Cadastrar valor";
    submitButton.textContent = asset ? "Salvar alterações" : "Salvar valor";
    deleteTriggerButton.hidden = editingId === null;

    cancelPendingClose();
    cancelHeightAnimation();
    updateConditionalFields();

    if (!dialog.open) {
      dialog.showModal();
    }
    nameInput.focus({ preventScroll: true });
  }

  function commit(nextAssets: FinancialAsset[], message: string): boolean {
    try {
      saveInvestments(nextAssets, storage);
    } catch (error) {
      if (error instanceof InvestmentStorageError) {
        animateDialogResize(() => {
          formError.textContent = error.message;
          formError.hidden = false;
        });
        return false;
      }
      if (error instanceof DOMException) {
        storageError.textContent =
          "O navegador não permitiu salvar os valores.";
        storageError.hidden = false;
        return false;
      }
      throw error;
    }
    assets = nextAssets;
    feedback.textContent = message;
    feedback.hidden = false;
    render();
    notifyFinancialDataChanged();
    return true;
  }

  function readAsset(): FinancialAsset | null {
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
      return null;
    }
    if (principal === null || principal <= 0) {
      formError.textContent = "Informe um principal maior que zero.";
      formError.hidden = false;
      return null;
    }
    if (currentValue === null || currentValue < 0) {
      formError.textContent = "Informe um valor atual válido.";
      formError.hidden = false;
      return null;
    }
    if (rateText && annualRate === null) {
      formError.textContent =
        "Informe uma taxa anual válida, com até duas casas decimais.";
      formError.hidden = false;
      return null;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(updatedOn)) {
      formError.textContent = "Informe a data deste saldo.";
      formError.hidden = false;
      return null;
    }
    const date = new Date(`${updatedOn}T00:00:00.000Z`);
    if (
      !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== updatedOn
    ) {
      formError.textContent = "Informe uma data válida.";
      formError.hidden = false;
      return null;
    }
    if (kindInput.value !== "reserve" && kindInput.value !== "investment") {
      formError.textContent = "Selecione um tipo válido.";
      formError.hidden = false;
      return null;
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
    return kindInput.value === "reserve"
      ? {
          ...base,
          kind: "reserve",
          restricted: restrictedInput.checked,
        }
      : {
          ...base,
          kind: "investment",
        };
  }

  form.addEventListener("input", () => {
    if (!formError.hidden || !deleteConfirm.hidden) {
      animateDialogResize(() => {
        clearError();
        resetDeleteConfirmation();
      });
    }
  });
  kindInput.addEventListener("change", () => {
    animateDialogResize(() => {
      clearError();
      updateConditionalFields();
    });
  });

  deleteTriggerButton.addEventListener("click", () => {
    if (!editingId) {
      return;
    }
    const current = assets.find((asset) => asset.id === editingId);
    if (!current) {
      return;
    }
    animateDialogResize(() => {
      clearError();
      deleteConfirmText.textContent = `Remover ${current.name} de ${current.institution}?`;
      deleteConfirm.hidden = false;
      deleteTriggerButton.disabled = true;
    });
    deleteCancelButton.focus({ preventScroll: true });
  });

  deleteCancelButton.addEventListener("click", () => {
    animateDialogResize(resetDeleteConfirmation);
    deleteTriggerButton.focus({ preventScroll: true });
  });

  deleteConfirmButton.addEventListener("click", () => {
    if (!editingId || dialog.classList.contains("is-closing")) {
      return;
    }
    const targetId = editingId;
    if (
      commit(
        assets.filter((currentAsset) => currentAsset.id !== targetId),
        "Valor removido.",
      )
    ) {
      closeDialog();
    }
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (dialog.classList.contains("is-closing")) {
      return;
    }
    const nextAsset = animateDialogResize(() => {
      resetDeleteConfirmation();
      clearError();
      return readAsset();
    });
    if (!nextAsset) {
      return;
    }

    const nextAssets = editingId
      ? assets.map((asset) => (asset.id === editingId ? nextAsset : asset))
      : [...assets, nextAsset];
    if (
      commit(nextAssets, editingId ? "Valor atualizado." : "Valor cadastrado.")
    ) {
      closeDialog();
    }
  });

  addButton.addEventListener("click", () => openForm());
  for (const button of document.querySelectorAll<HTMLElement>(
    "[data-close-asset-dialog]",
  )) {
    button.addEventListener("click", () => closeDialog());
  }
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) {
      closeDialog();
    }
  });
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeDialog();
  });
  dialog.addEventListener("close", () => {
    cancelPendingClose();
    cancelHeightAnimation();
    resetDeleteConfirmation();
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