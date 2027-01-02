import { categoryName, transactionCategories } from "./domain/categories";
import { generateAutomaticEntries } from "./domain/automatic-entries";
import {
  addMoney,
  formatMoney,
  moneyFromCents,
  parseBrlMoney,
} from "./domain/money";
import { selectCreditCardTransactionProjections } from "./domain/credit-cards";
import type {
  CreditCardTransactionProjection,
  MonthlyReportingEntry,
} from "./domain/credit-cards";
import {
  financialDataChangedEvent,
  notifyFinancialDataChanged,
} from "./financial-data-events";
import type {
  FinancialEntry,
  ReportingBasis,
  TransactionDirection,
} from "./domain/model";
import {
  filterTransactions,
  listTransactionMonths,
  resolveTransactionMonth,
  transactionMonthKey,
} from "./domain/transactions";
import type { TransactionMonthSummary } from "./domain/transactions";
import {
  creditLedgerStorageKey,
  CreditLedgerStorageError,
  loadCreditLedger,
} from "./storage/credit-ledger-repository";
import type { CreditLedgerData } from "./storage/credit-ledger-repository";
import {
  defaultReportingBasis,
  loadReportingBasis,
  reportingBasisStorageKey,
  ReportingBasisStorageError,
} from "./storage/reporting-basis-repository";
import {
  loadTransactionState,
  saveTransactions,
  TransactionStorageError,
} from "./storage/transaction-repository";
import type { KeyValueStorage } from "./storage/transaction-repository";
import type { FixedTemplateCatalog } from "./fixed-templates-page";

type LedgerFilter = "all" | "income" | "expense";
type ListAnimationMode = "forward" | "backward" | "filter";

function requiredElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) {
    throw new Error(`Elemento obrigatório não encontrado: ${selector}`);
  }

  return element;
}

