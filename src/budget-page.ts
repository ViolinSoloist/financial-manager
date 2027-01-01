import {
  budgetProgress,
  isLocalMonth,
  unbudgetedExpenseTotals,
} from "./domain/budgets";
import {
  monthlyReportingEntriesAsFinancialEntries,
  selectReportingEntries,
} from "./domain/credit-cards";
import { categoryName, transactionCategories } from "./domain/categories";
import { formatMoney, moneyFromCents, parseBrlMoney } from "./domain/money";
import type {
  FinancialEntry,
  LocalDate,
  ReportingBasis,
} from "./domain/model";
import type { MonthlyBudget } from "./domain/budgets";
import {
  financialDataChangedEvent,
  notifyFinancialDataChanged,
} from "./financial-data-events";
import {
  BudgetStorageError,
  budgetStorageKey,
  loadBudgets,
  saveBudgets,
} from "./storage/budget-repository";
import {
  loadTransactions,
  TransactionStorageError,
} from "./storage/transaction-repository";
import type { KeyValueStorage } from "./storage/transaction-repository";
import {
  CreditLedgerStorageError,
  creditLedgerStorageKey,
  loadCreditLedger,
} from "./storage/credit-ledger-repository";
import type { CreditLedgerData } from "./storage/credit-ledger-repository";
import {
  loadReportingBasis,
  ReportingBasisStorageError,
  reportingBasisStorageKey,
} from "./storage/reporting-basis-repository";

type DialogMode = "single" | "copy";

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

