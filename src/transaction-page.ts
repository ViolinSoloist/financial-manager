import { categoryName, transactionCategories } from "./domain/categories";
import { generateAutomaticEntries } from "./domain/automatic-entries";
import {
  addMoney,
  formatMoney,
  moneyFromCents,
  parseBrlMoney,
} from "./domain/money";
import {
  financialDataChangedEvent,
  notifyFinancialDataChanged,
} from "./financial-data-events";
import type {
  FinancialEntry,
  FixedEntryTemplate,
  TransactionClassification,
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
  loadTransactionState,
  saveTransactions,
  TransactionStorageError,
} from "./storage/transaction-repository";
import type { KeyValueStorage } from "./storage/transaction-repository";
import type { FixedTemplateCatalog } from "./fixed-templates-page";

type EntryKind = TransactionClassification;
type SummaryMode = "settled" | "all";
type LedgerFilter = "all" | "pending" | "income" | "expense";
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
  return capitalize(formatted);
}

function formatMonthShortLabel(monthKey: string): string {
  const formatted = new Intl.DateTimeFormat("pt-BR", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
    .format(new Date(`${monthKey}-15T12:00:00.000Z`))
    .replace(/\./g, "")
    .replace(/\s+de\s+/gi, " ");
  return capitalize(formatted);
}

function formatEntryCount(count: number): string {
  return `${count} ${count === 1 ? "lançamento" : "lançamentos"}`;
}

function formatSignedMoney(cents: number): string {
  if (cents === 0) {
    return formatMoney(moneyFromCents(0));
  }
  const sign = cents > 0 ? "+" : "−";
  return `${sign} ${formatMoney(moneyFromCents(Math.abs(cents)))}`;
}

function sumEntriesCents(entries: readonly FinancialEntry[]): number {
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
  const formNote = requiredElement<HTMLElement>("#transaction-form-note");
  const dynamicFields =
    requiredElement<HTMLFieldSetElement>("#dynamic-entry-fields");
  const kindToggle =
    requiredElement<HTMLElement>(".transaction-kind-toggle");
  const fixedFields =
    requiredElement<HTMLFieldSetElement>("#fixed-entry-fields");
  const kindButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>("[data-entry-kind]"),
  );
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
  const fixedTemplateSelect = requiredElement<HTMLSelectElement>(
    "#fixed-template-select",
  );
  const fixedTemplateLabel =
    requiredElement<HTMLElement>("#fixed-template-label");
  const fixedTemplateEmpty = requiredElement<HTMLElement>(
    "#fixed-template-empty",
  );
  const fixedTemplateEmptyMessage = requiredElement<HTMLElement>(
    "#fixed-template-empty-message",
  );
  const formError = requiredElement<HTMLElement>("#transaction-form-error");
  const storageError = requiredElement<HTMLElement>(
    "#transaction-storage-error",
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
  monthToolbar.append(monthControls, resultCount);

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

  const summaryToggle = document.createElement("div");
  summaryToggle.className = "ledger-summary-toggle";
  summaryToggle.dataset.mode = "settled";
  summaryToggle.setAttribute("role", "group");
  summaryToggle.setAttribute("aria-label", "Base de cálculo do resumo");

  const summaryIndicator = document.createElement("span");
  summaryIndicator.className = "ledger-summary-indicator";
  summaryIndicator.setAttribute("aria-hidden", "true");

  const summarySettledButton = document.createElement("button");
  summarySettledButton.type = "button";
  summarySettledButton.className = "current";
  summarySettledButton.dataset.summaryMode = "settled";
  summarySettledButton.setAttribute("aria-pressed", "true");
  summarySettledButton.textContent = "Realizado";

  const summaryAllButton = document.createElement("button");
  summaryAllButton.type = "button";
  summaryAllButton.dataset.summaryMode = "all";
  summaryAllButton.setAttribute("aria-pressed", "false");
  summaryAllButton.textContent = "Total";

  summaryToggle.append(
    summaryIndicator,
    summarySettledButton,
    summaryAllButton,
  );

  const summaryModeNote = document.createElement("p");
  summaryModeNote.className = "ledger-summary-mode-note";

  const summaryValues = document.createElement("div");
  summaryValues.className = "ledger-summary-values";

  const makeSummaryRow = (
    labelText: string,
    modifier: string,
  ): { row: HTMLDivElement; value: HTMLElement } => {
    const row = document.createElement("div");
    row.className = `ledger-summary-row ${modifier}`;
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

  const summaryPendingNote = document.createElement("p");
  summaryPendingNote.className = "ledger-summary-pending-note";
  summaryPendingNote.hidden = true;

  const filterDivider = document.createElement("div");
  filterDivider.className = "ledger-summary-divider";
  filterDivider.setAttribute("aria-hidden", "true");

  const filterSection = document.createElement("div");
  filterSection.className = "ledger-summary-section";
  const filterLabel = document.createElement("span");
  filterLabel.className = "ledger-summary-label";
  filterLabel.textContent = "Filtrar lista";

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
    { id: "pending", label: "Pendentes" },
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
  filterSection.append(filterLabel, filterGrid);

  const jumpDivider = document.createElement("div");
  jumpDivider.className = "ledger-summary-divider";
  jumpDivider.setAttribute("aria-hidden", "true");

  const jumpSection = document.createElement("div");
  jumpSection.className = "ledger-summary-section";
  const jumpLabel = document.createElement("label");
  jumpLabel.className = "ledger-summary-label";
  jumpLabel.htmlFor = "ledger-jump-day";
  jumpLabel.textContent = "Ir para dia";
  const jumpDaySelect = document.createElement("select");
  jumpDaySelect.id = "ledger-jump-day";
  jumpDaySelect.className = "ledger-jump-select";
  jumpSection.append(jumpLabel, jumpDaySelect);

  summaryPanel.append(
    summaryHeader,
    summaryToggle,
    summaryModeNote,
    summaryValues,
    summaryPendingNote,
    filterDivider,
    filterSection,
    jumpDivider,
    jumpSection,
  );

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

  for (const category of transactionCategories.expense) {
    const option = document.createElement("option");
    option.value = category.id;
    option.textContent = category.label;
    categoryInput.append(option);
  }

  let entries: FinancialEntry[] = [];
  let suppressedAutomaticOccurrenceIds: string[] = [];
  let storageReady = true;
  let editingId: string | null = null;
  let direction: TransactionDirection = "expense";
  let kind: EntryKind = "dynamic";
  let summaryMode: SummaryMode = "settled";
  let activeFilter: LedgerFilter = "all";
  let dialogResizeAnimation: Animation | null = null;
  let listHeightAnimation: Animation | null = null;
  let listSlideAnimation: Animation | null = null;
  let summaryValueAnimation: Animation | null = null;
  let highlightTimeoutId: number | null = null;
  let selectedMonth: string | null = null;
  let currentMonthSummaries: TransactionMonthSummary[] = [];
  let renderedMonthSignature = "";
  let monthTabButtons = new Map<string, HTMLButtonElement>();
  let indicatorFrameId: number | null = null;

  function clearDialogResizeAnimation(): void {
    dialogResizeAnimation?.cancel();
    dialogResizeAnimation = null;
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

  function animateSummaryValues(): void {
    if (prefersReducedMotion()) {
      return;
    }
    summaryValueAnimation?.cancel();
    const animation = summaryValues.animate(
      [
        { opacity: 0.45, transform: "translateY(3px)" },
        { opacity: 1, transform: "translateY(0)" },
      ],
      {
        duration: 200,
        easing: "cubic-bezier(0.2, 0.75, 0.25, 1)",
      },
    );
    summaryValueAnimation = animation;
    animation.addEventListener(
      "finish",
      () => {
        if (summaryValueAnimation === animation) {
          summaryValueAnimation = null;
        }
      },
      { once: true },
    );
  }

  function syncSummaryPanel(
    monthKey: string | null,
    monthEntries: readonly FinancialEntry[],
    dayOptions: ReadonlyArray<{ date: string; count: number }>,
    today: string,
    animateValues: boolean,
  ): void {
    if (!monthKey || monthEntries.length === 0) {
      summaryPanel.hidden = true;
      ledgerWorkspace.classList.add("is-empty");
      jumpDaySelect.replaceChildren();
      jumpDaySelect.disabled = true;
      return;
    }

    summaryPanel.hidden = false;
    ledgerWorkspace.classList.remove("is-empty");
    summaryMonthTitle.textContent = formatMonthLongLabel(monthKey);

    summaryToggle.dataset.mode = summaryMode;
    const isSettled = summaryMode === "settled";
    summarySettledButton.classList.toggle("current", isSettled);
    summarySettledButton.setAttribute("aria-pressed", String(isSettled));
    summaryAllButton.classList.toggle("current", !isSettled);
    summaryAllButton.setAttribute("aria-pressed", String(!isSettled));
    summaryModeNote.textContent = isSettled
      ? "Somente pagos e recebidos."
      : "Inclui valores pendentes do mês.";

    const scopedEntries = isSettled
      ? monthEntries.filter((entry) => entry.status === "settled")
      : monthEntries;
    const incomeCents = sumEntriesCents(
      scopedEntries.filter((entry) => entry.direction === "income"),
    );
    const expenseCents = sumEntriesCents(
      scopedEntries.filter((entry) => entry.direction === "expense"),
    );
    const balanceCents = incomeCents - expenseCents;

    incomeSummaryRow.value.textContent =
      incomeCents > 0
        ? formatSignedMoney(incomeCents)
        : formatMoney(moneyFromCents(0));
    expenseSummaryRow.value.textContent =
      expenseCents > 0
        ? formatSignedMoney(-expenseCents)
        : formatMoney(moneyFromCents(0));
    balanceSummaryRow.value.textContent = formatSignedMoney(balanceCents);
    balanceSummaryRow.value.classList.toggle("is-positive", balanceCents > 0);
    balanceSummaryRow.value.classList.toggle("is-negative", balanceCents < 0);

    if (animateValues) {
      animateSummaryValues();
    }

    const pendingCount = monthEntries.filter(
      (entry) => entry.status === "pending",
    ).length;
    const incomeCount = monthEntries.filter(
      (entry) => entry.direction === "income",
    ).length;
    const expenseCount = monthEntries.filter(
      (entry) => entry.direction === "expense",
    ).length;

    const pendingPhrase = `${pendingCount} ${pendingCount === 1 ? "pendente" : "pendentes"}`;
    summaryPendingNote.textContent =
      pendingCount === 0
        ? ""
        : isSettled
          ? `${pendingPhrase} fora deste cálculo.`
          : `Inclui ${pendingPhrase} do mês.`;
    summaryPendingNote.hidden = pendingCount === 0;

    const filterCounts: Record<LedgerFilter, number> = {
      all: monthEntries.length,
      pending: pendingCount,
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
    renderTransactions({ preferredMonth: nextMonth, animateSlide: true });
  }

  function setSummaryMode(nextMode: SummaryMode): void {
    if (nextMode === summaryMode) {
      return;
    }
    summaryMode = nextMode;
    renderTransactions({ animateSummary: true });
  }

  function setLedgerFilter(nextFilter: LedgerFilter): void {
    if (nextFilter === activeFilter) {
      return;
    }
    activeFilter = nextFilter;
    renderTransactions({ animateFilter: true });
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
    fixedTemplateLabel.textContent = isExpense
      ? "Conta ou pagamento único"
      : "Ganho fixo";
    updateFixedTemplateOptions();
  }

  function updateFixedTemplateOptions(selectedId?: string): void {
    fixedTemplateSelect.replaceChildren();
    fixedTemplateEmpty.hidden = true;
    fixedTemplateSelect.hidden = false;

    if (!fixedTemplateCatalog.isAvailable()) {
      fixedTemplateEmptyMessage.textContent =
        "Não foi possível carregar seus modelos fixos.";
      fixedTemplateEmpty.hidden = false;
      fixedTemplateSelect.hidden = true;
      fixedTemplateSelect.disabled = true;
      fixedTemplateSelect.required = false;
      return;
    }

    const templates = getManualTemplates(direction);
    if (templates.length === 0) {
      fixedTemplateEmptyMessage.textContent =
        direction === "expense"
          ? "Nenhuma conta ou pagamento único está disponível para lançamento."
          : "Nenhum ganho fixo manual ou recebimento único está disponível.";
      fixedTemplateEmpty.hidden = false;
      fixedTemplateSelect.hidden = true;
      fixedTemplateSelect.disabled = true;
      fixedTemplateSelect.required = false;
      return;
    }

    const prompt = document.createElement("option");
    prompt.value = "";
    prompt.textContent =
      direction === "expense"
        ? "Escolha uma conta ou pagamento único"
        : "Escolha um ganho ou recebimento único";
    fixedTemplateSelect.append(prompt);
    for (const template of templates) {
      const option = document.createElement("option");
      option.value = template.id;
      option.textContent = `${template.name} — ${formatMoney(template.amountCents)}`;
      fixedTemplateSelect.append(option);
    }

    fixedTemplateSelect.value = selectedId ?? "";
    fixedTemplateSelect.disabled = false;
    fixedTemplateSelect.required = true;
  }

  function getManualTemplates(
    selectedDirection: TransactionDirection,
  ): FixedEntryTemplate[] {
    return fixedTemplateCatalog
      .getTemplates(selectedDirection)
      .filter((template) => {
        if (
          template.kind === "bill" &&
          template.expiresOn &&
          template.expiresOn < localToday()
        ) {
          return false;
        }
        if (
          template.kind === "subscription" ||
          (template.kind === "fixed-income" && template.autoGenerate)
        ) {
          return false;
        }
        if (
          template.kind === "one-time-expense" ||
          template.kind === "one-time-income"
        ) {
          return !entries.some(
            (entry) => entry.fixedTemplateId === template.id,
          );
        }
        return true;
      });
  }

  function updateEntryKind(nextKind: EntryKind): void {
    kind = nextKind;
    const isDynamic = kind === "dynamic";
    kindToggle.dataset.selected = kind;
    dynamicFields.hidden = !isDynamic;
    dynamicFields.disabled = !isDynamic;
    fixedFields.hidden = isDynamic;
    fixedFields.disabled = isDynamic;

    for (const button of kindButtons) {
      const isCurrent = button.dataset.entryKind === kind;
      button.classList.toggle("current", isCurrent);
      button.setAttribute("aria-pressed", String(isCurrent));
    }

    submitButton.disabled =
      !isDynamic &&
      (!fixedTemplateCatalog.isAvailable() ||
        getManualTemplates(direction).length === 0);
    submitButton.textContent = isDynamic
      ? direction === "expense"
        ? "Adicionar gasto"
        : "Adicionar ganho"
      : direction === "expense"
        ? "Lançar conta"
        : "Lançar ganho fixo";
    formNote.hidden = isDynamic;
    if (!isDynamic) {
      formNote.textContent =
        "O valor vem do modelo escolhido. O lançamento ficará pendente para você confirmar depois.";
    }
  }

  function updateEntryKindWithAnimation(nextKind: EntryKind): void {
    if (!dialog.open || kind === nextKind || prefersReducedMotion()) {
      updateEntryKind(nextKind);
      return;
    }

    clearDialogResizeAnimation();
    const startingHeight = dialog.getBoundingClientRect().height;
    updateEntryKind(nextKind);
    const endingHeight = dialog.getBoundingClientRect().height;
    if (Math.abs(endingHeight - startingHeight) < 1) {
      return;
    }

    const animation = dialog.animate(
      [{ height: `${startingHeight}px` }, { height: `${endingHeight}px` }],
      {
        duration: 280,
        easing: "cubic-bezier(0.2, 0.75, 0.25, 1)",
      },
    );
    dialogResizeAnimation = animation;
    animation.addEventListener(
      "finish",
      () => {
        if (dialogResizeAnimation === animation) {
          dialogResizeAnimation = null;
        }
      },
      { once: true },
    );
  }

  function openForm(
    nextDirection: TransactionDirection,
    entry?: FinancialEntry,
  ): void {
    if (!storageReady) {
      return;
    }

    form.reset();
    clearFormError();
    editingId = entry?.id ?? null;
    direction = entry?.direction ?? nextDirection;
    const initialKind = entry?.classification ?? "dynamic";
    formTitle.textContent =
      direction === "expense" ? "Marcar gasto" : "Marcar ganho";
    updateDirectionFields();
    updateEntryKind(initialKind);

    amountInput.value = entry
      ? `${Math.floor(entry.amountCents / 100)},${String(entry.amountCents % 100).padStart(2, "0")}`
      : "";
    dateInput.value = entry?.date ?? localToday();
    timeToggle.checked = Boolean(entry?.time);
    timeField.hidden = !entry?.time;
    timeInput.disabled = !entry?.time;
    timeInput.required = Boolean(entry?.time);
    timeInput.value = entry?.time ?? "";
    categoryInput.value = entry?.categoryId ?? categoryInput.value;
    descriptionInput.value =
      entry?.direction === "expense" ? entry.description : "";
    incomeOriginInput.value =
      entry?.direction === "income" ? entry.description : "";
    updateFixedTemplateOptions(entry?.fixedTemplateId);

    if (kind === "fixed") {
      updateEntryKind("fixed");
    }

    dialog.showModal();
    if (kind === "dynamic") {
      amountInput.focus();
    } else {
      fixedTemplateSelect.focus();
    }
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
  ): HTMLElement {
    const separator = document.createElement("div");
    separator.className = "ledger-day-separator";
    separator.dataset.day = date;
    separator.setAttribute("role", "presentation");

    const pill = document.createElement("span");
    pill.className = "ledger-day-pill";

    const label = document.createElement("span");
    label.className = "ledger-day-label";
    label.textContent = formatDayGroupLabel(date, today);

    const countText = document.createElement("span");
    countText.className = "ledger-day-count";
    countText.textContent = formatEntryCount(count);

    pill.append(label, countText);
    separator.append(pill);
    return separator;
  }

  function renderEntry(entry: FinancialEntry): HTMLElement {
    const row = document.createElement("article");
    row.className = `ledger-entry ${entry.direction}`;
    row.dataset.day = entry.date;
    row.setAttribute("role", "listitem");

    const movementMark = document.createElement("span");
    movementMark.className = "ledger-entry-mark";
    movementMark.setAttribute("aria-hidden", "true");
    movementMark.textContent = entry.direction === "income" ? "+" : "−";

    const summary = document.createElement("div");
    summary.className = "ledger-entry-summary";
    const heading = document.createElement("h2");
    heading.textContent = entry.description;
    const details = document.createElement("p");
    const detailParts = [
      entry.direction === "income"
        ? entry.classification === "fixed"
          ? "Ganho fixo"
          : "Ganho"
        : categoryName(entry.categoryId) ?? "Gasto",
      formatEntryDate(entry.date, entry.time),
    ];
    details.textContent = detailParts.join(" · ");
    summary.append(heading, details);

    const status = document.createElement("span");
    status.className = `ledger-status ${entry.status}`;
    status.textContent =
      entry.status === "pending"
        ? entry.direction === "income"
          ? "A receber"
          : "Pendente"
        : entry.direction === "income"
          ? "Recebido"
          : "Pago";

    const amount = document.createElement("strong");
    amount.className = `ledger-entry-amount ${entry.direction}`;
    amount.textContent = `${entry.direction === "income" ? "+" : "−"} ${formatMoney(entry.amountCents)}`;

    const content = document.createElement("div");
    content.className = "ledger-entry-content";
    content.append(movementMark, summary, status, amount);

    const actions = document.createElement("div");
    actions.className = "ledger-entry-actions";
    if (entry.status === "pending") {
      const settleButton = makeButton(
        entry.direction === "income" ? "Marcar recebido" : "Marcar pago",
        "entry-action primary-action",
        entry.direction === "income"
          ? `Marcar ${entry.description} como recebido`
          : `Marcar ${entry.description} como pago`,
      );
      settleButton.addEventListener("click", () => {
        const nextEntries = entries.map((current) =>
          current.id === entry.id
            ? { ...current, status: "settled" as const }
            : current,
        );
        commit(
          nextEntries,
          entry.direction === "income"
            ? "Ganho marcado como recebido."
            : "Gasto marcado como pago.",
        );
      });
      actions.append(settleButton);
    }

    if (entry.classification === "dynamic") {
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
    row.append(content, actions);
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
      emptyCopy.textContent =
        activeFilter === "pending"
          ? "Não há lançamentos pendentes neste mês."
          : activeFilter === "income"
            ? "Não há entradas registradas neste mês."
            : "Não há saídas registradas neste mês.";
    }
    clearFilterButton.hidden = false;
  }

  function renderTransactions(options?: {
    preferredMonth?: string;
    animateSlide?: boolean;
    animateFilter?: boolean;
    animateSummary?: boolean;
  }): void {
    if (!storageReady) {
      return;
    }

    clearDayHighlight();

    const today = localToday();
    const monthSummaries = listTransactionMonths(entries);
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

    const monthEntries = filterTransactions(entries, {
      direction: "all",
      classification: "all",
      status: "all",
      categoryId: "all",
      search: "",
      month: nextMonth ?? undefined,
    });

    const filteredEntries = filterTransactions(monthEntries, {
      direction:
        activeFilter === "income" || activeFilter === "expense"
          ? activeFilter
          : "all",
      classification: "all",
      status: activeFilter === "pending" ? "pending" : "all",
      categoryId: "all",
      search: "",
      month: nextMonth ?? undefined,
    });

    const groupedChildren: HTMLElement[] = [];
    const dayOptions: Array<{ date: string; count: number }> = [];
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
        renderDaySeparator(dayKey, dayEntries.length, today),
      );
      for (const entry of dayEntries) {
        groupedChildren.push(renderEntry(entry));
      }
    }

    syncMonthControls(monthSummaries, nextMonth, shouldSlide);
    syncSummaryPanel(
      nextMonth,
      monthEntries,
      dayOptions,
      today,
      Boolean(options?.animateSummary),
    );
    transactionList.replaceChildren(...groupedChildren);
    transactionList.hidden = filteredEntries.length === 0;
    syncEmptyState(monthEntries.length > 0);
    emptyState.hidden = filteredEntries.length > 0;

    resultCount.textContent =
      activeFilter === "all" || monthEntries.length === 0
        ? formatEntryCount(filteredEntries.length)
        : `${filteredEntries.length} de ${formatEntryCount(monthEntries.length)}`;

    if (shouldSlide && previousMonth && nextMonth) {
      animateListTransition(
        previousHeight,
        nextMonth > previousMonth ? "forward" : "backward",
      );
    } else if (shouldFilterAnimate && filteredEntries.length > 0) {
      animateListTransition(previousHeight, "filter");
    }
  }

  function readFormEntry(): FinancialEntry | null {
    let amountCents: FinancialEntry["amountCents"];
    let description: string;
    let categoryId: string;
    let status: FinancialEntry["status"];
    let fixedTemplateId: string | undefined;
    let selectedTemplate: FixedEntryTemplate | undefined;

    if (kind === "dynamic") {
      const parsedAmount = parseBrlMoney(amountInput.value);
      if (parsedAmount === null) {
        setFormError("Informe um valor válido, por exemplo 125,50.");
        return null;
      }
      if (parsedAmount <= 0) {
        setFormError("O valor deve ser maior que zero.");
        return null;
      }
      amountCents = parsedAmount;

      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateInput.value)) {
        setFormError("Informe uma data válida.");
        return null;
      }
      if (timeToggle.checked && !timeInput.value) {
        setFormError("Informe o horário ou desmarque essa opção.");
        return null;
      }

      if (direction === "expense") {
        const category = transactionCategories.expense.find(
          (item) => item.id === categoryInput.value,
        );
        if (!category) {
          setFormError("Selecione uma categoria para o gasto.");
          return null;
        }
        categoryId = category.id;
        description = descriptionInput.value.trim() || category.label;
      } else {
        description = incomeOriginInput.value.trim();
        if (!description) {
          setFormError("Informe o nome ou a origem deste ganho.");
          return null;
        }
        categoryId = "other-income";
      }
      status = "settled";
    } else {
      const template = getManualTemplates(direction).find(
        (item) => item.id === fixedTemplateSelect.value,
      );
      if (!template) {
        setFormError("Escolha um compromisso disponível.");
        return null;
      }
      selectedTemplate = template;
      amountCents = template.amountCents;
      description = template.name;
      categoryId = template.categoryId;
      status = "pending";
      fixedTemplateId = template.id;
    }

    return {
      id: editingId ?? crypto.randomUUID(),
      description,
      amountCents,
      direction,
      classification: kind,
      categoryId,
      date:
        kind === "dynamic"
          ? dateInput.value
          : selectedTemplate?.kind === "one-time-expense" ||
              selectedTemplate?.kind === "one-time-income"
            ? selectedTemplate.dueOn
            : localToday(),
      ...(kind === "dynamic" && timeToggle.checked
        ? { time: timeInput.value }
        : {}),
      status,
      ...(fixedTemplateId ? { fixedTemplateId } : {}),
    };
  }

  function syncAutomaticEntries(): void {
    if (!storageReady || !fixedTemplateCatalog.isAvailable()) {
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

  summarySettledButton.addEventListener("click", () => {
    setSummaryMode("settled");
  });

  summaryAllButton.addEventListener("click", () => {
    setSummaryMode("all");
  });

  for (const [filterId, refs] of filterButtons.entries()) {
    refs.button.addEventListener("click", () => {
      setLedgerFilter(filterId);
    });
  }

  clearFilterButton.addEventListener("click", () => {
    setLedgerFilter("all");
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

  for (const button of kindButtons) {
    button.addEventListener("click", () => {
      const selectedKind = button.dataset.entryKind;
      if (selectedKind !== "dynamic" && selectedKind !== "fixed") {
        throw new Error("O tipo de lançamento possui uma opção inválida.");
      }
      clearFormError();
      if (selectedKind === "fixed") {
        updateFixedTemplateOptions();
      }
      updateEntryKindWithAnimation(selectedKind);
      if (selectedKind === "fixed") {
        fixedTemplateSelect.focus();
      } else {
        amountInput.focus();
      }
    });
  }

  for (const button of closeButtons) {
    button.addEventListener("click", () => dialog.close());
  }

  dialog.addEventListener("close", clearDialogResizeAnimation);

  timeToggle.addEventListener("change", () => {
    timeField.hidden = !timeToggle.checked;
    timeInput.disabled = !timeToggle.checked;
    timeInput.required = timeToggle.checked;
    if (timeToggle.checked) {
      timeInput.focus();
    } else {
      timeInput.value = "";
    }
  });

  form.addEventListener("input", clearFormError);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    clearFormError();
    const entry = readFormEntry();
    if (!entry) {
      return;
    }

    const nextEntries = editingId
      ? entries.map((current) => (current.id === editingId ? entry : current))
      : [...entries, entry];
    const message = editingId
      ? "Lançamento atualizado."
      : kind === "fixed"
        ? "Lançamento fixo adicionado como pendente."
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
  updateEntryKind("dynamic");
  renderTransactions();
  fixedTemplateCatalog.subscribe(syncAutomaticEntries);
  window.addEventListener(financialDataChangedEvent, syncAutomaticEntries);
  window.addEventListener("focus", syncAutomaticEntries);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      syncAutomaticEntries();
    }
  });
  syncAutomaticEntries();
}