function localToday(): string {
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function localDateDaysAgo(date: string, days: number): string {
  const utcDate = new Date(`${date}T00:00:00Z`);
  utcDate.setUTCDate(utcDate.getUTCDate() - days);
  return utcDate.toISOString().slice(0, 10);
}

function localNowTime(): string {
  const now = new Date();
  const hours = String(now.getHours()).padStart(2, "0");
  const minutes = String(now.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

function isValidLocalDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

function isValidLocalTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function shiftIsoDate(isoDate: string, days: number): string {
  const year = Number(isoDate.slice(0, 4));
  const month = Number(isoDate.slice(5, 7));
  const day = Number(isoDate.slice(8, 10));
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

function capitalize(value: string): string {
  return value ? value[0]!.toLocaleUpperCase("pt-BR") + value.slice(1) : value;
}

function formatEntryDate(date: string, time?: string): string {
  const formattedDate = new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T12:00:00.000Z`));
  return time ? `${formattedDate} às ${time}` : formattedDate;
}

function formatDayGroupLabel(date: string, today: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return date;
  }
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const utc = new Date(Date.UTC(year, month - 1, day, 12));
  const monthShort = new Intl.DateTimeFormat("pt-BR", {
    month: "short",
    timeZone: "UTC",
  })
    .format(utc)
    .replace(/\./g, "");
  const weekdayShort = capitalize(
    new Intl.DateTimeFormat("pt-BR", {
      weekday: "short",
      timeZone: "UTC",
    })
      .format(utc)
      .replace(/\./g, ""),
  );
  const dayText = String(day).padStart(2, "0");

  if (date === today) {
    return `Hoje · ${dayText} ${monthShort}`;
  }
  if (date === shiftIsoDate(today, -1)) {
    return `Ontem · ${dayText} ${monthShort}`;
  }
  return `${weekdayShort}, ${dayText} ${monthShort}`;
}

function formatMonthLongLabel(monthKey: string): string {
  const formatted = new Intl.DateTimeFormat("pt-BR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${monthKey}-15T12:00:00.000Z`));
  return capitalize(formatted.replace(/\s+de\s+(\d{4})$/, ", $1"));
}

function formatMonthSummaryLabel(periodLabel: string): string {
  return periodLabel.replace(/\s+de\s+(\d{4})$/, ", $1");
}

function formatMonthShortLabel(monthKey: string): string {
  const formatted = new Intl.DateTimeFormat("pt-BR", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
    .format(new Date(`${monthKey}-15T12:00:00.000Z`))
    .replace(/\./g, "")
    .replace(/\s+de\s+(\d{4})$/, ", $1");
  return capitalize(formatted);
}

function formatEntryCount(count: number): string {
  return `${count} ${count === 1 ? "lançamento" : "lançamentos"}`;
}

export function formatSelectedDays(dates: readonly string[]): string | null {
  const days = [...new Set(dates.map((date) => Number(date.slice(8, 10))))]
    .filter(Number.isFinite)
    .sort((left, right) => left - right);
  if (days.length === 0) {
    return null;
  }

  const parts: string[] = [];
  for (let index = 0; index < days.length; ) {
    let end = index;
    while (end + 1 < days.length && days[end + 1] === days[end]! + 1) {
      end += 1;
    }
    if (end - index >= 2) {
      parts.push(`${days[index]} a ${days[end]}`);
    } else {
      for (let dayIndex = index; dayIndex <= end; dayIndex += 1) {
        parts.push(String(days[dayIndex]));
      }
    }
    index = end + 1;
  }

  const dayList =
    parts.length === 1
      ? parts[0]!
      : `${parts.slice(0, -1).join(", ")} e ${parts.at(-1)}`;
  return `${days.length === 1 ? "Dia" : "Dias"} ${dayList}`;
}

function pulseElement(element: HTMLElement): void {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    return;
  }
  element.style.setProperty(
    "--ledger-original-color",
    getComputedStyle(element).color,
  );
  element.classList.remove("is-updating");
  void element.offsetWidth;
  element.classList.add("is-updating");
  element.addEventListener(
    "animationend",
    () => {
      element.classList.remove("is-updating");
      element.style.removeProperty("--ledger-original-color");
    },
    { once: true },
  );
}

function formatSignedMoney(cents: number): string {
  if (cents === 0) {
    return formatMoney(moneyFromCents(0));
  }
  const sign = cents > 0 ? "+" : "−";
  return `${sign} ${formatMoney(moneyFromCents(Math.abs(cents)))}`;
}

function sumEntriesCents(
  entries: readonly Pick<FinancialEntry, "amountCents">[],
): number {
  return entries.reduce(
    (total, entry) => addMoney(total, entry.amountCents),
    moneyFromCents(0),
  );
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function createChevronIcon(direction: "prev" | "next"): SVGSVGElement {
  const svgNamespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNamespace, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svgNamespace, "path");
  path.setAttribute(
    "d",
    direction === "prev" ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6",
  );
  svg.append(path);
  return svg;
}

function makeButton(
  label: string,
  className: string,
  ariaLabel: string,
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = label;
  button.setAttribute("aria-label", ariaLabel);
  return button;
}

export function initializeTransactionPage(
  fixedTemplateCatalog: FixedTemplateCatalog,
  storage: KeyValueStorage = window.localStorage,
): void {
  const dialog = requiredElement<HTMLDialogElement>("#transaction-dialog");
  const form = requiredElement<HTMLFormElement>("#transaction-form");
  const formTitle = requiredElement<HTMLElement>("#transaction-dialog-title");
  const dynamicFields =
    requiredElement<HTMLFieldSetElement>("#dynamic-entry-fields");
  const quickAddControls = Array.from(
    document.querySelectorAll<HTMLElement>("[data-open-entry]"),
  );
  const amountInput = requiredElement<HTMLInputElement>("#transaction-amount");
  const dateInput = requiredElement<HTMLInputElement>("#transaction-date");
  const timeToggle =
    requiredElement<HTMLInputElement>("#transaction-time-enabled");
  const timeField = requiredElement<HTMLElement>("#transaction-time-field");
  const timeInput = requiredElement<HTMLInputElement>("#transaction-time");
  const categoryInput =
    requiredElement<HTMLSelectElement>("#transaction-category");
  const expenseCategoryField =
    requiredElement<HTMLElement>("#expense-category-field");
  const expenseDetailField =
    requiredElement<HTMLElement>("#expense-detail-field");
  const descriptionInput =
    requiredElement<HTMLTextAreaElement>("#transaction-description");
  const incomeOriginField =
    requiredElement<HTMLElement>("#income-origin-field");
  const incomeOriginInput = requiredElement<HTMLInputElement>(
    "#transaction-income-origin",
  );
  const incomeCategoryField =
    requiredElement<HTMLElement>("#income-category-field");
  const incomeCategoryInput =
    requiredElement<HTMLSelectElement>("#transaction-income-category");
  const formError = requiredElement<HTMLElement>("#transaction-form-error");
  const storageError = requiredElement<HTMLElement>(
    "#transaction-storage-error",
  );
  const reportingError = requiredElement<HTMLElement>(
    "#transaction-reporting-error",
  );
  const feedback = requiredElement<HTMLElement>("#transaction-feedback");
  const resultCount = requiredElement<HTMLElement>(
    "#transaction-result-count",
  );
  const emptyState = requiredElement<HTMLElement>("#transaction-empty");
  const transactionList =
    requiredElement<HTMLElement>("#transaction-list");
  const submitButton = requiredElement<HTMLButtonElement>(
    "#transaction-form button[type='submit']",
  );

  const closeButtons = Array.from(
    document.querySelectorAll<HTMLElement>(
      "[data-close-transaction-dialog]",
    ),
  );

  const emptyEyebrow = emptyState.querySelector<HTMLElement>(".eyebrow");
  const emptyTitle = emptyState.querySelector<HTMLElement>("h2");
  const emptyCopy = emptyState.querySelector<HTMLElement>("p:not(.eyebrow)");
  const defaultEmptyEyebrow = emptyEyebrow?.textContent ?? "";
  const defaultEmptyTitle = emptyTitle?.textContent ?? "";
  const defaultEmptyCopy = emptyCopy?.textContent ?? "";

  const clearFilterButton = makeButton(
    "Mostrar todos do mês",
    "text-link",
    "Limpar filtro e mostrar todos os lançamentos do mês",
  );
  clearFilterButton.hidden = true;
  emptyState.append(clearFilterButton);

  // Month filter toolbar inserted dynamically without requiring index.html edits.
  const monthToolbar = document.createElement("div");
  monthToolbar.className = "ledger-results-toolbar";

  const monthControls = document.createElement("div");
  monthControls.className = "ledger-month-controls";
  monthControls.setAttribute("role", "group");
  monthControls.setAttribute("aria-label", "Filtrar lançamentos por mês");
  monthControls.hidden = true;

  const prevMonthButton = document.createElement("button");
  prevMonthButton.type = "button";
  prevMonthButton.className = "ledger-month-nav";
  prevMonthButton.setAttribute("aria-label", "Mês anterior");
  prevMonthButton.title = "Mês anterior";
  prevMonthButton.append(createChevronIcon("prev"));

  const monthScroll = document.createElement("div");
  monthScroll.className = "ledger-month-scroll";

  const monthTrack = document.createElement("div");
  monthTrack.className = "ledger-month-track";
  monthTrack.setAttribute("role", "tablist");
  monthTrack.setAttribute("aria-label", "Meses com lançamentos");
  monthTrack.dataset.indicatorReady = "false";

  const monthIndicator = document.createElement("span");
  monthIndicator.className = "ledger-month-indicator";
  monthIndicator.setAttribute("aria-hidden", "true");
  monthTrack.append(monthIndicator);
  monthScroll.append(monthTrack);

  const monthSelectWrap = document.createElement("div");
  monthSelectWrap.className = "ledger-month-select-wrap";
  const monthSelect = document.createElement("select");
  monthSelect.className = "ledger-month-select";
  monthSelect.setAttribute("aria-label", "Mês com lançamentos");
  monthSelectWrap.append(monthSelect);

  const nextMonthButton = document.createElement("button");
  nextMonthButton.type = "button";
  nextMonthButton.className = "ledger-month-nav";
  nextMonthButton.setAttribute("aria-label", "Próximo mês");
  nextMonthButton.title = "Próximo mês";
  nextMonthButton.append(createChevronIcon("next"));

  monthControls.append(
    prevMonthButton,
    monthScroll,
    monthSelectWrap,
    nextMonthButton,
  );
  resultCount.before(monthToolbar);
  const removeSelectedButton = makeButton(
    "Remover",
    "ledger-remove-selected",
    "Remover os lançamentos atualmente selecionados",
  );
  removeSelectedButton.hidden = true;
  const clearToolbarSelectionButton = makeButton(
    "Desmarcar tudo",
    "ledger-clear-toolbar-selection",
    "Desmarcar todas as transações selecionadas",
  );
  clearToolbarSelectionButton.hidden = true;
  const selectionToolbarHeader = document.createElement("div");
  selectionToolbarHeader.className = "ledger-selection-toolbar-header";
  selectionToolbarHeader.append(resultCount, clearToolbarSelectionButton);
  const selectionToolbarActions = document.createElement("div");
  selectionToolbarActions.className = "ledger-selection-toolbar-actions";
  selectionToolbarActions.append(selectionToolbarHeader, removeSelectedButton);
  monthToolbar.append(monthControls, selectionToolbarActions);

  const reportingNote = document.createElement("p");
  reportingNote.className = "transaction-reporting-note";
  reportingNote.setAttribute("role", "status");
  monthToolbar.after(reportingNote);

  const listStage = document.createElement("div");
  listStage.className = "ledger-list-stage";
  transactionList.before(listStage);
  listStage.append(transactionList);

  // Two-column workspace: transactions list on left, sticky month summary & filters on right.
  const ledgerWorkspace = document.createElement("div");
  ledgerWorkspace.className = "ledger-workspace";

  const ledgerMain = document.createElement("div");
  ledgerMain.className = "ledger-main";

  const summaryPanel = document.createElement("aside");
  summaryPanel.className = "ledger-summary-panel";
  summaryPanel.setAttribute("aria-label", "Resumo do mês e filtros");
  summaryPanel.hidden = true;

  const summaryHeader = document.createElement("header");
  summaryHeader.className = "ledger-summary-header";
  const summaryEyebrow = document.createElement("p");
  summaryEyebrow.className = "eyebrow";
  summaryEyebrow.textContent = "Resumo do mês";
  const summaryMonthTitle = document.createElement("h2");
  summaryMonthTitle.className = "ledger-summary-month";
  summaryHeader.append(summaryEyebrow, summaryMonthTitle);

  const summaryValues = document.createElement("div");
  summaryValues.className = "ledger-summary-values";

  const summaryToggle = document.createElement("button");
  summaryToggle.type = "button";
  summaryToggle.className = "ledger-summary-mobile-toggle";
  summaryToggle.setAttribute("aria-expanded", "false");
  summaryToggle.setAttribute("aria-controls", "ledger-month-summary");
  const summaryToggleLabel = document.createElement("span");
  summaryToggleLabel.textContent = "Resumo do mês";
  const summaryToggleChevron = document.createElementNS(
    "http://www.w3.org/2000/svg",
    "svg",
  );
  summaryToggleChevron.setAttribute("viewBox", "0 0 24 24");
  summaryToggleChevron.setAttribute("aria-hidden", "true");
  const summaryToggleChevronPath = document.createElementNS(
    "http://www.w3.org/2000/svg",
    "path",
  );
  summaryToggleChevronPath.setAttribute("d", "m6 9 6 6 6-6");
  summaryToggleChevron.append(summaryToggleChevronPath);
  summaryToggle.append(summaryToggleLabel, summaryToggleChevron);

  const filterToggle = summaryToggle.cloneNode(true) as HTMLButtonElement;
  filterToggle.className = "ledger-filter-mobile-toggle";
  filterToggle.setAttribute("aria-controls", "ledger-mobile-filters");
  const filterToggleLabel = filterToggle.querySelector("span");
  if (!filterToggleLabel) {
    throw new Error("O botão de filtros não possui um rótulo.");
  }
  filterToggleLabel.textContent = "Filtros e navegação";

  const summaryContent = document.createElement("div");
  summaryContent.className = "ledger-summary-collapse";
  summaryContent.id = "ledger-month-summary";
  summaryContent.setAttribute("aria-hidden", "true");
  const summaryContentInner = document.createElement("div");
  summaryContentInner.className = "ledger-summary-collapse-inner";
  summaryContentInner.append(summaryHeader, summaryValues);
  summaryContent.append(summaryContentInner);

  const makeSummaryRow = (
    labelText: string,
    modifier: string,
  ): { row: HTMLDivElement; value: HTMLElement } => {
    const row = document.createElement("div");
    row.className = `ledger-summary-row ${modifier === "balance" ? "is-balance " : ""}${modifier}`;
    const label = document.createElement("span");
    label.textContent = labelText;
    const value = document.createElement("strong");
    value.className = `ledger-summary-amount ${modifier}`;
    row.append(label, value);
    return { row, value };
  };

  const incomeSummaryRow = makeSummaryRow("Entradas", "income");
  const expenseSummaryRow = makeSummaryRow("Saídas", "expense");
  const balanceSummaryRow = makeSummaryRow("Saldo do mês", "balance");
  summaryValues.append(
    incomeSummaryRow.row,
    expenseSummaryRow.row,
    balanceSummaryRow.row,
  );

  const filterDivider = document.createElement("div");
  filterDivider.className = "ledger-summary-divider";
  filterDivider.setAttribute("aria-hidden", "true");
  const jumpDivider = document.createElement("div");
  jumpDivider.className = "ledger-summary-divider ledger-summary-jump-divider";
  jumpDivider.setAttribute("aria-hidden", "true");

  const filterSection = document.createElement("div");
  filterSection.className = "ledger-summary-section ledger-filter-section";
  const filterLabel = document.createElement("span");
  filterLabel.className = "ledger-summary-label";
  filterLabel.textContent = "Filtrar lista";

  const categoryFilterLabel = document.createElement("label");
  categoryFilterLabel.className = "ledger-summary-label";
  categoryFilterLabel.htmlFor = "ledger-category-filter";
  categoryFilterLabel.textContent = "Categoria";
  const categoryFilterSelect = document.createElement("select");
  categoryFilterSelect.id = "ledger-category-filter";
  categoryFilterSelect.className = "ledger-category-select";
  const categoryAllOption = document.createElement("option");
  categoryAllOption.value = "all";
  categoryAllOption.textContent = "Todas as categorias";
  categoryFilterSelect.append(categoryAllOption);
  for (const categoryDirection of ["income", "expense"] as const) {
    for (const category of transactionCategories[categoryDirection]) {
      if (
        Array.from(categoryFilterSelect.options).some(
          (option) => option.value === category.id,
        )
      ) {
        continue;
      }
      const option = document.createElement("option");
      option.value = category.id;
      option.textContent =
        categoryDirection === "income"
          ? `${category.label} · entradas`
          : `${category.label} · saídas`;
      categoryFilterSelect.append(option);
    }
  }

  const selectionSection = document.createElement("div");
  selectionSection.className =
    "ledger-summary-section ledger-selection-section";
  const selectionCount = document.createElement("span");
  selectionCount.className = "ledger-selection-count";
  const clearSelectionButton = makeButton(
    "Desmarcar tudo",
    "ledger-clear-selection",
    "Desmarcar todas as transações selecionadas",
  );
  clearSelectionButton.hidden = true;
  selectionSection.append(selectionCount, clearSelectionButton);

  const filterGrid = document.createElement("div");
  filterGrid.className = "ledger-filter-grid";
  filterGrid.setAttribute("role", "group");
  filterGrid.setAttribute("aria-label", "Filtrar lançamentos do mês");

  const filterButtons = new Map<
    LedgerFilter,
    { button: HTMLButtonElement; count: HTMLElement }
  >();
  const filterDefinitions: ReadonlyArray<{
    id: LedgerFilter;
    label: string;
  }> = [
    { id: "all", label: "Todos" },
    { id: "income", label: "Entradas" },
    { id: "expense", label: "Saídas" },
  ];

  for (const definition of filterDefinitions) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ledger-filter-button";
    button.dataset.ledgerFilter = definition.id;
    button.setAttribute("aria-pressed", String(definition.id === "all"));
    const label = document.createElement("span");
    label.textContent = definition.label;
    const count = document.createElement("span");
    count.className = "ledger-filter-count";
    count.textContent = "0";
    button.append(label, count);
    filterGrid.append(button);
    filterButtons.set(definition.id, { button, count });
  }
  const sortToggleLabel = document.createElement("label");
  sortToggleLabel.className = "ledger-sort-toggle";
  const sortToggle = document.createElement("input");
  sortToggle.type = "checkbox";
  const sortToggleText = document.createElement("span");
  sortToggleText.textContent = "Mais antigos primeiro";
  sortToggleLabel.append(sortToggle, sortToggleText);
  const lastSevenDaysToggleLabel = document.createElement("label");
  lastSevenDaysToggleLabel.className = "ledger-sort-toggle";
  const lastSevenDaysToggle = document.createElement("input");
  lastSevenDaysToggle.type = "checkbox";
  const lastSevenDaysToggleText = document.createElement("span");
  lastSevenDaysToggleText.textContent = "Últimos 7 dias";
  lastSevenDaysToggleLabel.append(
    lastSevenDaysToggle,
    lastSevenDaysToggleText,
  );
  filterSection.append(
    filterLabel,
    filterGrid,
    categoryFilterLabel,
    categoryFilterSelect,
    lastSevenDaysToggleLabel,
    sortToggleLabel,
    selectionSection,
  );

  const jumpSection = document.createElement("div");
  jumpSection.className = "ledger-summary-section ledger-jump-section";
  const jumpLabel = document.createElement("label");
  jumpLabel.className = "ledger-summary-label";
  jumpLabel.htmlFor = "ledger-jump-day";
  jumpLabel.textContent = "Ir para dia";
  const jumpDaySelect = document.createElement("select");
  jumpDaySelect.id = "ledger-jump-day";
  jumpDaySelect.className = "ledger-jump-select";
  jumpSection.append(jumpLabel, jumpDaySelect);

  const filterContent = document.createElement("div");
  filterContent.className = "ledger-filter-collapse";
  filterContent.id = "ledger-mobile-filters";
  filterContent.setAttribute("aria-hidden", "true");
  const filterContentInner = document.createElement("div");
  filterContentInner.className = "ledger-filter-collapse-inner";
  filterContentInner.append(
    filterSection,
    filterDivider,
    jumpDivider,
    jumpSection,
  );
  filterContent.append(filterContentInner);

  summaryPanel.append(summaryContent, filterContent, filterToggle, summaryToggle);

  const mobileSummaryQuery = window.matchMedia("(max-width: 767px)");
  let summaryExpanded = false;
  let filtersExpanded = false;
  const syncMobileDisclosures = (): void => {
    const mobile = mobileSummaryQuery.matches;
    summaryToggle.hidden = !mobile;
    filterToggle.hidden = !mobile;
    summaryToggle.setAttribute(
      "aria-expanded",
      String(mobile && summaryExpanded),
    );
    filterToggle.setAttribute(
      "aria-expanded",
      String(mobile && filtersExpanded),
    );
    summaryContent.dataset.expanded = String(!mobile || summaryExpanded);
    filterContent.dataset.expanded = String(!mobile || filtersExpanded);
    summaryContent.setAttribute(
      "aria-hidden",
      String(mobile && !summaryExpanded),
    );
    filterContent.setAttribute(
      "aria-hidden",
      String(mobile && !filtersExpanded),
    );
  };
  summaryToggle.addEventListener("click", () => {
    summaryExpanded = !summaryExpanded;
    syncMobileDisclosures();
  });
  filterToggle.addEventListener("click", () => {
    filtersExpanded = !filtersExpanded;
    syncMobileDisclosures();
  });
  const syncEntryDisclosureForViewport = (): void => {
    const mobile = mobileSummaryQuery.matches;
    for (const row of transactionList.querySelectorAll<HTMLElement>(
      ".ledger-entry",
    )) {
      const toggle = row.querySelector<HTMLButtonElement>(
        ".ledger-entry-expand-toggle",
      );
      if (!toggle) {
        continue;
      }
      if (mobile) {
        row.classList.remove("is-expanded");
      } else {
        row.classList.add("is-expanded");
      }
      const collapsedTime = row.querySelector<HTMLElement>(
        ".ledger-entry-collapsed-time",
      );
      if (collapsedTime) {
        collapsedTime.hidden = !mobile;
      }
      toggle.hidden = !mobile;
      toggle.setAttribute("aria-expanded", String(!mobile));
      const description =
        row.querySelector("h2")?.textContent?.trim() || "lançamento";
      toggle.setAttribute(
        "aria-label",
        `${mobile ? "Mostrar" : "Ocultar"} detalhes de ${description}`,
      );
      const label = toggle.querySelector("span");
      if (label) {
        label.textContent = mobile ? "Detalhes" : "Diminuir";
      }
    }
  };
  mobileSummaryQuery.addEventListener("change", () => {
    summaryExpanded = false;
    filtersExpanded = false;
    syncMobileDisclosures();
    syncEntryDisclosureForViewport();
  });
  syncMobileDisclosures();

  emptyState.before(ledgerWorkspace);
  ledgerMain.append(emptyState, listStage);
  ledgerWorkspace.append(ledgerMain, summaryPanel);

  const actionGrid = document.querySelector<HTMLElement>(
    ".transaction-action-grid",
  );
  if (
    actionGrid &&
    actionGrid.previousElementSibling?.classList.contains("page-intro")
  ) {
    actionGrid.parentElement?.classList.add("transactions-desktop-layout");
  }

  function syncCategoryOptions(
    select: HTMLSelectElement,
    categoryDirection: TransactionDirection,
    selectedId?: string,
  ): void {
    const selected = selectedId ?? select.value;
    select.replaceChildren(
      ...transactionCategories[categoryDirection].map((category) => {
        const option = document.createElement("option");
        option.value = category.id;
        option.textContent = category.label;
        return option;
      }),
    );
    if (selected) {
      if (
        !transactionCategories[categoryDirection].some(
          (category) => category.id === selected,
        )
      ) {
        const option = document.createElement("option");
        option.value = selected;
        option.textContent = categoryName(selected) ?? "Categoria indisponível";
        select.append(option);
      }
      select.value = selected;
    }
  }

  function syncCategoryFilterOptions(): void {
    const selected = activeCategoryId;
    categoryFilterSelect.replaceChildren();
    const allOption = document.createElement("option");
    allOption.value = "all";
    allOption.textContent = "Todas as categorias";
    categoryFilterSelect.append(allOption);
    for (const categoryDirection of ["income", "expense"] as const) {
      for (const category of transactionCategories[categoryDirection]) {
        if (
          Array.from(categoryFilterSelect.options).some(
            (option) => option.value === category.id,
          )
        ) {
          continue;
        }
        const option = document.createElement("option");
        option.value = category.id;
        option.textContent =
          categoryDirection === "income"
            ? `${category.label} · entradas`
            : `${category.label} · saídas`;
        categoryFilterSelect.append(option);
      }
    }
    if (
      selected !== "all" &&
      !Array.from(categoryFilterSelect.options).some(
        (option) => option.value === selected,
      )
    ) {
      const unavailable = document.createElement("option");
      unavailable.value = selected;
      unavailable.textContent =
        categoryName(selected) ?? "Categoria indisponível";
      categoryFilterSelect.append(unavailable);
    }
    categoryFilterSelect.value = selected;
  }

  syncCategoryOptions(categoryInput, "expense");
  syncCategoryOptions(incomeCategoryInput, "income");

  let entries: FinancialEntry[] = [];
  let suppressedAutomaticOccurrenceIds: string[] = [];
  let creditLedger: CreditLedgerData = {
    cards: [],
    purchases: [],
    installments: [],
    payments: [],
  };
  let reportingBasis: ReportingBasis = defaultReportingBasis;
  let reportingDataReady = true;
  let storageReady = true;
  let editingId: string | null = null;
  let direction: TransactionDirection = "expense";
  let activeFilter: LedgerFilter = "all";
  let activeCategoryId = "all";
  const selectedEntryIds = new Set<string>();
  let currentRecorteEntries: readonly {
    id: string;
    categoryId: string;
    direction: TransactionDirection;
    amountCents: FinancialEntry["amountCents"];
    date?: string;
  }[] = [];
  let currentSummaryPeriodLabel: string | null = null;
  let currentSummaryShowEmptyPeriod = false;
  let currentSummaryDayOptions: ReadonlyArray<{ date: string; count: number }> = [];
  let currentSummaryToday = "";
  let currentResultCountText = "";
  syncCategoryFilterOptions();
  syncSelectionControls();
  let oldestFirst = false;
  let lastSevenDaysOnly = false;
  let listHeightAnimation: Animation | null = null;
  let listSlideAnimation: Animation | null = null;
  let highlightTimeoutId: number | null = null;
  let selectedMonth: string | null = null;
  let currentMonthSummaries: TransactionMonthSummary[] = [];
  let renderedMonthSignature = "";
  let monthTabButtons = new Map<string, HTMLButtonElement>();
  let indicatorFrameId: number | null = null;

  function getSettledEntries(): FinancialEntry[] {
    return entries.filter((entry) => entry.status === "settled");
  }

  function refreshReportingInputs(): void {
    const errors: string[] = [];
    try {
      creditLedger = loadCreditLedger(storage);
    } catch (error) {
      creditLedger = { cards: [], purchases: [], installments: [], payments: [] };
      if (
        error instanceof CreditLedgerStorageError ||
        error instanceof DOMException
      ) {
        errors.push(
          error instanceof Error
            ? error.message
            : "Não foi possível acessar os dados dos cartões salvos.",
        );
      } else {
        throw error;
      }
    }
    try {
      reportingBasis = loadReportingBasis(storage);
    } catch (error) {
      reportingBasis = defaultReportingBasis;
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
    reportingDataReady = errors.length === 0;
    reportingError.textContent = errors.join(" ");
    reportingError.hidden = reportingDataReady;
  }

  function syncDateTimeLimits(): void {
    const today = localToday();
    dateInput.max = today;
    if (timeToggle.checked && dateInput.value === today) {
      const now = localNowTime();
      timeInput.max = now;
      if (timeInput.value && timeInput.value > now) {
        timeInput.value = now;
      }
    } else {
      timeInput.removeAttribute("max");
    }
  }

  function clearListAnimations(): void {
    listHeightAnimation?.cancel();
    listHeightAnimation = null;
    listSlideAnimation?.cancel();
    listSlideAnimation = null;
  }

  function clearDayHighlight(): void {
    if (highlightTimeoutId !== null) {
      window.clearTimeout(highlightTimeoutId);
      highlightTimeoutId = null;
    }
    for (const element of transactionList.querySelectorAll(".is-highlighted")) {
      element.classList.remove("is-highlighted");
    }
  }

  function scheduleIndicatorReady(): void {
    if (indicatorFrameId !== null) {
      window.cancelAnimationFrame(indicatorFrameId);
    }
    indicatorFrameId = window.requestAnimationFrame(() => {
      indicatorFrameId = window.requestAnimationFrame(() => {
        monthTrack.dataset.indicatorReady = "true";
        indicatorFrameId = null;
      });
    });
  }

  function positionMonthIndicator(
    activeIndex: number,
    animate: boolean,
  ): void {
    if (activeIndex < 0) {
      return;
    }

    if (!animate || prefersReducedMotion()) {
      monthTrack.dataset.indicatorReady = "false";
    }

    monthTrack.style.setProperty(
      "--month-active-index",
      String(activeIndex),
    );

    if (!animate || prefersReducedMotion()) {
      scheduleIndicatorReady();
    }
  }

  function scrollActiveMonthIntoView(animate: boolean): void {
    if (!selectedMonth || monthScroll.clientWidth === 0) {
      return;
    }
    const activeButton = monthTabButtons.get(selectedMonth);
    if (!activeButton) {
      return;
    }

    const targetLeft =
      activeButton.offsetLeft -
      (monthScroll.clientWidth - activeButton.offsetWidth) / 2;
    const maxScroll = Math.max(
      0,
      monthScroll.scrollWidth - monthScroll.clientWidth,
    );
    monthScroll.scrollTo({
      left: Math.min(maxScroll, Math.max(0, targetLeft)),
      behavior: animate && !prefersReducedMotion() ? "smooth" : "auto",
    });
  }

  function rebuildMonthControls(
    summaries: readonly TransactionMonthSummary[],
  ): void {
    monthTabButtons = new Map<string, HTMLButtonElement>();
    const tabs: HTMLButtonElement[] = [];
    const options: HTMLOptionElement[] = [];

    summaries.forEach((summary, index) => {
      const longLabel = formatMonthLongLabel(summary.month);
      const shortLabel = formatMonthShortLabel(summary.month);
      const fullAriaLabel = `${longLabel}, ${formatEntryCount(summary.count)}`;

      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = "ledger-month-tab";
      tab.dataset.month = summary.month;
      tab.style.gridColumn = String(index + 1);
      tab.style.gridRow = "1";
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-label", fullAriaLabel);
      tab.title = fullAriaLabel;
      tab.textContent = shortLabel;
      tab.addEventListener("click", () => {
        selectMonth(summary.month);
      });
      monthTabButtons.set(summary.month, tab);
      tabs.push(tab);

      const option = document.createElement("option");
      option.value = summary.month;
      option.textContent = `${longLabel} (${summary.count})`;
      options.push(option);
    });

    monthTrack.dataset.indicatorReady = "false";
    monthTrack.style.setProperty("--month-count", String(summaries.length));
    monthTrack.replaceChildren(monthIndicator, ...tabs);
    monthSelect.replaceChildren(...options);
  }

  function syncMonthControls(
    summaries: readonly TransactionMonthSummary[],
    activeMonth: string | null,
    animateIndicator: boolean,
  ): void {
    if (!activeMonth || summaries.length === 0) {
      currentMonthSummaries = [];
      renderedMonthSignature = "";
      monthControls.hidden = true;
      monthTrack.replaceChildren(monthIndicator);
      monthSelect.replaceChildren();
      monthTabButtons.clear();
      return;
    }

    const nextSignature = summaries
      .map((item) => `${item.month}:${item.count}`)
      .join("|");
    const rebuilt = nextSignature !== renderedMonthSignature;

    currentMonthSummaries = [...summaries];
    if (rebuilt) {
      rebuildMonthControls(summaries);
      renderedMonthSignature = nextSignature;
    }

    monthControls.hidden = false;

    for (const [monthKey, button] of monthTabButtons.entries()) {
      const isCurrent = monthKey === activeMonth;
      button.classList.toggle("current", isCurrent);
      button.setAttribute("aria-selected", String(isCurrent));
      button.tabIndex = isCurrent ? 0 : -1;
    }

    monthSelect.value = activeMonth;

    const currentIndex = summaries.findIndex(
      (item) => item.month === activeMonth,
    );
    prevMonthButton.disabled = currentIndex <= 0;
    nextMonthButton.disabled =
      currentIndex < 0 || currentIndex >= summaries.length - 1;

    positionMonthIndicator(currentIndex, animateIndicator && !rebuilt);
    scrollActiveMonthIntoView(animateIndicator);
  }

  function animateListTransition(
    previousHeight: number,
    mode: ListAnimationMode,
  ): void {
    if (prefersReducedMotion()) {
      return;
    }

    const nextHeight = listStage.getBoundingClientRect().height;
    const duration = mode === "filter" ? 220 : 280;
    const easing = "cubic-bezier(0.2, 0.75, 0.25, 1)";

    if (Math.abs(nextHeight - previousHeight) >= 1) {
      const heightAnimation = listStage.animate(
        [
          { height: `${previousHeight}px` },
          { height: `${nextHeight}px` },
        ],
        { duration, easing },
      );
      listHeightAnimation = heightAnimation;
      heightAnimation.addEventListener(
        "finish",
        () => {
          if (listHeightAnimation === heightAnimation) {
            listHeightAnimation = null;
          }
        },
        { once: true },
      );
    }

    const startTransform =
      mode === "filter"
        ? "translateY(8px)"
        : `translateX(${mode === "forward" ? 24 : -24}px)`;
    const slideAnimation = transactionList.animate(
      [
        { opacity: mode === "filter" ? 0.3 : 0.2, transform: startTransform },
        { opacity: 1, transform: "translate(0, 0)" },
      ],
      { duration, easing },
    );
    listSlideAnimation = slideAnimation;
    slideAnimation.addEventListener(
      "finish",
      () => {
        if (listSlideAnimation === slideAnimation) {
          listSlideAnimation = null;
        }
      },
      { once: true },
    );
  }

  function syncSelectionSummary(): void {
    const selectedEntries = currentRecorteEntries.filter((entry) =>
      selectedEntryIds.has(entry.id),
    );
    const allScopeEntriesSelected =
      selectedEntryIds.size > 0 &&
      currentRecorteEntries.length > 0 &&
      selectedEntryIds.size === currentRecorteEntries.length;
    const fullySelectedDayDates = currentSummaryDayOptions
      .filter((day) =>
        day.count > 0 &&
        selectedEntries.filter((entry) => entry.date === day.date).length ===
          day.count,
      )
      .map((day) => day.date)
      .sort();
    let selectionTitle: string | null = null;
    if (fullySelectedDayDates.length > 0) {
      const fullDayIds = new Set(fullySelectedDayDates);
      const partiallySelectedCount = selectedEntries.filter(
        (entry) => !entry.date || !fullDayIds.has(entry.date),
      ).length;
      const dayText = formatSelectedDays(fullySelectedDayDates);
      selectionTitle =
        partiallySelectedCount === 0
          ? dayText
          : `${formatEntryCount(selectedEntries.length)} · ${dayText ?? ""}`;
    }
    syncSummaryPanel(
      currentSummaryPeriodLabel,
      selectedEntryIds.size > 0
        ? selectedEntries
        : currentRecorteEntries,
      currentSummaryDayOptions,
      currentSummaryToday,
      currentSummaryShowEmptyPeriod,
      selectedEntryIds.size > 0 && !allScopeEntriesSelected,
      selectionTitle,
    );
  }

  function syncSummaryPanel(
    periodLabel: string | null,
    periodEntries: readonly Pick<
      FinancialEntry,
      "direction" | "amountCents"
    >[],
    dayOptions: ReadonlyArray<{ date: string; count: number }>,
    today: string,
    showEmptyPeriod: boolean,
    isSelectionSummary = false,
    selectionTitle: string | null = null,
  ): void {
    if (!periodLabel || (periodEntries.length === 0 && !showEmptyPeriod)) {
      summaryPanel.hidden = true;
      ledgerWorkspace.classList.add("is-empty");
      jumpDaySelect.replaceChildren();
      jumpDaySelect.disabled = true;
      return;
    }

    summaryPanel.hidden = false;
    ledgerWorkspace.classList.remove("is-empty");
    summaryEyebrow.textContent = isSelectionSummary
      ? "Resumo parcial"
      : showEmptyPeriod
        ? "Resumo da semana"
        : "Resumo do mês";
    const nextSummaryTitle = isSelectionSummary
      ? (selectionTitle ??
        `${selectedEntryIds.size} ${selectedEntryIds.size === 1 ? "lançamento" : "lançamentos"}`)
      : formatMonthSummaryLabel(periodLabel);
    if (summaryMonthTitle.textContent !== nextSummaryTitle) {
      summaryMonthTitle.textContent = nextSummaryTitle;
      pulseElement(summaryMonthTitle);
    } else {
      summaryMonthTitle.textContent = nextSummaryTitle;
    }
    const balanceLabel = summaryValues.querySelector<HTMLElement>(
      ".ledger-summary-row.is-balance > span",
    );
    if (balanceLabel) {
      balanceLabel.textContent = isSelectionSummary
        ? "Saldo parcial"
        : showEmptyPeriod
          ? "Saldo da semana"
          : "Saldo do mês";
    }

    const incomeCents = sumEntriesCents(
      periodEntries.filter((entry) => entry.direction === "income"),
    );
    const expenseCents = sumEntriesCents(
      periodEntries.filter((entry) => entry.direction === "expense"),
    );
    const balanceCents = incomeCents - expenseCents;

    const nextIncomeText =
      incomeCents > 0
        ? formatSignedMoney(incomeCents)
        : formatMoney(moneyFromCents(0));
    const nextExpenseText =
      expenseCents > 0
        ? formatSignedMoney(-expenseCents)
        : formatMoney(moneyFromCents(0));
    const nextBalanceText = formatSignedMoney(balanceCents);
    balanceSummaryRow.value.classList.toggle("is-positive", balanceCents > 0);
    balanceSummaryRow.value.classList.toggle("is-negative", balanceCents < 0);
    if (incomeSummaryRow.value.textContent !== nextIncomeText) {
      incomeSummaryRow.value.textContent = nextIncomeText;
      pulseElement(incomeSummaryRow.value);
    } else {
      incomeSummaryRow.value.textContent = nextIncomeText;
    }
    if (expenseSummaryRow.value.textContent !== nextExpenseText) {
      expenseSummaryRow.value.textContent = nextExpenseText;
      pulseElement(expenseSummaryRow.value);
    } else {
      expenseSummaryRow.value.textContent = nextExpenseText;
    }
    if (balanceSummaryRow.value.textContent !== nextBalanceText) {
      balanceSummaryRow.value.textContent = nextBalanceText;
      pulseElement(balanceSummaryRow.value);
    } else {
      balanceSummaryRow.value.textContent = nextBalanceText;
    }
    const incomeCount = periodEntries.filter(
      (entry) => entry.direction === "income",
    ).length;
    const expenseCount = periodEntries.filter(
      (entry) => entry.direction === "expense",
    ).length;

    const filterCounts: Record<LedgerFilter, number> = {
      all: periodEntries.length,
      income: incomeCount,
      expense: expenseCount,
    };

    for (const [filterId, refs] of filterButtons.entries()) {
      const isCurrent = filterId === activeFilter;
      refs.button.classList.toggle("current", isCurrent);
      refs.button.setAttribute("aria-pressed", String(isCurrent));
      refs.count.textContent = String(filterCounts[filterId]);
    }

    jumpDaySelect.replaceChildren();
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent =
      dayOptions.length === 0 ? "Sem dias nesta visualização" : "Escolher dia...";
    jumpDaySelect.append(placeholder);
    for (const day of dayOptions) {
      const option = document.createElement("option");
      option.value = day.date;
      option.textContent = `${formatDayGroupLabel(day.date, today)} (${day.count})`;
      jumpDaySelect.append(option);
    }
    jumpDaySelect.value = "";
    jumpDaySelect.disabled = dayOptions.length === 0;
  }

  function selectMonth(nextMonth: string): void {
    if (nextMonth === selectedMonth) {
      return;
    }
    if (!currentMonthSummaries.some((item) => item.month === nextMonth)) {
      return;
    }
    selectedEntryIds.clear();
    syncSelectionControls();
    renderTransactions({ preferredMonth: nextMonth, animateSlide: true });
  }

  function setLedgerFilter(nextFilter: LedgerFilter): void {
    if (nextFilter === activeFilter) {
      return;
    }
    activeFilter = nextFilter;
    selectedEntryIds.clear();
    syncSelectionControls();
    renderTransactions({ animateFilter: true });
  }

  function setCategoryFilter(nextCategoryId: string): void {
    if (nextCategoryId === activeCategoryId) {
      return;
    }
    activeCategoryId = nextCategoryId;
    selectedEntryIds.clear();
    syncSelectionControls();
    renderTransactions({ animateFilter: true });
  }

  function syncSelectionControls(): void {
    const count = selectedEntryIds.size;
    selectionCount.textContent =
      count === 0
        ? "Nenhuma transação selecionada"
        : `${formatEntryCount(count)} selecionado${count === 1 ? "" : "s"}`;
    clearSelectionButton.hidden = count === 0;
    clearToolbarSelectionButton.hidden = count === 0;
    removeSelectedButton.hidden = count === 0;
    selectionToolbarActions.classList.toggle("is-selecting", count > 0);
    resultCount.classList.toggle("is-selection-mode", count > 0);
    resultCount.textContent =
      count > 0 ? "Modo de seleção" : currentResultCountText;
  }

  function clearSelection(): void {
    selectedEntryIds.clear();
    syncSelectionControls();
    for (const checkbox of transactionList.querySelectorAll<HTMLInputElement>(
      ".ledger-entry-selection input",
    )) {
      checkbox.checked = false;
      const description =
        checkbox
          .closest(".ledger-entry")
          ?.querySelector("h2")
          ?.textContent?.trim() || "transação";
      checkbox.setAttribute("aria-label", `Selecionar ${description}`);
      const selectionLabel =
        checkbox.closest(".ledger-entry-selection")?.querySelector("span");
      if (selectionLabel) {
        selectionLabel.textContent = "Selecionar";
      }
      checkbox.closest(".ledger-entry")?.classList.remove("is-selected");
    }
    syncDaySelectionCheckboxes();
    syncSelectionSummary();
  }

  function syncDaySelectionCheckboxes(): void {
    for (const separator of transactionList.querySelectorAll<HTMLElement>(
      ".ledger-day-separator",
    )) {
      const checkbox = separator.querySelector<HTMLInputElement>(
        ".ledger-day-selection input",
      );
      if (!checkbox) {
        continue;
      }
      const dayEntries = Array.from(
        transactionList.querySelectorAll<HTMLElement>(
          `.ledger-entry[data-day="${separator.dataset.day ?? ""}"]`,
        ),
      );
      const selectedCount = dayEntries.filter((row) =>
        selectedEntryIds.has(row.dataset.entryId ?? ""),
      ).length;
      checkbox.checked =
        dayEntries.length > 0 && selectedCount === dayEntries.length;
      checkbox.indeterminate =
        selectedCount > 0 && selectedCount < dayEntries.length;
    }
  }

  function jumpToDay(targetDay: string): void {
    if (!targetDay) {
      return;
    }
    const separator = Array.from(
      transactionList.querySelectorAll<HTMLElement>(".ledger-day-separator"),
    ).find((element) => element.dataset.day === targetDay);
    if (!separator) {
      return;
    }

    clearDayHighlight();
    separator.scrollIntoView({
      behavior: prefersReducedMotion() ? "auto" : "smooth",
      block: "start",
    });

    separator.classList.add("is-highlighted");
    for (const entryElement of transactionList.querySelectorAll<HTMLElement>(
      ".ledger-entry",
    )) {
      if (entryElement.dataset.day === targetDay) {
        entryElement.classList.add("is-highlighted");
      }
    }

    highlightTimeoutId = window.setTimeout(() => {
      clearDayHighlight();
    }, 1500);
  }

  function setStorageError(error: unknown, blockStorage: boolean): void {
    if (error instanceof TransactionStorageError) {
      storageError.textContent = error.message;
    } else if (error instanceof DOMException) {
      storageError.textContent =
        "O navegador não permitiu acessar os lançamentos salvos. Confira as permissões de armazenamento.";
    } else {
      throw error;
    }

    storageError.hidden = false;
    if (blockStorage) {
      storageReady = false;
      for (const control of quickAddControls) {
        control.setAttribute("aria-disabled", "true");
        if (control instanceof HTMLButtonElement) {
          control.disabled = true;
        } else {
          control.tabIndex = -1;
        }
      }
      monthToolbar.hidden = true;
      ledgerWorkspace.hidden = true;
      emptyState.hidden = true;
      transactionList.hidden = true;
      resultCount.textContent = "";
    }
  }

  function clearStorageError(): void {
    storageError.hidden = true;
    storageError.textContent = "";
    storageReady = true;
    monthToolbar.hidden = false;
    ledgerWorkspace.hidden = false;
    for (const control of quickAddControls) {
      control.removeAttribute("aria-disabled");
      if (control instanceof HTMLButtonElement) {
        control.disabled = false;
      } else {
        control.removeAttribute("tabindex");
      }
    }
  }

  function setFormError(message: string): void {
    formError.textContent = message;
    formError.hidden = false;
  }

  function clearFormError(): void {
    formError.textContent = "";
    formError.hidden = true;
  }

  function updateDirectionFields(): void {
    const isExpense = direction === "expense";
    dynamicFields.dataset.direction = direction;
    expenseCategoryField.hidden = !isExpense;
    categoryInput.disabled = !isExpense;
    categoryInput.required = isExpense;
    expenseDetailField.hidden = !isExpense;
    descriptionInput.disabled = !isExpense;
    incomeOriginField.hidden = isExpense;
    incomeOriginInput.disabled = isExpense;
    incomeOriginInput.required = !isExpense;
    incomeCategoryField.hidden = isExpense;
    incomeCategoryInput.disabled = isExpense;
    incomeCategoryInput.required = !isExpense;
    submitButton.disabled = false;
    submitButton.textContent = editingId
      ? "Salvar alterações"
      : isExpense
        ? "Adicionar gasto"
        : "Adicionar ganho";
  }

  function openForm(
    nextDirection: TransactionDirection,
    entry?: FinancialEntry,
  ): void {
    if (!storageReady) {
      return;
    }

    form.reset();
    syncCategoryOptions(
      categoryInput,
      "expense",
      entry?.direction === "expense" ? entry.categoryId : undefined,
    );
    syncCategoryOptions(
      incomeCategoryInput,
      "income",
      entry?.direction === "income"
        ? entry.categoryId
        : !entry && nextDirection === "income"
          ? "other-income"
          : undefined,
    );
    clearFormError();
    editingId = entry?.id ?? null;
    direction = entry?.direction ?? nextDirection;
    formTitle.textContent = editingId
      ? direction === "expense"
        ? "Editar gasto"
        : "Editar ganho"
      : direction === "expense"
        ? "Marcar gasto"
        : "Marcar ganho";
    updateDirectionFields();

    amountInput.value = entry
      ? `${Math.floor(entry.amountCents / 100)},${String(entry.amountCents % 100).padStart(2, "0")}`
      : "";
    dateInput.value = entry?.date ?? localToday();
    const savedTime = entry?.time;
    const hasSavedTime = Boolean(savedTime);
    timeToggle.checked = hasSavedTime || !entry;
    timeField.hidden = !timeToggle.checked;
    timeInput.disabled = !timeToggle.checked;
    timeInput.required = timeToggle.checked;
    timeInput.value = savedTime ?? (!entry ? localNowTime() : "");
    categoryInput.value =
      entry?.categoryId ?? categoryInput.options[0]?.value ?? "";
    descriptionInput.value =
      entry?.direction === "expense" ? entry.description : "";
    incomeOriginInput.value =
      entry?.direction === "income" ? entry.description : "";
    syncDateTimeLimits();

    dialog.showModal();
    amountInput.focus();
  }

  function commit(
    nextEntries: FinancialEntry[],
    successMessage: string,
    nextSuppressions = suppressedAutomaticOccurrenceIds,
    focusDate?: string,
  ): boolean {
    try {
      saveTransactions(nextEntries, storage, nextSuppressions);
    } catch (error) {
      setStorageError(error, error instanceof DOMException);
      return false;
    }

    entries = nextEntries;
    suppressedAutomaticOccurrenceIds = [...nextSuppressions];
    selectedEntryIds.clear();
    syncSelectionControls();
    clearStorageError();
    feedback.textContent = successMessage;
    feedback.hidden = false;
    const preferredMonth = focusDate
      ? (transactionMonthKey(focusDate) ?? undefined)
      : undefined;
    renderTransactions({
      preferredMonth,
      animateSlide: Boolean(preferredMonth),
    });
    notifyFinancialDataChanged();
    return true;
  }

  function renderDaySeparator(
    date: string,
    count: number,
    today: string,
    dayEntries: readonly FinancialEntry[],
  ): HTMLElement {
    const separator = document.createElement("div");
    separator.className = "ledger-day-separator";
    separator.dataset.day = date;
    separator.setAttribute("role", "presentation");

    const pill = document.createElement("span");
    pill.className = "ledger-day-pill";

    const selection = document.createElement("label");
    selection.className = "ledger-day-selection";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.setAttribute(
      "aria-label",
      `Selecionar lançamentos de ${formatDayGroupLabel(date, today)}`,
    );
    selection.append(checkbox);

    const label = document.createElement("span");
    label.className = "ledger-day-label";
    label.textContent = formatDayGroupLabel(date, today);

    const countText = document.createElement("span");
    countText.className = "ledger-day-count";
    countText.textContent = formatEntryCount(count);

    pill.append(selection, label, countText);
    checkbox.addEventListener("change", () => {
      for (const entry of dayEntries) {
        if (checkbox.checked) {
          selectedEntryIds.add(entry.id);
        } else {
          selectedEntryIds.delete(entry.id);
        }
      }
      for (const row of transactionList.querySelectorAll<HTMLElement>(
        `.ledger-entry[data-day="${date}"]`,
      )) {
        const entryCheckbox =
          row.querySelector<HTMLInputElement>(".ledger-entry-selection input");
        const selected = selectedEntryIds.has(row.dataset.entryId ?? "");
        if (entryCheckbox) {
          entryCheckbox.checked = selected;
        }
        row.classList.toggle("is-selected", selected);
        const selectionLabel =
          row.querySelector<HTMLElement>(".ledger-entry-selection > span");
        if (selectionLabel) {
          selectionLabel.textContent = selected ? "Selecionado" : "Selecionar";
        }
      }
      checkbox.indeterminate = false;
      syncSelectionControls();
      syncDaySelectionCheckboxes();
      syncSelectionSummary();
    });
    separator.append(pill);
    return separator;
  }

  function createCreditCardLink(): HTMLAnchorElement {
    const link = document.createElement("a");
    link.className = "entry-action card-projection-link";
    link.href = "#credit-cards";
    link.dataset.route = "credit-cards";
    link.textContent = "Ver cartões";
    link.setAttribute("aria-label", "Abrir cartões de crédito");
    return link;
  }

  function createSelectionCheckbox(
    entryId: string,
    description: string,
  ): HTMLLabelElement {
    const label = document.createElement("label");
    label.className = "ledger-entry-selection";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = selectedEntryIds.has(entryId);
    checkbox.setAttribute(
      "aria-label",
      `${checkbox.checked ? "Desmarcar" : "Selecionar"} ${description}`,
    );
    const selectionLabel = document.createElement("span");
    selectionLabel.textContent = checkbox.checked ? "Selecionado" : "Selecionar";
    label.append(checkbox, selectionLabel);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) {
        selectedEntryIds.add(entryId);
      } else {
        selectedEntryIds.delete(entryId);
      }
      const row = checkbox.closest<HTMLElement>(".ledger-entry");
      row?.classList.toggle("is-selected", checkbox.checked);
      checkbox.setAttribute(
        "aria-label",
        `${checkbox.checked ? "Desmarcar" : "Selecionar"} ${description}`,
      );
      selectionLabel.textContent = checkbox.checked
        ? "Selecionado"
        : "Selecionar";
      syncSelectionControls();
      syncDaySelectionCheckboxes();
      syncSelectionSummary();
    });
    return label;
  }

  function createEntryExpandToggle(
    row: HTMLElement,
    details: HTMLElement,
    actions: HTMLElement,
    description: string,
  ): HTMLButtonElement {
    const button = makeButton(
      "",
      "ledger-entry-expand-toggle",
      `Mostrar detalhes de ${description}`,
    );
    button.hidden = !mobileSummaryQuery.matches;
    button.setAttribute("aria-expanded", String(!mobileSummaryQuery.matches));
    button.setAttribute("aria-controls", `${details.id} ${actions.id}`);
    const label = document.createElement("span");
    label.textContent = "Detalhes";
    const chevron = createChevronIcon("next");
    button.append(label, chevron);
    if (!mobileSummaryQuery.matches) {
      row.classList.add("is-expanded");
    }
    button.addEventListener("click", () => {
      if (!mobileSummaryQuery.matches) {
        return;
      }
      const expanded = row.classList.toggle("is-expanded");
      button.setAttribute("aria-expanded", String(expanded));
      button.setAttribute(
        "aria-label",
        `${expanded ? "Ocultar" : "Mostrar"} detalhes de ${description}`,
      );
      label.textContent = expanded ? "Diminuir" : "Detalhes";
      const collapsedTime = row.querySelector<HTMLElement>(
        ".ledger-entry-collapsed-time",
      );
      if (collapsedTime) {
        collapsedTime.hidden = expanded;
      }
    });
    return button;
  }

  function renderEntry(
    entry: FinancialEntry,
    projection?: CreditCardTransactionProjection<FinancialEntry>,
  ): HTMLElement {
    const row = document.createElement("article");
    row.className = `ledger-entry ${entry.direction}${projection ? " is-credit-projection" : ""}`;
    row.dataset.day = entry.date;
    row.dataset.entryId = entry.id;
    row.setAttribute("role", "listitem");
    const selection = createSelectionCheckbox(entry.id, entry.description);
    row.classList.toggle("is-selected", selectedEntryIds.has(entry.id));

    const movementMark = document.createElement("span");
    movementMark.className = "ledger-entry-mark";
    movementMark.setAttribute("aria-hidden", "true");
    movementMark.textContent = entry.direction === "income" ? "+" : "−";

    const summary = document.createElement("div");
    summary.className = "ledger-entry-summary";
    const heading = document.createElement("h2");
    heading.textContent = entry.description;
    const details = document.createElement("p");
    const category =
      entry.direction === "income"
        ? entry.classification === "fixed"
          ? "Ganho fixo"
          : "Ganho"
        : categoryName(entry.categoryId) ?? "Gasto";
    const detailParts = projection
      ? [
          `Cartão · parcela ${projection.installmentSequence}/${projection.installmentCount}`,
          category,
          formatEntryDate(entry.date, entry.time),
          `Fatura ${formatMonthShortLabel(projection.statementMonth)}`,
        ]
      : [category, formatEntryDate(entry.date, entry.time)];
    details.textContent = detailParts.join(" · ");
    details.title = details.textContent;
    details.id = `ledger-entry-details-${crypto.randomUUID()}`;
    summary.append(heading, details);

    const amount = document.createElement("strong");
    amount.className = `ledger-entry-amount ${entry.direction}`;
    amount.textContent = `${entry.direction === "income" ? "+" : "−"} ${formatMoney(entry.amountCents)}`;

    const content = document.createElement("div");
    content.className = "ledger-entry-content";
    content.append(movementMark, summary, amount);

    const actions = document.createElement("div");
    actions.className = "ledger-entry-actions";
    actions.id = `ledger-entry-actions-${crypto.randomUUID()}`;
    if (projection) {
      actions.append(createCreditCardLink());
    } else if (entry.classification === "dynamic") {
      const editButton = makeButton(
        "Editar",
        "entry-action",
        `Editar ${entry.description}`,
      );
      editButton.addEventListener("click", () =>
        openForm(entry.direction, entry),
      );
      actions.append(editButton);
    }

    if (!projection) {
      const removeButton = makeButton(
        "Remover",
        "entry-action remove-action",
        `Remover ${entry.description}`,
      );
      removeButton.addEventListener("click", () => {
        if (!window.confirm(`Remover o lançamento “${entry.description}”?`)) {
          return;
        }
        const nextSuppressions = entry.autoGenerated
          ? [...new Set([...suppressedAutomaticOccurrenceIds, entry.id])]
          : suppressedAutomaticOccurrenceIds;
        commit(
          entries.filter((current) => current.id !== entry.id),
          "Lançamento removido.",
          nextSuppressions,
        );
      });
      actions.append(removeButton);
    }
    const expandToggle = createEntryExpandToggle(
      row,
      details,
      actions,
      entry.description,
    );
    const mobileFooter = document.createElement("div");
    mobileFooter.className = "ledger-entry-mobile-footer";
    mobileFooter.append(selection);
    if (entry.time) {
      const collapsedTime = document.createElement("span");
      collapsedTime.className = "ledger-entry-collapsed-time";
      collapsedTime.textContent = entry.time;
      collapsedTime.hidden = !mobileSummaryQuery.matches;
      mobileFooter.append(collapsedTime);
    }
    mobileFooter.append(actions, expandToggle);
    row.append(content, mobileFooter);
    return row;
  }

  function renderMonthlyCreditEntry(
    projection: CreditCardTransactionProjection<MonthlyReportingEntry>,
  ): HTMLElement {
    const { entry } = projection;
    const row = document.createElement("article");
    row.className = "ledger-entry expense is-credit-projection is-month-only";
    row.dataset.entryId = entry.id;
    row.setAttribute("role", "listitem");
    const selection = createSelectionCheckbox(entry.id, entry.description);
    row.classList.toggle("is-selected", selectedEntryIds.has(entry.id));

    const movementMark = document.createElement("span");
    movementMark.className = "ledger-entry-mark";
    movementMark.setAttribute("aria-hidden", "true");
    movementMark.textContent = "−";

    const summary = document.createElement("div");
    summary.className = "ledger-entry-summary";
    const heading = document.createElement("h2");
    heading.textContent = entry.description;
    const details = document.createElement("p");
    details.textContent = [
      `Cartão · Competência · parcela ${projection.installmentSequence}/${projection.installmentCount}`,
      categoryName(entry.categoryId) ?? "Outras saídas",
      `Fatura ${formatMonthLongLabel(entry.month)}`,
    ].join(" · ");
    details.title = details.textContent;
    details.id = `ledger-entry-details-${crypto.randomUUID()}`;
    summary.append(heading, details);

    const amount = document.createElement("strong");
    amount.className = "ledger-entry-amount expense";
    amount.textContent = `− ${formatMoney(entry.amountCents)}`;

    const content = document.createElement("div");
    content.className = "ledger-entry-content";
    content.append(movementMark, summary, amount);

    const actions = document.createElement("div");
    actions.className = "ledger-entry-actions";
    actions.id = `ledger-entry-actions-${crypto.randomUUID()}`;
    actions.append(createCreditCardLink());
    const expandToggle = createEntryExpandToggle(
      row,
      details,
      actions,
      entry.description,
    );
    const mobileFooter = document.createElement("div");
    mobileFooter.className = "ledger-entry-mobile-footer";
    mobileFooter.append(selection, actions, expandToggle);
    row.append(content, mobileFooter);
    return row;
  }

  function syncEmptyState(hasMonthEntries: boolean): void {
    if (!hasMonthEntries) {
      if (emptyEyebrow) {
        emptyEyebrow.textContent = defaultEmptyEyebrow;
      }
      if (emptyTitle) {
        emptyTitle.textContent = defaultEmptyTitle;
      }
      if (emptyCopy) {
        emptyCopy.textContent = defaultEmptyCopy;
      }
      clearFilterButton.hidden = true;
      return;
    }

    if (emptyEyebrow) {
      emptyEyebrow.textContent = "Filtro ativo";
    }
    if (emptyTitle) {
      emptyTitle.textContent = "Nenhum lançamento neste filtro.";
    }
    if (emptyCopy) {
      const periodDescription = lastSevenDaysOnly
        ? "nos últimos 7 dias."
        : "neste mês.";
      const categoryNameText =
        activeCategoryId === "all"
          ? null
          : categoryName(activeCategoryId);
      if (categoryNameText) {
        emptyCopy.textContent =
          `Não há lançamentos da categoria “${categoryNameText}” ${periodDescription}`;
      } else {
        emptyCopy.textContent =
          activeFilter === "income"
            ? `Não há entradas registradas ${periodDescription}`
            : activeFilter === "expense"
              ? `Não há saídas registradas ${periodDescription}`
              : lastSevenDaysOnly
                ? "Não há lançamentos nos últimos 7 dias."
                : "Não há lançamentos neste mês.";
      }
    }
    clearFilterButton.hidden = false;
  }

  function renderTransactions(options?: {
    preferredMonth?: string;
    animateSlide?: boolean;
    animateFilter?: boolean;
  }): void {
    if (!storageReady) {
      return;
    }

    syncCategoryFilterOptions();
    clearDayHighlight();

    const today = localToday();
    const settledEntries = getSettledEntries();
    const dailyProjections = reportingDataReady
      ? selectCreditCardTransactionProjections(
          creditLedger,
          reportingBasis,
          "daily",
        )
      : [];
    const monthlyProjections = reportingDataReady
      ? selectCreditCardTransactionProjections(
          creditLedger,
          reportingBasis,
          "monthly",
        )
      : [];
    const monthCounts = new Map(
      listTransactionMonths(settledEntries).map(({ month, count }) => [
        month,
        count,
      ]),
    );
    for (const projection of monthlyProjections) {
      const month = projection.entry.month;
      monthCounts.set(month, (monthCounts.get(month) ?? 0) + 1);
    }
    const monthSummaries = [...monthCounts]
      .map(([month, count]) => ({ month, count }))
      .sort((left, right) => left.month.localeCompare(right.month));
    const availableMonths = monthSummaries.map((item) => item.month);
    const todayMonth = today.slice(0, 7);
    const previousMonth = selectedMonth;
    const preferredMonth =
      options?.preferredMonth ?? selectedMonth ?? todayMonth;
    const nextMonth = resolveTransactionMonth(availableMonths, preferredMonth);
    const monthChanged =
      previousMonth !== null &&
      nextMonth !== null &&
      previousMonth !== nextMonth;
    const shouldSlide =
      Boolean(
        options?.animateSlide ||
          (previousMonth && !availableMonths.includes(previousMonth)),
      ) &&
      monthChanged &&
      !transactionList.hidden;
    const shouldFilterAnimate =
      Boolean(options?.animateFilter) && !transactionList.hidden;
    const shouldAnimate = shouldSlide || shouldFilterAnimate;
    const previousHeight = shouldAnimate
      ? listStage.getBoundingClientRect().height
      : 0;

    if (shouldAnimate || previousMonth !== nextMonth) {
      clearListAnimations();
    }

    selectedMonth = nextMonth;

    const monthOrdinaryEntries = filterTransactions(settledEntries, {
      direction: "all",
      classification: "all",
      status: "settled",
      categoryId: "all",
      search: "",
      month: nextMonth ?? undefined,
    });
    const dateFrom = localDateDaysAgo(today, 6);
    const ordinaryPeriodEntries = lastSevenDaysOnly
      ? filterTransactions(settledEntries, {
          direction: "all",
          classification: "all",
          status: "settled",
          categoryId: "all",
          search: "",
          dateFrom,
          dateTo: today,
        })
      : monthOrdinaryEntries;
    const creditDailyEntries = dailyProjections
      .filter(({ entry }) =>
        lastSevenDaysOnly
          ? entry.date >= dateFrom && entry.date <= today
          : nextMonth !== null && transactionMonthKey(entry.date) === nextMonth,
      )
      .map(({ entry }) => entry);
    const creditMonthlyEntries =
      !lastSevenDaysOnly && reportingBasis === "accrual"
        ? monthlyProjections.filter(
            ({ entry }) => entry.month === nextMonth,
          )
        : [];
    const periodEntries = [
      ...ordinaryPeriodEntries,
      ...creditDailyEntries,
      ...creditMonthlyEntries.map(({ entry }) => entry),
    ];
    const categoryPeriodEntries =
      activeCategoryId === "all"
        ? periodEntries
        : periodEntries.filter(
            (entry) => entry.categoryId === activeCategoryId,
          );
    const datedEntries = [...ordinaryPeriodEntries, ...creditDailyEntries];

    const filteredEntries = filterTransactions(datedEntries, {
      direction:
        activeFilter === "income" || activeFilter === "expense"
          ? activeFilter
          : "all",
      classification: "all",
      status: "settled",
      categoryId: activeCategoryId,
      search: "",
      ...(lastSevenDaysOnly ? {} : { month: nextMonth ?? undefined }),
      sortOrder: oldestFirst ? "oldest-first" : "newest-first",
    });
    const filteredMonthlyEntries = creditMonthlyEntries
      .filter(
        ({ entry }) =>
          (activeFilter === "all" || entry.direction === activeFilter) &&
          (activeCategoryId === "all" ||
            entry.categoryId === activeCategoryId),
      )
      .sort((left, right) =>
        left.entry.description.localeCompare(right.entry.description, "pt-BR"),
      );
    if (oldestFirst) {
      filteredMonthlyEntries.reverse();
    }

    const groupedChildren: HTMLElement[] = [];
    const dayOptions: Array<{ date: string; count: number }> = [];
    const dailyProjectionById = new Map(
      dailyProjections.map((projection) => [projection.entry.id, projection]),
    );
    let index = 0;
    while (index < filteredEntries.length) {
      const first = filteredEntries[index]!;
      const dayKey = first.date;
      const dayEntries: FinancialEntry[] = [];
      while (
        index < filteredEntries.length &&
        filteredEntries[index]!.date === dayKey
      ) {
        dayEntries.push(filteredEntries[index]!);
        index += 1;
      }
      dayOptions.push({ date: dayKey, count: dayEntries.length });
      groupedChildren.push(
        renderDaySeparator(dayKey, dayEntries.length, today, dayEntries),
      );
      for (const entry of dayEntries) {
        groupedChildren.push(
          renderEntry(entry, dailyProjectionById.get(entry.id)),
        );
      }
    }

    if (filteredMonthlyEntries.length > 0) {
      const separator = document.createElement("div");
      separator.className = "ledger-credit-month-heading";
      separator.setAttribute("role", "presentation");
      const label = document.createElement("span");
      label.textContent = "Parcelas no mês da fatura";
      const count = document.createElement("span");
      count.className = "ledger-day-count";
      count.textContent = formatEntryCount(filteredMonthlyEntries.length);
      separator.append(label, count);
      groupedChildren.push(separator);
      for (const projection of filteredMonthlyEntries) {
        groupedChildren.push(renderMonthlyCreditEntry(projection));
      }
    }

    reportingNote.hidden = !reportingDataReady;
    reportingNote.textContent =
      reportingBasis === "accrual"
        ? lastSevenDaysOnly
          ? "Competência: parcelas sem data diária não aparecem em “Últimos 7 dias”."
          : "Competência: parcelas aparecem no mês da fatura, sem data diária."
        : "Caixa: parcelas aparecem na data em que a fatura foi paga.";

    syncMonthControls(monthSummaries, nextMonth, shouldSlide);
    monthControls.hidden = lastSevenDaysOnly || monthControls.hidden;
    currentSummaryPeriodLabel = lastSevenDaysOnly
      ? "Últimos 7 dias"
      : nextMonth
        ? formatMonthLongLabel(nextMonth)
        : null;
    currentSummaryDayOptions = dayOptions;
    currentSummaryToday = today;
    currentSummaryShowEmptyPeriod = lastSevenDaysOnly;
    currentRecorteEntries = categoryPeriodEntries;
    syncSelectionSummary();
    transactionList.replaceChildren(...groupedChildren);
    syncDaySelectionCheckboxes();
    transactionList.hidden = groupedChildren.length === 0;
    const hasEntriesInPeriod =
      categoryPeriodEntries.length > 0 ||
      (lastSevenDaysOnly && monthlyProjections.length > 0);
    syncEmptyState(
      lastSevenDaysOnly
        ? settledEntries.length > 0 || monthlyProjections.length > 0
        : hasEntriesInPeriod,
    );
    emptyState.hidden = groupedChildren.length > 0;

    const visibleCount =
      filteredEntries.length + filteredMonthlyEntries.length;
    if (selectedEntryIds.size > 0) {
      currentResultCountText =
        (activeFilter === "all" && activeCategoryId === "all") ||
        categoryPeriodEntries.length === 0
          ? formatEntryCount(visibleCount)
          : `${visibleCount} de ${formatEntryCount(categoryPeriodEntries.length)}`;
    } else {
      currentResultCountText =
        (activeFilter === "all" && activeCategoryId === "all") ||
        categoryPeriodEntries.length === 0
          ? formatEntryCount(visibleCount)
          : `${visibleCount} de ${formatEntryCount(categoryPeriodEntries.length)}`;
    }
    syncSelectionControls();

    if (shouldSlide && previousMonth && nextMonth) {
      animateListTransition(
        previousHeight,
        nextMonth > previousMonth ? "forward" : "backward",
      );
    } else if (shouldFilterAnimate && groupedChildren.length > 0) {
      animateListTransition(previousHeight, "filter");
    }
  }

  function readFormEntry(): FinancialEntry | null {
    const parsedAmount = parseBrlMoney(amountInput.value);
    if (parsedAmount === null) {
      setFormError("Informe um valor válido, por exemplo 125,50.");
      return null;
    }
    if (parsedAmount <= 0) {
      setFormError("O valor deve ser maior que zero.");
      return null;
    }

    const today = localToday();
    if (!isValidLocalDate(dateInput.value)) {
      setFormError("Informe uma data válida.");
      return null;
    }
    if (dateInput.value > today) {
      setFormError(
        "Não é possível registrar uma transação em uma data futura. Para valores previstos, use Mensalidades.",
      );
      return null;
    }

    if (timeToggle.checked) {
      if (!isValidLocalTime(timeInput.value)) {
        setFormError("Informe um horário válido ou desmarque essa opção.");
        return null;
      }
      if (dateInput.value === today && timeInput.value > localNowTime()) {
        setFormError(
          "Não é possível registrar uma transação em um horário futuro.",
        );
        return null;
      }
    }

    let description: string;
    let categoryId: string;
    if (direction === "expense") {
      const category = transactionCategories.expense.find(
        (item) => item.id === categoryInput.value,
      );
      const retainedCategoryId =
        editingId &&
        entries.some(
          (item) =>
            item.id === editingId && item.categoryId === categoryInput.value,
        )
          ? categoryInput.value
          : null;
      if (!category && !retainedCategoryId) {
        setFormError("Selecione uma categoria para o gasto.");
        return null;
      }
      const selectedCategoryId = category?.id ?? retainedCategoryId;
      if (!selectedCategoryId) {
        setFormError("Selecione uma categoria para o gasto.");
        return null;
      }
      categoryId = selectedCategoryId;
      description = descriptionInput.value.trim();
      if (!description) {
        description = category?.label ?? categoryName(categoryId) ?? "Gasto";
      }
    } else {
      description = incomeOriginInput.value.trim();
      if (!description) {
        setFormError("Informe o nome ou a origem deste ganho.");
        return null;
      }
      const category = transactionCategories.income.find(
        (item) => item.id === incomeCategoryInput.value,
      );
      const retainedCategoryId =
        editingId &&
        entries.some(
          (item) =>
            item.id === editingId &&
            item.categoryId === incomeCategoryInput.value,
        )
          ? incomeCategoryInput.value
          : null;
      if (!category && !retainedCategoryId) {
        setFormError("Selecione uma categoria para o ganho.");
        return null;
      }
      const selectedCategoryId = category?.id ?? retainedCategoryId;
      if (!selectedCategoryId) {
        setFormError("Selecione uma categoria para o ganho.");
        return null;
      }
      categoryId = selectedCategoryId;
    }

    return {
      id: editingId ?? crypto.randomUUID(),
      description,
      amountCents: parsedAmount,
      direction,
      classification: "dynamic",
      categoryId,
      date: dateInput.value,
      ...(timeToggle.checked ? { time: timeInput.value } : {}),
      status: "settled",
    };
  }

  function syncAutomaticEntries(): void {
    refreshReportingInputs();
    if (!storageReady) {
      return;
    }

    try {
      const currentState = loadTransactionState(storage);
      entries = currentState.entries;
      suppressedAutomaticOccurrenceIds =
        currentState.suppressedAutomaticOccurrenceIds;
      clearStorageError();
      renderTransactions();
    } catch (error) {
      setStorageError(error, true);
      return;
    }
    if (!fixedTemplateCatalog.isAvailable()) {
      return;
    }

    const today = localToday();
    const templates = [
      ...fixedTemplateCatalog.getTemplates("expense"),
      ...fixedTemplateCatalog.getTemplates("income"),
    ];
    const created = generateAutomaticEntries(
      templates,
      entries,
      suppressedAutomaticOccurrenceIds,
      today,
    );

    if (created.length > 0) {
      commit(
        [...entries, ...created],
        `${created.length} lançamento${created.length === 1 ? "" : "s"} fixo${created.length === 1 ? "" : "s"} adicionado${created.length === 1 ? "" : "s"} automaticamente.`,
      );
    }
  }

  try {
    const transactionState = loadTransactionState(storage);
    entries = transactionState.entries;
    suppressedAutomaticOccurrenceIds =
      transactionState.suppressedAutomaticOccurrenceIds;
  } catch (error) {
    setStorageError(error, true);
  }

  prevMonthButton.addEventListener("click", () => {
    const currentIndex = currentMonthSummaries.findIndex(
      (item) => item.month === selectedMonth,
    );
    const target =
      currentIndex > 0 ? currentMonthSummaries[currentIndex - 1] : undefined;
    if (target) {
      selectMonth(target.month);
    }
  });

  nextMonthButton.addEventListener("click", () => {
    const currentIndex = currentMonthSummaries.findIndex(
      (item) => item.month === selectedMonth,
    );
    const target =
      currentIndex >= 0 ? currentMonthSummaries[currentIndex + 1] : undefined;
    if (target) {
      selectMonth(target.month);
    }
  });

  monthSelect.addEventListener("change", () => {
    selectMonth(monthSelect.value);
  });

  for (const [filterId, refs] of filterButtons.entries()) {
    refs.button.addEventListener("click", () => {
      setLedgerFilter(filterId);
    });
  }

  sortToggle.addEventListener("change", () => {
    oldestFirst = sortToggle.checked;
    selectedEntryIds.clear();
    syncSelectionControls();
    renderTransactions({ animateFilter: true });
  });

  lastSevenDaysToggle.addEventListener("change", () => {
    lastSevenDaysOnly = lastSevenDaysToggle.checked;
    selectedEntryIds.clear();
    syncSelectionControls();
    renderTransactions({ animateFilter: true });
  });

  categoryFilterSelect.addEventListener("change", () => {
    setCategoryFilter(categoryFilterSelect.value);
  });

  removeSelectedButton.addEventListener("click", () => {
    const removableEntries = entries.filter((entry) =>
      selectedEntryIds.has(entry.id),
    );
    if (removableEntries.length === 0) {
      window.alert(
        "Os itens selecionados são parcelas de cartão ou não podem ser removidos em lote.",
      );
      return;
    }
    if (
      !window.confirm(
        `Remover ${formatEntryCount(removableEntries.length)} selecionado${removableEntries.length === 1 ? "" : "s"}?`,
      )
    ) {
      return;
    }
    const removableIds = new Set(removableEntries.map((entry) => entry.id));
    const nextSuppressions = new Set(suppressedAutomaticOccurrenceIds);
    for (const entry of removableEntries) {
      if (entry.autoGenerated) {
        nextSuppressions.add(entry.id);
      }
    }
    commit(
      entries.filter((entry) => !removableIds.has(entry.id)),
      `${formatEntryCount(removableEntries.length)} removido${removableEntries.length === 1 ? "" : "s"}.`,
      [...nextSuppressions],
    );
  });

  clearSelectionButton.addEventListener("click", clearSelection);
  clearToolbarSelectionButton.addEventListener("click", clearSelection);

  clearFilterButton.addEventListener("click", () => {
    const hasActiveFilter =
      activeFilter !== "all" ||
      activeCategoryId !== "all" ||
      lastSevenDaysOnly;
    activeFilter = "all";
    activeCategoryId = "all";
    lastSevenDaysOnly = false;
    categoryFilterSelect.value = "all";
    lastSevenDaysToggle.checked = false;
    selectedEntryIds.clear();
    syncSelectionControls();
    if (hasActiveFilter) {
      renderTransactions({ animateFilter: true });
    }
  });

  jumpDaySelect.addEventListener("change", () => {
    const targetDay = jumpDaySelect.value;
    jumpDaySelect.value = "";
    jumpToDay(targetDay);
  });

  monthTrack.addEventListener("keydown", (event) => {
    if (currentMonthSummaries.length === 0) {
      return;
    }
    const currentIndex = currentMonthSummaries.findIndex(
      (item) => item.month === selectedMonth,
    );
    if (currentIndex < 0) {
      return;
    }

    let targetIndex = currentIndex;
    if (event.key === "ArrowLeft") {
      targetIndex = Math.max(0, currentIndex - 1);
    } else if (event.key === "ArrowRight") {
      targetIndex = Math.min(
        currentMonthSummaries.length - 1,
        currentIndex + 1,
      );
    } else if (event.key === "Home") {
      targetIndex = 0;
    } else if (event.key === "End") {
      targetIndex = currentMonthSummaries.length - 1;
    } else {
      return;
    }

    const target = currentMonthSummaries[targetIndex];
    if (!target) {
      return;
    }
    event.preventDefault();
    selectMonth(target.month);
    monthTabButtons.get(target.month)?.focus();
  });

  for (const control of quickAddControls) {
    control.addEventListener("click", () => {
      const selectedDirection = control.dataset.openEntry;
      if (selectedDirection !== "income" && selectedDirection !== "expense") {
        throw new Error("O botão de lançamento possui um tipo inválido.");
      }
      openForm(selectedDirection);
    });
  }

  for (const button of closeButtons) {
    button.addEventListener("click", () => dialog.close());
  }

  dateInput.addEventListener("input", syncDateTimeLimits);
  dateInput.addEventListener("change", syncDateTimeLimits);

  timeToggle.addEventListener("change", () => {
    timeField.hidden = !timeToggle.checked;
    timeInput.disabled = !timeToggle.checked;
    timeInput.required = timeToggle.checked;
    if (timeToggle.checked) {
      if (!timeInput.value) {
        timeInput.value = localNowTime();
      }
      syncDateTimeLimits();
      timeInput.focus();
    } else {
      timeInput.value = "";
      timeInput.removeAttribute("max");
    }
  });

  form.addEventListener("input", clearFormError);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    clearFormError();
    syncDateTimeLimits();
    const entry = readFormEntry();
    if (!entry) {
      return;
    }

    const nextEntries = editingId
      ? entries.map((current) => (current.id === editingId ? entry : current))
      : [...entries, entry];
    const message = editingId
      ? "Lançamento atualizado."
      : direction === "income"
        ? "Ganho adicionado."
        : "Gasto adicionado.";
    if (
      commit(
        nextEntries,
        message,
        suppressedAutomaticOccurrenceIds,
        entry.date,
      )
    ) {
      dialog.close();
    }
  });

  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) {
      dialog.close();
    }
  });

  updateDirectionFields();
  syncDateTimeLimits();
  refreshReportingInputs();
  renderTransactions();
  fixedTemplateCatalog.subscribe(syncAutomaticEntries);
  window.addEventListener(financialDataChangedEvent, syncAutomaticEntries);
  window.addEventListener("storage", (event) => {
    const key = event.key;
    if (
      key === creditLedgerStorageKey ||
      key === reportingBasisStorageKey ||
      key?.endsWith(`:${creditLedgerStorageKey}`) ||
      key?.endsWith(`:${reportingBasisStorageKey}`)
    ) {
      syncAutomaticEntries();
    }
  });
  window.addEventListener("focus", syncAutomaticEntries);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      syncAutomaticEntries();
    }
  });
  syncAutomaticEntries();
}