function monthName(month: string): string {
  const [year, monthNumber] = month.split("-").map(Number);
  const formatted = new Intl.DateTimeFormat("pt-BR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, monthNumber - 1, 1)));
  return formatted.replace(/\s+de\s+(\d{4})$/, ", $1");
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function shiftMonth(month: string, delta: number): string {
  const [year, monthNumber] = month.split("-").map(Number);
  const total = year * 12 + (monthNumber - 1) + delta;
  const nextYear = Math.floor(total / 12);
  const nextMonth = (total % 12) + 1;
  return `${nextYear}-${String(nextMonth).padStart(2, "0")}`;
}

function buildMonthRangeDesc(minMonth: string, maxMonth: string): string[] {
  const result: string[] = [];
  let cursor = maxMonth;
  while (cursor >= minMonth) {
    result.push(cursor);
    cursor = shiftMonth(cursor, -1);
  }
  return result;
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

export function initializeBudgetPage(
  storage: KeyValueStorage = window.localStorage,
): void {
  const monthSelect = requiredElement<HTMLSelectElement>("#budget-period");
  const prevMonthButton =
    requiredElement<HTMLButtonElement>("#budget-month-prev");
  const nextMonthButton =
    requiredElement<HTMLButtonElement>("#budget-month-next");
  const addButton = requiredElement<HTMLButtonElement>("#budget-add");
  const emptyAddButton =
    requiredElement<HTMLButtonElement>("#budget-empty-add");

  const dialog = requiredElement<HTMLDialogElement>("#budget-dialog");
  const dialogEyebrow = requiredElement<HTMLElement>("#budget-dialog-eyebrow");
  const dialogTitle = requiredElement<HTMLElement>("#budget-dialog-title");
  const form = requiredElement<HTMLFormElement>("#budget-form");
  const modeToggle = requiredElement<HTMLElement>("#budget-mode-toggle");
  const modeButtons = Array.from(
    modeToggle.querySelectorAll<HTMLButtonElement>("[data-budget-mode]"),
  );

  const singleFields = requiredElement<HTMLFieldSetElement>(
    "#budget-single-fields",
  );
  const categoryInput =
    requiredElement<HTMLSelectElement>("#budget-category");
  const amountInput = requiredElement<HTMLInputElement>("#budget-limit");
  const formMonthSelect =
    requiredElement<HTMLSelectElement>("#budget-form-month");
  const formMonthPrev = requiredElement<HTMLButtonElement>(
    "#budget-form-month-prev",
  );
  const formMonthNext = requiredElement<HTMLButtonElement>(
    "#budget-form-month-next",
  );

  const copyFields = requiredElement<HTMLFieldSetElement>(
    "#budget-copy-fields",
  );
  const copySourceSelect = requiredElement<HTMLSelectElement>(
    "#budget-copy-source",
  );
  const copyTargetSelect = requiredElement<HTMLSelectElement>(
    "#budget-copy-target",
  );
  const copyTargetPrev = requiredElement<HTMLButtonElement>(
    "#budget-copy-target-prev",
  );
  const copyTargetNext = requiredElement<HTMLButtonElement>(
    "#budget-copy-target-next",
  );
  const copyPreview = requiredElement<HTMLElement>("#budget-copy-preview");

  const formNote = requiredElement<HTMLElement>("#budget-form-note");
  const formError = requiredElement<HTMLElement>("#budget-form-error");
  const deleteConfirm = requiredElement<HTMLElement>("#budget-delete-confirm");
  const deleteConfirmText = requiredElement<HTMLElement>(
    "#budget-delete-confirm-text",
  );
  const deleteCancelButton = requiredElement<HTMLButtonElement>(
    "#budget-delete-cancel",
  );
  const deleteConfirmButton = requiredElement<HTMLButtonElement>(
    "#budget-delete-confirm-btn",
  );
  const deleteTriggerButton = requiredElement<HTMLButtonElement>(
    "#budget-delete-trigger",
  );
  const submitButton = requiredElement<HTMLButtonElement>("#budget-submit");

  const errorMessage = requiredElement<HTMLElement>("#budget-data-error");
  const feedback = requiredElement<HTMLElement>("#budget-feedback");
  const limitTotal = requiredElement<HTMLElement>("#budget-total-limit");
  const spentTotal = requiredElement<HTMLElement>("#budget-total-spent");
  const spentHeading =
    requiredElement<HTMLElement>("#budget-spent-heading");
  const spentNote = requiredElement<HTMLElement>("#budget-spent-note");
  const caption = requiredElement<HTMLElement>("#budget-period-caption");
  const list = requiredElement<HTMLElement>("#budget-list");
  const emptyState = requiredElement<HTMLElement>("#budget-empty");
  const unbudgetedList = requiredElement<HTMLElement>("#budget-unbudgeted");
  const unbudgetedEmpty =
    requiredElement<HTMLElement>("#budget-unbudgeted-empty");
  const unbudgetedHeading =
    requiredElement<HTMLElement>("#budget-unbudgeted-heading");

  let budgets: MonthlyBudget[] = [];
  let entries: FinancialEntry[] = [];
  let creditLedger: CreditLedgerData = {
    cards: [],
    purchases: [],
    installments: [],
    payments: [],
  };
  let reportingBasis: ReportingBasis = "cash";
  let selectedMonth = localToday().slice(0, 7);
  let editingId: string | null = null;
  let dialogMode: DialogMode = "single";
  let budgetsAvailable = true;
  let transactionsAvailable = true;
  let creditLedgerAvailable = true;
  let reportingBasisAvailable = true;

  function reportingAvailable(): boolean {
    return (
      transactionsAvailable &&
      creditLedgerAvailable &&
      reportingBasisAvailable
    );
  }

  function monthlyReportingEntries(): FinancialEntry[] {
    if (!reportingAvailable()) {
      return [];
    }
    return monthlyReportingEntriesAsFinancialEntries(
      selectReportingEntries(
        entries,
        creditLedger,
        reportingBasis,
        "monthly",
      ),
    );
  }

  // helpers de fechamento
  let closeTimer: number | null = null;
  let onCloseAnimationEnd: ((event: AnimationEvent) => void) | null = null;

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

  let heightAnimation: Animation | null = null;

  function cancelHeightAnimation(): void {
    if (heightAnimation) {
      const active = heightAnimation;
      heightAnimation = null;
      active.cancel();
    }
    dialog.classList.remove("is-resizing");
  }

  function animateDialogResize(applyChanges: () => void): void {
    if (
      !dialog.open ||
      dialog.classList.contains("is-closing") ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      cancelHeightAnimation();
      applyChanges();
      return;
    }

    const startHeight = dialog.offsetHeight;
    cancelHeightAnimation();
    applyChanges();
    const endHeight = dialog.offsetHeight;

    if (Math.abs(startHeight - endHeight) < 1) {
      return;
    }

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

  function syncCategoryOptions(selectedId = categoryInput.value): void {
    const prompt = document.createElement("option");
    prompt.value = "";
    prompt.textContent = "Selecione uma categoria";
    const options = transactionCategories.expense.map((category) => {
      const option = document.createElement("option");
      option.value = category.id;
      option.textContent = category.label;
      return option;
    });
    if (
      selectedId &&
      !transactionCategories.expense.some(
        (category) => category.id === selectedId,
      )
    ) {
      const unavailable = document.createElement("option");
      unavailable.value = selectedId;
      unavailable.textContent =
        categoryName(selectedId) ?? "Categoria indisponível";
      options.push(unavailable);
    }
    categoryInput.replaceChildren(prompt, ...options);
    categoryInput.value = selectedId;
  }

  function clearError(): void {
    formError.textContent = "";
    formError.hidden = true;
  }

  function resetDeleteConfirmation(): void {
    deleteConfirm.hidden = true;
    deleteTriggerButton.disabled = false;
  }

  function existingBudgetMonthsDesc(): string[] {
    const months = new Set(budgets.map((budget) => budget.month));
    return [...months].sort((a, b) => b.localeCompare(a));
  }

  function availableMonths(): string[] {
    const months = new Set([
      ...existingBudgetMonthsDesc(),
      ...monthlyReportingEntries().map((entry) => entry.date.slice(0, 7)),
    ]);
    if (months.size === 0) {
      months.add(localToday().slice(0, 7));
    }
    return [...months].sort((first, second) => second.localeCompare(first));
  }

  function planningMonthOptions(extraMonths: string[] = []): string[] {
    const todayMonth = localToday().slice(0, 7);
    const known = [
      todayMonth,
      selectedMonth,
      ...budgets.map((budget) => budget.month),
      ...extraMonths,
    ].filter(isLocalMonth);
    let minMonth = shiftMonth(todayMonth, -12);
    let maxMonth = shiftMonth(todayMonth, 12);
    for (const month of known) {
      if (month < minMonth) minMonth = month;
      if (month > maxMonth) maxMonth = month;
    }
    return buildMonthRangeDesc(minMonth, maxMonth);
  }

  function populateMonthSelect(
    select: HTMLSelectElement,
    months: readonly string[],
    activeMonth: string,
    includeBudgetCount = false,
  ): void {
    const currentMonth = localToday().slice(0, 7);
    select.replaceChildren(
      ...months.map((month) => {
        const option = document.createElement("option");
        option.value = month;
        const base = capitalize(monthName(month));
        const suffixParts: string[] = [];
        if (month === currentMonth) {
          suffixParts.push("atual");
        }
        if (includeBudgetCount) {
          const count = budgets.filter((budget) => budget.month === month).length;
          suffixParts.push(`${count} ${count === 1 ? "categoria" : "categorias"}`);
        }
        option.textContent =
          suffixParts.length > 0 ? `${base} (${suffixParts.join(" · ")})` : base;
        return option;
      }),
    );
    select.value = activeMonth;
  }

  function syncStepperButtons(
    select: HTMLSelectElement,
    prevBtn: HTMLButtonElement,
    nextBtn: HTMLButtonElement,
  ): void {
    const index = select.selectedIndex;
    const total = select.options.length;
    // Lista em ordem decrescente: índice maior = mês anterior; índice 0 = mês mais recente
    prevBtn.disabled = total <= 1 || index >= total - 1;
    nextBtn.disabled = total <= 1 || index <= 0;
  }

  function stepSelectMonth(
    select: HTMLSelectElement,
    prevBtn: HTMLButtonElement,
    nextBtn: HTMLButtonElement,
    direction: "prev" | "next",
  ): void {
    const nextIndex =
      direction === "prev" ? select.selectedIndex + 1 : select.selectedIndex - 1;
    if (nextIndex < 0 || nextIndex >= select.options.length) {
      return;
    }
    select.selectedIndex = nextIndex;
    syncStepperButtons(select, prevBtn, nextBtn);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function syncMonthSelector(): string {
    const months = availableMonths();
    const currentMonth = localToday().slice(0, 7);
    if (!months.includes(selectedMonth)) {
      selectedMonth = months.includes(currentMonth) ? currentMonth : months[0];
    }

    populateMonthSelect(monthSelect, months, selectedMonth, false);
    monthSelect.disabled = months.length <= 1;
    syncStepperButtons(monthSelect, prevMonthButton, nextMonthButton);

    return selectedMonth;
  }

  function refreshData(): void {
    const errors: string[] = [];
    try {
      budgets = loadBudgets(storage);
      budgetsAvailable = true;
    } catch (error) {
      if (error instanceof BudgetStorageError) {
        errors.push(error.message);
        budgetsAvailable = false;
      } else if (error instanceof DOMException) {
        errors.push("O navegador não permitiu acessar os orçamentos salvos.");
        budgetsAvailable = false;
      } else {
        throw error;
      }
    }
    try {
      entries = loadTransactions(storage);
      transactionsAvailable = true;
    } catch (error) {
      if (error instanceof TransactionStorageError) {
        errors.push(error.message);
        transactionsAvailable = false;
      } else if (error instanceof DOMException) {
        errors.push("O navegador não permitiu acessar os lançamentos salvos.");
        transactionsAvailable = false;
      } else {
        throw error;
      }
    }
    try {
      creditLedger = loadCreditLedger(storage);
      creditLedgerAvailable = true;
    } catch (error) {
      creditLedgerAvailable = false;
      if (
        error instanceof CreditLedgerStorageError ||
        error instanceof DOMException
      ) {
        errors.push(
          error instanceof Error
            ? error.message
            : "Não foi possível acessar as compras de cartão salvas.",
        );
      } else {
        throw error;
      }
    }
    try {
      reportingBasis = loadReportingBasis(storage);
      reportingBasisAvailable = true;
    } catch (error) {
      reportingBasisAvailable = false;
      if (
        error instanceof ReportingBasisStorageError ||
        error instanceof DOMException
      ) {
        errors.push(
          error instanceof Error
            ? error.message
            : "Não foi possível acessar a base dos relatórios.",
        );
      } else {
        throw error;
      }
    }
    errorMessage.textContent = errors.join(" ");
    errorMessage.hidden = errors.length === 0;
    render();
  }

  function renderBudget(
    progress: ReturnType<typeof budgetProgress>[number],
  ): HTMLElement {
    const card = document.createElement("button");
    card.type = "button";
    card.className = `budget-card ${progress.state}`;
    card.setAttribute(
      "aria-label",
      `Editar orçamento de ${progress.categoryLabel}: ${formatMoney(progress.spentCents)} de ${formatMoney(progress.budget.limitCents)}`,
    );

    const heading = document.createElement("span");
    heading.className = "budget-card-heading";
    const title = document.createElement("strong");
    title.className = "budget-card-title";
    title.textContent = progress.categoryLabel;
    const state = document.createElement("span");
    state.className = `budget-state ${progress.state}`;
    state.textContent =
      progress.state === "exceeded"
        ? "Limite ultrapassado"
        : progress.state === "warning"
          ? "Atenção ao limite"
          : "Dentro do limite";
    heading.append(title, state);

    const amounts = document.createElement("span");
    amounts.className = "budget-card-amounts";
    const spent = document.createElement("strong");
    spent.textContent = formatMoney(progress.spentCents);
    const limit = document.createElement("span");
    limit.textContent = `de ${formatMoney(progress.budget.limitCents)}`;
    amounts.append(spent, limit);

    const track = document.createElement("span");
    track.className = "budget-progress-track";
    track.setAttribute("role", "progressbar");
    track.setAttribute(
      "aria-label",
      `Uso do orçamento de ${progress.categoryLabel}`,
    );
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", "100");
    track.setAttribute("aria-valuenow", String(progress.percentage));
    const fill = document.createElement("span");
    fill.className = "budget-progress-fill";
    fill.style.width = `${Math.min(progress.percentage, 100)}%`;
    track.append(fill);

    const details = document.createElement("span");
    details.className = "budget-card-details";
    const remaining = document.createElement("span");
    remaining.textContent =
      progress.overByCents > 0
        ? `Ultrapassou em ${formatMoney(progress.overByCents)}`
        : `Restam ${formatMoney(progress.remainingCents)}`;
    const percentage = document.createElement("strong");
    percentage.textContent = `${progress.percentage}%`;
    details.append(remaining, percentage);

    const foot = document.createElement("span");
    foot.className = "budget-card-foot";
    const editHint = document.createElement("span");
    editHint.className = "budget-card-edit-hint";
    editHint.setAttribute("aria-hidden", "true");
    editHint.textContent = "Editar";
    editHint.append(createChevronRightSvg());

    foot.append(editHint);
    card.append(heading, amounts, track, details, foot);
    card.addEventListener("click", () => openForm(progress.budget));
    return card;
  }

  function renderUnbudgeted(month: string): void {
    const available = reportingAvailable();
    const totals = unbudgetedExpenseTotals(
      budgets,
      monthlyReportingEntries(),
      month,
    );
    const ordered = [...totals].sort((first, second) => second[1] - first[1]);
    unbudgetedList.replaceChildren(
      ...ordered.map(([categoryId, amount]) => {
        const row = document.createElement("div");
        row.className = "budget-unbudgeted-row";
        const label = document.createElement("span");
        label.textContent = categoryName(categoryId) ?? "Outras despesas";
        const value = document.createElement("strong");
        value.textContent = formatMoney(amount);
        row.append(label, value);
        return row;
      }),
    );
    unbudgetedList.hidden = ordered.length === 0;
    unbudgetedEmpty.hidden = ordered.length > 0 || !available;
    unbudgetedEmpty.textContent = available
      ? reportingBasis === "accrual"
        ? "Nenhuma despesa por competência fora dos orçamentos neste mês."
        : "Nenhuma despesa paga fora dos orçamentos neste mês."
      : "Dados do relatório indisponíveis.";
    unbudgetedHeading.textContent =
      available && ordered.length === 0
        ? "Sem gastos fora dos orçamentos"
        : "Gastos sem orçamento";
  }

  function render(): void {
    const month = syncMonthSelector();
    if (!isLocalMonth(month)) {
      throw new Error("O mês selecionado para os orçamentos é inválido.");
    }
    const basisCaption =
      reportingBasis === "accrual"
        ? "Competência · parcelas no mês da fatura"
        : "Caixa · despesas no pagamento";
    caption.textContent = `Limites de ${monthName(month)} · base ${basisCaption}.`;
    spentHeading.textContent =
      reportingBasis === "accrual" ? "Gastos na competência" : "Gastos realizados";
    spentNote.textContent =
      reportingBasis === "accrual"
        ? "Parcelas agrupadas pelo mês da fatura"
        : "Despesas pagas, incluindo parcelas de faturas quitadas";
    const reportEntries = monthlyReportingEntries();
    const progress = budgetProgress(budgets, reportEntries, month);
    const totalLimit = budgets
      .filter((budget) => budget.month === month)
      .reduce(
      (total, budget) => total + budget.limitCents,
      0,
    );
    const totalSpent = progress.reduce(
      (total, item) => total + item.spentCents,
      0,
    );
    limitTotal.textContent = budgetsAvailable
      ? formatMoney(moneyFromCents(totalLimit))
      : "—";
    spentTotal.textContent = reportingAvailable()
      ? formatMoney(moneyFromCents(totalSpent))
      : "—";
    list.replaceChildren(...progress.map(renderBudget));
    list.hidden =
      progress.length === 0 || !budgetsAvailable || !reportingAvailable();
    emptyState.hidden =
      progress.length > 0 || !budgetsAvailable || !reportingAvailable();
    renderUnbudgeted(month);
  }

  function getCopyCandidates(): {
    sourceMonth: string;
    targetMonth: string;
    sourceBudgets: MonthlyBudget[];
    existingCategoryIds: Set<string>;
    toCopy: MonthlyBudget[];
  } {
    const sourceMonth = copySourceSelect.value;
    const targetMonth = copyTargetSelect.value;
    const sourceBudgets = budgets
      .filter((budget) => budget.month === sourceMonth)
      .sort((first, second) =>
        (categoryName(first.categoryId) ?? "").localeCompare(
          categoryName(second.categoryId) ?? "",
          "pt-BR",
        ),
      );
    const existingCategoryIds = new Set(
      budgets
        .filter((budget) => budget.month === targetMonth)
        .map((budget) => budget.categoryId),
    );
    const toCopy = sourceBudgets.filter(
      (budget) => !existingCategoryIds.has(budget.categoryId),
    );
    return {
      sourceMonth,
      targetMonth,
      sourceBudgets,
      existingCategoryIds,
      toCopy,
    };
  }

  function renderCopyPreview(): void {
    const existingMonths = existingBudgetMonthsDesc();
    if (existingMonths.length === 0) {
      copyPreview.replaceChildren();
      copyPreview.hidden = true;
      formNote.textContent =
        "Ainda não há orçamentos cadastrados em outros meses para copiar.";
      submitButton.textContent = "Copiar orçamentos";
      submitButton.disabled = true;
      return;
    }

    const {
      sourceMonth,
      targetMonth,
      sourceBudgets,
      existingCategoryIds,
      toCopy,
    } = getCopyCandidates();

    copyPreview.replaceChildren(
      ...sourceBudgets.map((budget) => {
        const row = document.createElement("div");
        const alreadyExists = existingCategoryIds.has(budget.categoryId);
        row.className = `budget-copy-row${alreadyExists ? " is-existing" : ""}`;

        const info = document.createElement("span");
        info.className = "budget-copy-row-name";
        info.textContent = categoryName(budget.categoryId) ?? "Categoria";

        const right = document.createElement("span");
        right.className = "budget-copy-row-right";

        if (alreadyExists) {
          const badge = document.createElement("small");
          badge.className = "budget-copy-badge";
          badge.textContent = "Já existe";
          right.append(badge);
        }

        const amount = document.createElement("strong");
        amount.textContent = formatMoney(budget.limitCents);
        right.append(amount);

        row.append(info, right);
        return row;
      }),
    );
    copyPreview.hidden = sourceBudgets.length === 0;

    if (sourceMonth === targetMonth) {
      formNote.textContent =
        "Escolha um mês de destino diferente do mês de origem.";
      submitButton.textContent = "Copiar orçamentos";
      submitButton.disabled = true;
      return;
    }

    if (toCopy.length === 0) {
      formNote.textContent = `Todas as categorias de ${monthName(sourceMonth)} já possuem orçamento em ${monthName(targetMonth)}.`;
      submitButton.textContent = "Copiar orçamentos";
      submitButton.disabled = true;
      return;
    }

    const skippedCount = sourceBudgets.length - toCopy.length;
    formNote.textContent =
      skippedCount > 0
        ? `${skippedCount} ${skippedCount === 1 ? "categoria já existe" : "categorias já existem"} em ${monthName(targetMonth)} e ${skippedCount === 1 ? "será mantida" : "serão mantidas"}.`
        : `Todo(s) o(s) ${toCopy.length} ${toCopy.length === 1 ? "limite será copiado" : "limites serão copiados"} de ${monthName(sourceMonth)} para ${monthName(targetMonth)}.`;
    submitButton.textContent = `Copiar ${toCopy.length} ${toCopy.length === 1 ? "orçamento" : "orçamentos"}`;
    submitButton.disabled = false;
  }

  function applyDialogMode(mode: DialogMode): void {
    dialogMode = mode;
    const isCopy = mode === "copy" && editingId === null;
    modeToggle.dataset.mode = isCopy ? "copy" : "single";
    for (const button of modeButtons) {
      const active = button.dataset.budgetMode === (isCopy ? "copy" : "single");
      button.classList.toggle("current", active);
      button.setAttribute("aria-pressed", String(active));
    }

    singleFields.hidden = isCopy;
    singleFields.disabled = isCopy;
    copyFields.hidden = !isCopy;
    copyFields.disabled = !isCopy;

    clearError();
    resetDeleteConfirmation();

    if (editingId !== null) {
      dialogEyebrow.textContent = "Editar limite";
      dialogTitle.textContent = "Editar orçamento";
      formNote.textContent =
        "O progresso considera apenas despesas pagas. Valores em aberto ficam em Mensalidades.";
      submitButton.textContent = "Salvar alterações";
      submitButton.disabled = false;
      return;
    }

    if (isCopy) {
      dialogEyebrow.textContent = "Replicar planejamento";
      dialogTitle.textContent = "Copiar orçamentos";
      renderCopyPreview();
    } else {
      dialogEyebrow.textContent = "Limite de gastos";
      dialogTitle.textContent = "Novo orçamento";
      formNote.textContent =
        "O progresso considera apenas despesas pagas. Valores em aberto ficam em Mensalidades.";
      submitButton.textContent = "Salvar orçamento";
      submitButton.disabled = false;
    }
  }

  function openForm(budget?: MonthlyBudget): void {
    if (!budgetsAvailable) {
      return;
    }
    form.reset();
    clearError();
    resetDeleteConfirmation();
    editingId = budget?.id ?? null;

    const existingMonths = existingBudgetMonthsDesc();
    const copyButton = modeButtons.find(
      (btn) => btn.dataset.budgetMode === "copy",
    );
    if (copyButton) {
      copyButton.disabled = existingMonths.length === 0;
    }

    const defaultTarget =
      existingMonths.length > 0
        ? existingMonths.includes(selectedMonth)
          ? shiftMonth(existingMonths[0], 1)
          : selectedMonth
        : selectedMonth;
    const defaultSource =
      existingMonths.find((month) => month < defaultTarget) ??
      existingMonths.find((month) => month !== defaultTarget) ??
      existingMonths[0] ??
      selectedMonth;

    const allFormMonths = planningMonthOptions([
      budget?.month ?? selectedMonth,
      defaultTarget,
    ]);

    populateMonthSelect(
      formMonthSelect,
      allFormMonths,
      budget?.month ?? selectedMonth,
      false,
    );
    syncStepperButtons(formMonthSelect, formMonthPrev, formMonthNext);

    if (existingMonths.length > 0) {
      populateMonthSelect(copySourceSelect, existingMonths, defaultSource, true);
      copySourceSelect.disabled = existingMonths.length <= 1;
    } else {
      copySourceSelect.replaceChildren();
      copySourceSelect.disabled = true;
    }

    populateMonthSelect(copyTargetSelect, allFormMonths, defaultTarget, false);
    syncStepperButtons(copyTargetSelect, copyTargetPrev, copyTargetNext);

    syncCategoryOptions(budget?.categoryId ?? "");
    amountInput.value = budget
      ? `${Math.floor(budget.limitCents / 100)},${String(budget.limitCents % 100).padStart(2, "0")}`
      : "";

    modeToggle.hidden = editingId !== null;
    deleteTriggerButton.hidden = editingId === null;

    // Na abertura, garanta que não sobrou nenhuma animação de altura pendente
    cancelPendingClose();
    cancelHeightAnimation();
    applyDialogMode("single");

    if (!dialog.open) {dialog.showModal();}
  }

  function commit(nextBudgets: MonthlyBudget[], message: string): boolean {
    try {
      saveBudgets(nextBudgets, storage);
    } catch (error) {
      if (error instanceof BudgetStorageError) {
        formError.textContent = error.message;
        formError.hidden = false;
        return false;
      }
      if (error instanceof DOMException) {
        errorMessage.textContent =
          "O navegador não permitiu salvar os orçamentos.";
        errorMessage.hidden = false;
        return false;
      }
      throw error;
    }
    budgets = nextBudgets;
    feedback.textContent = message;
    feedback.hidden = false;
    render();
    notifyFinancialDataChanged();
    return true;
  }

  form.addEventListener("input", () => {
    clearError();
    resetDeleteConfirmation();
  });

  formMonthSelect.addEventListener("change", () => {
    syncStepperButtons(formMonthSelect, formMonthPrev, formMonthNext);
    clearError();
    resetDeleteConfirmation();
  });
  formMonthPrev.addEventListener("click", () =>
    stepSelectMonth(formMonthSelect, formMonthPrev, formMonthNext, "prev"),
  );
  formMonthNext.addEventListener("click", () =>
    stepSelectMonth(formMonthSelect, formMonthPrev, formMonthNext, "next"),
  );

  copySourceSelect.addEventListener("change", () => {
    animateDialogResize(() => {
      clearError();
      renderCopyPreview();
    });
  });
  copyTargetSelect.addEventListener("change", () => {
    syncStepperButtons(copyTargetSelect, copyTargetPrev, copyTargetNext);
    const existingMonths = existingBudgetMonthsDesc();
    if (
      copySourceSelect.value === copyTargetSelect.value &&
      existingMonths.length > 1
    ) {
      const fallback =
        existingMonths.find((month) => month < copyTargetSelect.value) ??
        existingMonths.find((month) => month !== copyTargetSelect.value);
      if (fallback) {
        copySourceSelect.value = fallback;
      }
    }
    animateDialogResize(() => {
      clearError();
      renderCopyPreview();
    });
  });
  copyTargetPrev.addEventListener("click", () =>
    stepSelectMonth(copyTargetSelect, copyTargetPrev, copyTargetNext, "prev"),
  );
  copyTargetNext.addEventListener("click", () =>
    stepSelectMonth(copyTargetSelect, copyTargetPrev, copyTargetNext, "next"),
  );

  for (const button of modeButtons) {
    button.addEventListener("click", () => {
      const mode = button.dataset.budgetMode === "copy" ? "copy" : "single";
      if ((mode === "copy" && button.disabled) || mode === dialogMode) {
        return;
      }
      animateDialogResize(() => applyDialogMode(mode));
    });
  }

  deleteTriggerButton.addEventListener("click", () => {
    if (!editingId) {
      return;
    }
    const current = budgets.find((budget) => budget.id === editingId);
    if (!current) {
      return;
    }
    const label = categoryName(current.categoryId) ?? "esta categoria";
    animateDialogResize(() => {
      deleteConfirmText.textContent = `Remover o orçamento de ${label} em ${monthName(current.month)}?`;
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
    if (!editingId || dialog.classList.contains("is-closing")) {return;}
    const targetId = editingId;
    if (commit(budgets.filter((budget) => budget.id !== targetId),"Orçamento removido.",)) {closeDialog();}
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (dialog.classList.contains("is-closing")) {return;}
    clearError();
    resetDeleteConfirmation();

    if (dialogMode === "copy" && editingId === null) {
      const { sourceMonth, targetMonth, toCopy } = getCopyCandidates();
      if (!isLocalMonth(sourceMonth) || !isLocalMonth(targetMonth)) {
        formError.textContent = "Selecione meses válidos para copiar.";
        formError.hidden = false;
        return;
      }
      if (sourceMonth === targetMonth) {
        formError.textContent =
          "Escolha um mês de destino diferente do mês de origem.";
        formError.hidden = false;
        return;
      }
      if (toCopy.length === 0) {
        formError.textContent =
          "Não há novas categorias para copiar para este mês.";
        formError.hidden = false;
        return;
      }
      const nextEntries: MonthlyBudget[] = toCopy.map((budget) => ({
        id: crypto.randomUUID(),
        month: targetMonth,
        categoryId: budget.categoryId,
        limitCents: budget.limitCents,
      }));
      const message = `${toCopy.length} ${toCopy.length === 1 ? "orçamento copiado" : "orçamentos copiados"} de ${monthName(sourceMonth)} para ${monthName(targetMonth)}.`;
      const previousSelected = selectedMonth;
      selectedMonth = targetMonth;
      if (!commit([...budgets, ...nextEntries], message)) {
        selectedMonth = previousSelected;
        return;
      }
      closeDialog();
      return;
    }

    const amount = parseBrlMoney(amountInput.value);
    const month = formMonthSelect.value;
    if (amount === null || amount <= 0) {
      formError.textContent =
        "Informe um limite maior que zero, por exemplo 850,00.";
      formError.hidden = false;
      return;
    }
    if (!isLocalMonth(month)) {
      formError.textContent = "Selecione um mês válido.";
      formError.hidden = false;
      return;
    }
    const category = transactionCategories.expense.find(
      (item) => item.id === categoryInput.value,
    );
    const retainedCategoryId =
      editingId &&
      budgets.some(
        (budget) =>
          budget.id === editingId && budget.categoryId === categoryInput.value,
      )
        ? categoryInput.value
        : null;
    const categoryId = category?.id ?? retainedCategoryId;
    if (!categoryId) {
      formError.textContent = "Selecione uma categoria válida.";
      formError.hidden = false;
      return;
    }
    const duplicate = budgets.some(
      (budget) =>
        budget.id !== editingId &&
        budget.month === month &&
        budget.categoryId === categoryId,
    );
    if (duplicate) {
      formError.textContent =
        "Já existe um orçamento para essa categoria neste mês.";
      formError.hidden = false;
      return;
    }
    const nextBudget: MonthlyBudget = {
      id: editingId ?? crypto.randomUUID(),
      month,
      categoryId,
      limitCents: amount,
    };
    const nextBudgets = editingId
      ? budgets.map((budget) =>
          budget.id === editingId ? nextBudget : budget,
        )
      : [...budgets, nextBudget];
    const previousSelected = selectedMonth;
    selectedMonth = month;
    if (
      !commit(
        nextBudgets,
        editingId ? "Orçamento atualizado." : "Orçamento cadastrado.",
      )
    ) {
      selectedMonth = previousSelected;
      return;
    }
    closeDialog();
  });

  addButton.addEventListener("click", () => openForm());
  emptyAddButton.addEventListener("click", () => openForm());
  monthSelect.addEventListener("change", () => {
    if (!monthSelect.value || monthSelect.value === selectedMonth) {
      return;
    }
    selectedMonth = monthSelect.value;
    render();
  });
  prevMonthButton.addEventListener("click", () =>
    stepSelectMonth(monthSelect, prevMonthButton, nextMonthButton, "prev"),
  );
  nextMonthButton.addEventListener("click", () =>
    stepSelectMonth(monthSelect, prevMonthButton, nextMonthButton, "next"),
  );

  for (const button of document.querySelectorAll<HTMLElement>(
    "[data-close-budget-dialog]",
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
    if (
      event.key === budgetStorageKey ||
      event.key === "organiza.transactions.v1" ||
      event.key === creditLedgerStorageKey ||
      event.key === reportingBasisStorageKey ||
      event.key?.endsWith(`:${creditLedgerStorageKey}`) ||
      event.key?.endsWith(`:${reportingBasisStorageKey}`)
    ) {
      refreshData();
    }
  });
  window.addEventListener("focus", refreshData);

  refreshData();
}