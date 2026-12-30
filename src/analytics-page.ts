import { calculatePeriodTotals } from "./domain/calculations";
import {
  monthlyReportingEntriesAsFinancialEntries,
  selectReportingEntries,
} from "./domain/credit-cards";
import {
  compareWithPreviousMonth,
  dailyFinancialFlow,
  expensesByCategory,
  financialInsights,
  listAnalyticsMonths,
  monthlyFinancialFlow,
} from "./domain/analytics";
import type { AnalyticsMonthOption } from "./domain/analytics";
import type { DateRange } from "./domain/date-range";
import { dashboardPeriodRange } from "./dashboard-periods";
import { addMoney, formatMoney, moneyFromCents } from "./domain/money";
import type {
  FinancialEntry,
  FixedEntryTemplate,
  LocalDate,
  ReportingBasis,
} from "./domain/model";
import { monthlyEquivalentCents } from "./domain/fixed-template-schedule";
import { financialDataChangedEvent } from "./financial-data-events";
import { renderPointLineChart } from "./point-line-chart";
import type { FixedTemplateCatalog } from "./fixed-templates-page";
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

type MoneyCents = ReturnType<typeof moneyFromCents>;

interface ActivePeriodContext {
  readonly availableMonths: readonly AnalyticsMonthOption[];
  readonly selectedOption: AnalyticsMonthOption | null;
  readonly range: DateRange;
  readonly referenceDate: LocalDate;
  readonly isCurrent: boolean;
  readonly periodCaption: string;
}

interface DonutSliceInput {
  readonly label: string;
  readonly amountCents: MoneyCents;
}

interface DonutSlice {
  readonly label: string;
  readonly amountCents: MoneyCents;
  readonly percentageText: string;
  readonly color: string;
  readonly isGrouped: boolean;
  readonly groupedCount: number;
  readonly groupedLabels: readonly string[];
}

interface DonutWidgetElements {
  readonly eyebrow: HTMLElement;
  readonly headerTotal: HTMLElement;
  readonly content: HTMLElement;
  readonly donut: HTMLElement;
  readonly donutTotal: HTMLElement;
  readonly list: HTMLUListElement;
  readonly groupedNote: HTMLElement;
  readonly empty: HTMLElement;
}

const MAX_DONUT_SLICES = 6;

const EXPENSE_DONUT_PALETTE = [
  "#7A241E",
  "#A83B32",
  "#C95A4E",
  "#DB8378",
  "#E9ABA3",
  "#F0CEC9",
] as const;
const EXPENSE_OTHER_COLOR = "#A89795";

const INCOME_DONUT_PALETTE = [
  "#124D38",
  "#1B6B4F",
  "#2F8A68",
  "#58A889",
  "#8BC5AE",
  "#B7DDD0",
] as const;
const INCOME_OTHER_COLOR = "#8FA69D";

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

function chartMonthLabel(month: LocalDate): string {
  const [year, monthNumber] = month.split("-").map(Number);
  const name = new Intl.DateTimeFormat("pt-BR", {
    month: "short",
    timeZone: "UTC",
  })
    .format(new Date(Date.UTC(year, monthNumber - 1, 1)))
    .replace(/\./g, "");
  return `${name}/${String(year).slice(-2)}`;
}

function normalizeLabelKey(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, " ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR");
}

function formatSlicePercent(amountCents: number, totalCents: number): string {
  if (totalCents <= 0 || amountCents <= 0) {
    return "0%";
  }
  const percentage = (amountCents / totalCents) * 100;
  if (percentage < 1) {
    return "<1%";
  }
  return `${Math.round(percentage)}%`;
}

function buildConicGradient(
  slices: readonly DonutSlice[],
  totalCents: number,
): string {
  if (totalCents <= 0 || slices.length === 0) {
    return "var(--bg-subtle)";
  }
  let cursor = 0;
  const stops = slices.map((slice, index) => {
    const start = cursor;
    const isLast = index === slices.length - 1;
    const end = isLast
      ? 100
      : Math.min(100, start + (slice.amountCents / totalCents) * 100);
    cursor = end;
    return `${slice.color} ${start.toFixed(4)}% ${end.toFixed(4)}%`;
  });
  return `conic-gradient(${stops.join(", ")})`;
}

function buildDonutSlices(
  items: readonly DonutSliceInput[],
  palette: readonly string[],
  otherColor: string,
  fallbackOtherLabel: string,
): {
  readonly slices: DonutSlice[];
  readonly totalCents: MoneyCents;
  readonly groupedCount: number;
  readonly groupedLabel: string;
} {
  const sorted = items
    .filter((item) => item.amountCents > 0)
    .sort(
      (first, second) =>
        second.amountCents - first.amountCents ||
        first.label.localeCompare(second.label, "pt-BR"),
    );

  const totalCents = sorted.reduce(
    (sum, item) => addMoney(sum, item.amountCents),
    moneyFromCents(0),
  );

  if (sorted.length === 0) {
    return {
      slices: [],
      totalCents,
      groupedCount: 0,
      groupedLabel: "Outros",
    };
  }

  if (sorted.length <= MAX_DONUT_SLICES) {
    return {
      slices: sorted.map((item, index) => ({
        label: item.label,
        amountCents: item.amountCents,
        percentageText: formatSlicePercent(item.amountCents, totalCents),
        color: palette[index % palette.length],
        isGrouped: false,
        groupedCount: 0,
        groupedLabels: [],
      })),
      totalCents,
      groupedCount: 0,
      groupedLabel: "Outros",
    };
  }

  const head = sorted.slice(0, MAX_DONUT_SLICES - 1);
  const tail = sorted.slice(MAX_DONUT_SLICES - 1);
  const hasOutrosInHead = head.some(
    (item) => normalizeLabelKey(item.label) === "outros",
  );
  const groupedLabel = hasOutrosInHead ? fallbackOtherLabel : "Outros";
  const tailTotalCents = tail.reduce(
    (sum, item) => addMoney(sum, item.amountCents),
    moneyFromCents(0),
  );

  const slices: DonutSlice[] = head.map((item, index) => ({
    label: item.label,
    amountCents: item.amountCents,
    percentageText: formatSlicePercent(item.amountCents, totalCents),
    color: palette[index % palette.length],
    isGrouped: false,
    groupedCount: 0,
    groupedLabels: [],
  }));

  slices.push({
    label: `${groupedLabel} (${tail.length})`,
    amountCents: tailTotalCents,
    percentageText: formatSlicePercent(tailTotalCents, totalCents),
    color: otherColor,
    isGrouped: true,
    groupedCount: tail.length,
    groupedLabels: tail.map((item) => item.label),
  });

  return {
    slices,
    totalCents,
    groupedCount: tail.length,
    groupedLabel,
  };
}

function incomeSourcesByOrigin(
  entries: readonly FinancialEntry[],
  range: DateRange,
): DonutSliceInput[] {
  const buckets = new Map<
    string,
    {
      label: string;
      dominantAmount: number;
      amountCents: MoneyCents;
    }
  >();

  for (const entry of entries) {
    if (
      entry.direction !== "income" ||
      entry.status !== "settled" ||
      entry.date < range.startOn ||
      entry.date > range.endOn ||
      entry.amountCents <= 0
    ) {
      continue;
    }

    const cleaned = entry.description.trim().replace(/\s+/g, " ");
    const displayLabel = cleaned || "Sem identificação";
    const key = normalizeLabelKey(displayLabel);
    const existing = buckets.get(key);

    if (!existing) {
      buckets.set(key, {
        label: displayLabel,
        dominantAmount: entry.amountCents,
        amountCents: entry.amountCents,
      });
      continue;
    }

    existing.amountCents = addMoney(existing.amountCents, entry.amountCents);
    if (entry.amountCents > existing.dominantAmount) {
      existing.label = displayLabel;
      existing.dominantAmount = entry.amountCents;
    }
  }

  return Array.from(buckets.values())
    .map((bucket) => ({
      label: bucket.label,
      amountCents: bucket.amountCents,
    }))
    .sort(
      (first, second) =>
        second.amountCents - first.amountCents ||
        first.label.localeCompare(second.label, "pt-BR"),
    );
}

function comparePeriodTotals(current: MoneyCents, previous: MoneyCents): string {
  if (current === previous) {
    return "Sem variação";
  }
  if (previous === 0) {
    return "Sem base anterior";
  }
  const delta = current - previous;
  const percentage = Math.round((Math.abs(delta) / previous) * 100);
  return `${delta > 0 ? "+" : "−"}${percentage}% (${delta > 0 ? "+" : "−"}${formatMoney(moneyFromCents(Math.abs(delta)))})`;
}

export function initializeAnalyticsPage(
  fixedTemplateCatalog: FixedTemplateCatalog,
  storage: KeyValueStorage = window.localStorage,
): void {
  const errorMessage = requiredElement<HTMLElement>("#analytics-data-error");
  const incomeTotal = requiredElement<HTMLElement>("#analytics-income-total");
  const expenseTotal = requiredElement<HTMLElement>("#analytics-expense-total");
  const netTotal = requiredElement<HTMLElement>("#analytics-net-total");
  const expenseHeading =
    requiredElement<HTMLElement>("#analytics-expense-heading");
  const netHeading = requiredElement<HTMLElement>("#analytics-net-heading");
  const netDescription =
    requiredElement<HTMLElement>("#analytics-net-description");
  const incomePeriod = requiredElement<HTMLElement>("#analytics-income-period");
  const expensePeriod = requiredElement<HTMLElement>("#analytics-expense-period");
  const rangeButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>("[data-analytics-months]"),
  );
  const trendCaption = requiredElement<HTMLElement>("#analytics-trend-caption");
  const trendTitle = requiredElement<HTMLElement>("#analytics-trend-title");
  const basisLabel = requiredElement<HTMLElement>("#analytics-basis-label");
  const monthlyChart = requiredElement<SVGSVGElement>("#analytics-month-chart");
  const monthlyChartEmpty = requiredElement<HTMLElement>("#analytics-month-chart-empty");
  const seriesButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>("[data-analytics-series]"),
  );
  const legendIncome = requiredElement<HTMLElement>("#analytics-legend-income");
  const legendExpense = requiredElement<HTMLElement>("#analytics-legend-expense");
  const legendNet = requiredElement<HTMLElement>("#analytics-legend-net");

  const expenseDonut: DonutWidgetElements = {
    eyebrow: requiredElement<HTMLElement>("#analytics-category-eyebrow"),
    headerTotal: requiredElement<HTMLElement>("#analytics-category-total"),
    content: requiredElement<HTMLElement>("#analytics-category-content"),
    donut: requiredElement<HTMLElement>("#analytics-category-donut"),
    donutTotal: requiredElement<HTMLElement>("#analytics-category-donut-total"),
    list: requiredElement<HTMLUListElement>("#analytics-category-list"),
    groupedNote: requiredElement<HTMLElement>("#analytics-category-grouped-note"),
    empty: requiredElement<HTMLElement>("#analytics-category-empty"),
  };
  const expenseDonutTotalLabel = requiredElement<HTMLElement>(
    "#analytics-category-total-label",
  );

  const incomeDonut: DonutWidgetElements = {
    eyebrow: requiredElement<HTMLElement>("#analytics-income-source-eyebrow"),
    headerTotal: requiredElement<HTMLElement>("#analytics-income-source-total"),
    content: requiredElement<HTMLElement>("#analytics-income-source-content"),
    donut: requiredElement<HTMLElement>("#analytics-income-source-donut"),
    donutTotal: requiredElement<HTMLElement>("#analytics-income-source-donut-total"),
    list: requiredElement<HTMLUListElement>("#analytics-income-source-list"),
    groupedNote: requiredElement<HTMLElement>("#analytics-income-source-grouped-note"),
    empty: requiredElement<HTMLElement>("#analytics-income-source-empty"),
  };

  const comparisonEyebrow = requiredElement<HTMLElement>("#analytics-comparison-eyebrow");
  const comparisonList = requiredElement<HTMLElement>("#analytics-comparison");
  const comparisonEmpty = requiredElement<HTMLElement>("#analytics-comparison-empty");
  const fixedIncome = requiredElement<HTMLElement>("#analytics-fixed-income");
  const fixedExpense = requiredElement<HTMLElement>("#analytics-fixed-expense");
  const fixedNet = requiredElement<HTMLElement>("#analytics-fixed-net");
  const insightsList = requiredElement<HTMLUListElement>("#analytics-insights-list");

  // Month selector inserted dynamically without requiring extra markup in index.html.
  const monthToolbar = document.createElement("div");
  monthToolbar.className = "analytics-month-toolbar";
  monthToolbar.hidden = true;

  const monthPicker = document.createElement("div");
  monthPicker.className = "analytics-month-picker";

  const monthLabel = document.createElement("label");
  monthLabel.className = "analytics-month-label";
  monthLabel.htmlFor = "analytics-month-select";
  monthLabel.textContent = "Mês analisado";

  const monthSelect = document.createElement("select");
  monthSelect.id = "analytics-month-select";
  monthSelect.className = "analytics-month-select";
  monthPicker.append(monthLabel, monthSelect);

  const monthMeta = document.createElement("p");
  monthMeta.className = "analytics-month-meta";
  monthMeta.hidden = true;

  monthToolbar.append(monthPicker, monthMeta);

  const summaryGrid = incomeTotal.closest(".analytics-summary-grid");
  const pageIntro = summaryGrid
    ?.closest(".app-page")
    ?.querySelector<HTMLElement>(".page-intro");
  if (pageIntro) {
    pageIntro.classList.add("analytics-page-intro");
    const introControls = pageIntro.querySelector<HTMLElement>(".intro-controls");
    (introControls ?? pageIntro).append(monthToolbar);
  } else if (summaryGrid) {
    summaryGrid.before(monthToolbar);
  } else {
    errorMessage.after(monthToolbar);
  }

  let entries: FinancialEntry[] = [];
  let creditLedger: CreditLedgerData = {
    cards: [],
    purchases: [],
    installments: [],
    payments: [],
  };
  let reportingBasis: ReportingBasis = "cash";
  let entriesAvailable = true;
  let creditLedgerAvailable = true;
  let reportingBasisAvailable = true;
  let monthsToShow: 7 | 30 | 6 | 12 = 6;
  let seriesMode: "movements" | "net" = "movements";
  let selectedMonthKey: string | null = null;
  let renderedMonthSignature = "";

  function reportingAvailable(): boolean {
    return entriesAvailable && creditLedgerAvailable && reportingBasisAvailable;
  }

  function reportingEntries(granularity: "daily" | "monthly"): FinancialEntry[] {
    if (!reportingAvailable()) {
      return [];
    }
    if (granularity === "daily") {
      return selectReportingEntries(
        entries,
        creditLedger,
        reportingBasis,
        "daily",
      );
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

  function currentTemplates(): FixedEntryTemplate[] {
    return [
      ...fixedTemplateCatalog.getTemplates("expense"),
      ...fixedTemplateCatalog.getTemplates("income"),
    ];
  }

  function currentActiveContext(today: LocalDate): ActivePeriodContext {
    const availableMonths = reportingAvailable()
      ? listAnalyticsMonths(reportingEntries("monthly"), today, 1)
      : [];
    const currentMonthKey = today.slice(0, 7);
    const matchingSelection = selectedMonthKey
      ? availableMonths.find((item) => item.month === selectedMonthKey)
      : undefined;
    const selectedOption =
      matchingSelection ??
      availableMonths.find((item) => item.month === currentMonthKey) ??
      availableMonths.at(-1) ??
      null;

    selectedMonthKey = selectedOption?.month ?? null;

    if (selectedOption) {
      return {
        availableMonths,
        selectedOption,
        range: selectedOption.range,
        referenceDate: selectedOption.referenceDate,
        isCurrent: selectedOption.isCurrent,
        periodCaption: selectedOption.isCurrent
          ? dashboardPeriodRange("month", today).label
          : `${selectedOption.shortLabel} · mês completo`,
      };
    }

    const fallbackRange = dashboardPeriodRange("month", today);
    return {
      availableMonths,
      selectedOption: null,
      range: fallbackRange,
      referenceDate: today,
      isCurrent: true,
      periodCaption: fallbackRange.label,
    };
  }

  function syncMonthSelect(context: ActivePeriodContext): void {
    if (
      !reportingAvailable() ||
      context.availableMonths.length === 0 ||
      !context.selectedOption
    ) {
      renderedMonthSignature = "";
      monthToolbar.hidden = true;
      monthSelect.replaceChildren();
      monthSelect.disabled = true;
      monthMeta.hidden = true;
      return;
    }

    const signature = context.availableMonths
      .map(
        (item) => `${item.month}:${item.isCurrent ? 1 : 0}:${item.settledCount}`,
      )
      .join("|");

    if (signature !== renderedMonthSignature) {
      renderedMonthSignature = signature;
      monthSelect.replaceChildren(
        ...context.availableMonths.map((item) => {
          const option = document.createElement("option");
          option.value = item.month;
          option.textContent = item.isCurrent
            ? `${item.label} (atual)`
            : item.label;
          return option;
        }),
      );
    }

    monthToolbar.hidden = false;
    monthSelect.value = context.selectedOption.month;
    monthSelect.disabled = context.availableMonths.length <= 1;

    const settledCount = context.selectedOption.settledCount;
    const settledText = `${settledCount} ${settledCount === 1 ? "item contabilizado" : "itens contabilizados"}`;
    if (context.availableMonths.length <= 1) {
      monthMeta.textContent =
        "Outros meses aparecem quando houver movimentações contabilizadas.";
      monthMeta.classList.remove("is-historical");
      monthMeta.hidden = false;
    } else if (!context.selectedOption.isCurrent) {
      monthMeta.textContent = `Mês completo · ${settledText}`;
      monthMeta.classList.add("is-historical");
      monthMeta.hidden = false;
    } else {
      monthMeta.textContent = reportingBasis === "accrual"
        ? `Mês atual · ${settledText}`
        : `Parcial · ${settledText}`;
      monthMeta.classList.remove("is-historical");
      monthMeta.hidden = false;
    }
  }

  function renderDonutWidget(
    elements: DonutWidgetElements,
    items: readonly DonutSliceInput[],
    config: {
      readonly eyebrowText: string;
      readonly emptyText: string;
      readonly ariaTitle: string;
      readonly palette: readonly string[];
      readonly otherColor: string;
      readonly fallbackOtherLabel: string;
      readonly unitPlural: string;
    },
  ): void {
    elements.eyebrow.textContent = config.eyebrowText;
    elements.empty.textContent = config.emptyText;

    if (!reportingAvailable()) {
      elements.headerTotal.textContent = "—";
      elements.donutTotal.textContent = "—";
      elements.donut.style.background = "";
      elements.donut.setAttribute("aria-label", `${config.ariaTitle}: dados indisponíveis.`);
      elements.list.replaceChildren();
      elements.content.hidden = true;
      elements.groupedNote.hidden = true;
      elements.empty.hidden = true;
      return;
    }

    const { slices, totalCents, groupedCount, groupedLabel } = buildDonutSlices(
      items,
      config.palette,
      config.otherColor,
      config.fallbackOtherLabel,
    );
    const totalText = formatMoney(totalCents);
    elements.headerTotal.textContent = totalText;
    elements.donutTotal.textContent = totalText;

    if (slices.length === 0) {
      elements.donut.style.background = "";
      elements.donut.setAttribute("aria-label", config.emptyText);
      elements.list.replaceChildren();
      elements.content.hidden = true;
      elements.groupedNote.hidden = true;
      elements.empty.hidden = false;
      return;
    }

    elements.donut.style.background = buildConicGradient(slices, totalCents);
    const ariaSummary = slices
      .map(
        (slice) =>
          `${slice.label} ${slice.percentageText} (${formatMoney(slice.amountCents)})`,
      )
      .join(", ");
    elements.donut.setAttribute(
      "aria-label",
      `${config.ariaTitle}: ${ariaSummary}. Total ${totalText}.`,
    );

    elements.list.replaceChildren(
      ...slices.map((slice) => {
        const item = document.createElement("li");
        item.className = "analytics-donut-item";
        if (slice.isGrouped) {
          item.title = `${slice.label}: ${slice.groupedLabels.join(", ")}`;
        } else {
          item.title = slice.label;
        }

        const labelWrap = document.createElement("span");
        labelWrap.className = "analytics-donut-label";
        const dot = document.createElement("i");
        dot.className = "analytics-donut-dot";
        dot.style.backgroundColor = slice.color;
        dot.setAttribute("aria-hidden", "true");
        const name = document.createElement("span");
        name.className = "analytics-donut-name";
        name.textContent = slice.label;
        labelWrap.append(dot, name);

        const amount = document.createElement("strong");
        amount.className = "analytics-donut-amount";
        amount.textContent = formatMoney(slice.amountCents);

        const percent = document.createElement("small");
        percent.className = "analytics-donut-percent";
        percent.textContent = slice.percentageText;

        item.append(labelWrap, amount, percent);
        return item;
      }),
    );

    if (groupedCount > 0) {
      elements.groupedNote.textContent = `As ${MAX_DONUT_SLICES - 1} maiores ${config.unitPlural} aparecem separadas; as ${groupedCount} restantes estão somadas em ${groupedLabel}.`;
      elements.groupedNote.hidden = false;
    } else {
      elements.groupedNote.hidden = true;
    }

    elements.content.hidden = false;
    elements.empty.hidden = true;
  }

  function refreshData(): void {
    const errors: string[] = [];
    try {
      entries = loadTransactions(storage);
      entriesAvailable = true;
    } catch (error) {
      entries = [];
      entriesAvailable = false;
      if (error instanceof TransactionStorageError) {
        errors.push(error.message);
      } else if (error instanceof DOMException) {
        errors.push("O navegador não permitiu acessar os lançamentos salvos.");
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
    if (!fixedTemplateCatalog.isAvailable()) {
      errors.push("Não foi possível carregar os compromissos fixos.");
    }
    errorMessage.textContent = errors.join(" ");
    errorMessage.hidden = errors.length === 0;
    renderAnalytics(false);
  }

  function renderAnalytics(animateChart = false): void {
    const today = localToday();
    const context = currentActiveContext(today);
    syncMonthSelect(context);

    const available = reportingAvailable();
    const monthEntries = reportingEntries("monthly").filter(
      (entry) =>
        entry.date >= context.range.startOn &&
        entry.date <= context.range.endOn,
    );
    const monthTotals = calculatePeriodTotals(monthEntries);

    incomeTotal.textContent = available
      ? formatMoney(monthTotals.incomeCents)
      : "—";
    expenseTotal.textContent = available
      ? formatMoney(monthTotals.expenseCents)
      : "—";
    netTotal.textContent = available
      ? formatMoney(monthTotals.netCashFlowCents)
      : "—";
    const basisName =
      reportingBasis === "accrual" ? "Competência" : "Caixa";
    expenseHeading.textContent =
      reportingBasis === "accrual" ? "Despesas na competência" : "Despesas pagas";
    netHeading.textContent = `Fluxo líquido · ${basisName}`;
    netDescription.textContent =
      reportingBasis === "accrual"
        ? "Entradas recebidas menos parcelas no mês da fatura"
        : "Entradas recebidas menos despesas pagas";
    basisLabel.textContent = basisName;
    incomePeriod.textContent = context.periodCaption;
    expensePeriod.textContent = context.periodCaption;
    summaryGrid?.setAttribute(
      "aria-label",
      `${context.isCurrent || !context.selectedOption ? "Resumo deste mês" : `Resumo de ${context.selectedOption.label.toLocaleLowerCase("pt-BR")}`} · base ${basisName}`,
    );

    renderMonthlyChart(today, context, animateChart);
    renderExpensesDonut(context);
    renderIncomeSourcesDonut(context);
    renderComparison(context);
    renderExpectedFixedTotals(today);
    renderInsights(context);
  }

  function renderMonthlyChart(
    today: LocalDate,
    context: ActivePeriodContext,
    animate: boolean,
  ): void {
    const isDaily = monthsToShow === 7 || monthsToShow === 30;
    const chartEntries = reportingEntries(isDaily ? "daily" : "monthly");
    const dailyFlows = isDaily
      ? dailyFinancialFlow(chartEntries, today, monthsToShow)
      : null;
    const monthlyFlows = isDaily
      ? null
      : monthlyFinancialFlow(chartEntries, today, monthsToShow);
    const hasMovements = isDaily
      ? dailyFlows?.some((flow) =>
          seriesMode === "net"
            ? flow.netCents !== 0
            : flow.incomeCents > 0 || flow.expenseCents > 0,
        ) ?? false
      : monthlyFlows?.some((flow) =>
          seriesMode === "net"
            ? flow.netCents !== 0
            : flow.incomeCents > 0 || flow.expenseCents > 0,
        ) ?? false;

    let selectedIndex: number | undefined;
    let labels: string[];
    let series: {
      readonly id: "income" | "expense" | "net";
      readonly label: string;
      readonly values: readonly number[];
    }[];

    if (dailyFlows) {
      labels = dailyFlows.map((flow) => flow.label);
      series =
        seriesMode === "net"
          ? [
              {
                id: "net",
                label: "Fluxo líquido",
                values: dailyFlows.map((flow) => flow.netCents),
              },
            ]
          : [
              {
                id: "income",
                label: "Entradas",
                values: dailyFlows.map((flow) => flow.incomeCents),
              },
              {
                id: "expense",
                label: "Despesas",
                values: dailyFlows.map((flow) => flow.expenseCents),
              },
            ];
    } else if (monthlyFlows) {
      labels = monthlyFlows.map((flow) => chartMonthLabel(flow.month));
      series =
        seriesMode === "net"
          ? [
              {
                id: "net",
                label: "Fluxo líquido",
                values: monthlyFlows.map((flow) => flow.netCents),
              },
            ]
          : [
              {
                id: "income",
                label: "Entradas",
                values: monthlyFlows.map((flow) => flow.incomeCents),
              },
              {
                id: "expense",
                label: "Despesas",
                values: monthlyFlows.map((flow) => flow.expenseCents),
              },
            ];
      const foundIndex = context.selectedOption
        ? monthlyFlows.findIndex(
            (flow) => flow.month.slice(0, 7) === context.selectedOption!.month,
          )
        : -1;
      selectedIndex = foundIndex >= 0 ? foundIndex : undefined;
    } else {
      labels = [];
      series = [];
    }

    const captionParts: string[] = [];
    trendTitle.textContent =
      seriesMode === "net" ? "Fluxo líquido" : "Entradas e despesas";
    legendIncome.hidden = seriesMode !== "movements";
    legendExpense.hidden = seriesMode !== "movements";
    legendNet.hidden = seriesMode !== "net";
    if (!isDaily && monthlyFlows?.at(-1)?.isPartial) {
      captionParts.push(
        reportingBasis === "accrual"
          ? "A competência atual considera as parcelas registradas."
          : "O mês atual está parcial.",
      );
    }
    if (!isDaily && context.selectedOption !== null && selectedIndex === undefined) {
      captionParts.push(
        `O mês selecionado (${context.selectedOption.shortLabel}) está fora da janela de ${monthsToShow} meses.`,
      );
    }
    if (isDaily) {
      captionParts.push(
        monthsToShow === 7
          ? "Últimos 7 dias, incluindo todos os dias."
          : "Últimos 30 dias, incluindo todos os dias.",
      );
    }
    captionParts.push(
      isDaily
        ? reportingBasis === "accrual"
          ? "Parcelas sem dia próprio não aparecem nos gráficos diários."
          : "Faturas pagas são detalhadas por categoria na data do pagamento."
        : reportingBasis === "accrual"
          ? "As parcelas entram no mês da fatura; o pagamento não é contado novamente."
          : "As despesas de cartão entram quando a fatura é paga.",
    );
    trendCaption.textContent =
      seriesMode === "net"
        ? `Linha com pontos mostra o fluxo líquido na base ${reportingBasis === "accrual" ? "Competência" : "Caixa"}. ${captionParts.join(" ")}`
        : `Linhas com pontos mostram entradas e despesas na base ${reportingBasis === "accrual" ? "Competência" : "Caixa"}. ${captionParts.join(" ")}`;

    renderPointLineChart(
      monthlyChart,
      labels,
      series,
      (value) => formatMoney(moneyFromCents(value)),
      { animate, selectedIndex },
    );
    monthlyChart.toggleAttribute(
      "hidden",
      !hasMovements || !reportingAvailable(),
    );
    monthlyChartEmpty.hidden = hasMovements && reportingAvailable();
    monthlyChartEmpty.textContent = !reportingAvailable()
      ? "Dados do gráfico indisponíveis."
      : isDaily
        ? "Sem transações no período selecionado"
        : "O gráfico aparecerá quando houver movimentações contabilizadas.";
  }

  function renderExpensesDonut(context: ActivePeriodContext): void {
    const monthLabelText = context.selectedOption?.label;
    expenseDonutTotalLabel.textContent =
      reportingBasis === "accrual" ? "Total por competência" : "Total pago";
    const basisWord =
      reportingBasis === "accrual" ? "por competência" : "pagas";
    const items = expensesByCategory(
      reportingEntries("monthly"),
      context.range,
    ).map((category) => ({
      label: category.label,
      amountCents: category.amountCents,
    }));

    renderDonutWidget(expenseDonut, items, {
      eyebrowText:
        context.isCurrent || !monthLabelText
          ? `Despesas ${basisWord} neste mês`
          : `Despesas ${basisWord} · ${monthLabelText}`,
      emptyText:
        context.isCurrent || !monthLabelText
          ? reportingBasis === "accrual"
            ? "Nenhuma despesa por competência neste mês."
            : "Nenhuma despesa paga neste mês."
          : reportingBasis === "accrual"
            ? `Nenhuma despesa por competência em ${monthLabelText.toLocaleLowerCase("pt-BR")}.`
            : `Nenhuma despesa paga em ${monthLabelText.toLocaleLowerCase("pt-BR")}.`,
      ariaTitle: "Distribuição das despesas por categoria",
      palette: EXPENSE_DONUT_PALETTE,
      otherColor: EXPENSE_OTHER_COLOR,
      fallbackOtherLabel: "Demais categorias",
      unitPlural: "categorias",
    });
  }

  function renderIncomeSourcesDonut(context: ActivePeriodContext): void {
    const monthLabelText = context.selectedOption?.label;
    const items = incomeSourcesByOrigin(
      reportingEntries("monthly"),
      context.range,
    );

    renderDonutWidget(incomeDonut, items, {
      eyebrowText:
        context.isCurrent || !monthLabelText
          ? "Ganhos recebidos neste mês"
          : `Ganhos recebidos · ${monthLabelText}`,
      emptyText:
        context.isCurrent || !monthLabelText
          ? "Nenhum ganho recebido neste mês."
          : `Nenhum ganho recebido em ${monthLabelText.toLocaleLowerCase("pt-BR")}.`,
      ariaTitle: "Distribuição dos ganhos por fonte",
      palette: INCOME_DONUT_PALETTE,
      otherColor: INCOME_OTHER_COLOR,
      fallbackOtherLabel: "Demais fontes",
      unitPlural: "fontes",
    });
  }

  function renderComparison(context: ActivePeriodContext): void {
    const reportEntries = reportingEntries(
      reportingBasis === "cash" ? "daily" : "monthly",
    );
    const comparison = compareWithPreviousMonth(
      reportEntries,
      context.referenceDate,
      !context.isCurrent || reportingBasis === "accrual",
    );
    const canCompare =
      comparison.hasCurrentData &&
      comparison.hasPreviousData &&
      reportingAvailable();
    comparisonEyebrow.textContent =
      context.isCurrent && reportingBasis !== "accrual"
        ? "Mesmo intervalo do mês anterior"
        : canCompare
          ? `Mês completo vs. ${comparison.previousRange.label}`
          : "Mês completo comparado ao mês anterior";
    comparisonList.replaceChildren();

    if (!canCompare) {
      comparisonList.hidden = true;
      comparisonEmpty.hidden = !reportingAvailable();
      return;
    }
    comparisonEmpty.hidden = true;
    comparisonList.hidden = false;

    const heading = document.createElement("div");
    heading.className = "analytics-comparison-heading";
    const metricLabel = document.createElement("span");
    metricLabel.textContent = "Indicador";
    const currentLabel = document.createElement("strong");
    currentLabel.textContent = comparison.currentRange.label;
    const previousLabel = document.createElement("strong");
    previousLabel.textContent = comparison.previousRange.label;
    const variationLabel = document.createElement("span");
    variationLabel.textContent = "Variação";
    heading.append(metricLabel, currentLabel, previousLabel, variationLabel);
    comparisonList.append(heading);

    const rows = [
      {
        label: "Entradas recebidas",
        current: comparison.current.incomeCents,
        previous: comparison.previous.incomeCents,
      },
      {
        label:
          reportingBasis === "accrual"
            ? "Despesas por competência"
            : "Despesas pagas",
        current: comparison.current.expenseCents,
        previous: comparison.previous.expenseCents,
      },
      {
        label: "Fluxo líquido",
        current: comparison.current.netCashFlowCents,
        previous: comparison.previous.netCashFlowCents,
      },
    ];
    for (const row of rows) {
      const line = document.createElement("div");
      line.className = "analytics-comparison-row";
      const label = document.createElement("span");
      label.textContent = row.label;
      const current = document.createElement("span");
      current.textContent = formatMoney(row.current);
      const previous = document.createElement("span");
      previous.textContent = formatMoney(row.previous);
      const delta = document.createElement("small");
      delta.textContent = comparePeriodTotals(row.current, row.previous);
      line.append(label, current, previous, delta);
      comparisonList.append(line);
    }
    comparisonList.setAttribute(
      "aria-label",
      `Comparação entre ${comparison.currentRange.label} e ${comparison.previousRange.label}`,
    );
  }

  function renderExpectedFixedTotals(today: LocalDate): void {
    const templates = currentTemplates();
    let incomes = moneyFromCents(0);
    let expenses = moneyFromCents(0);
    for (const template of templates) {
      if (
        template.kind === "bill" &&
        template.expiresOn &&
        template.expiresOn < today
      ) {
        continue;
      }
      const monthlyAmount = monthlyEquivalentCents(template);
      if (monthlyAmount === null) {
        continue;
      }
      if (template.direction === "income") {
        incomes = addMoney(incomes, moneyFromCents(monthlyAmount));
      } else {
        expenses = addMoney(expenses, moneyFromCents(monthlyAmount));
      }
    }
    fixedIncome.textContent = formatMoney(incomes);
    fixedExpense.textContent = formatMoney(expenses);
    fixedNet.textContent = formatMoney(moneyFromCents(incomes - expenses));
  }

  function renderInsights(context: ActivePeriodContext): void {
    const reportEntries = reportingEntries(
      reportingBasis === "cash" ? "daily" : "monthly",
    );
    const compareFullMonth =
      !context.isCurrent || reportingBasis === "accrual";
    const insights = financialInsights(
      reportEntries,
      context.referenceDate,
      compareFullMonth,
      reportingBasis,
    );
    insightsList.replaceChildren();
    if (!reportingAvailable()) {
      const item = document.createElement("li");
      item.textContent =
        "As observações estão indisponíveis porque os lançamentos não puderam ser carregados.";
      insightsList.append(item);
      return;
    }
    if (insights.length === 0) {
      const item = document.createElement("li");
      item.textContent =
        reportEntries.length === 0
          ? "Registre entradas e despesas para começar a acompanhar seus padrões."
          : context.isCurrent
            ? "Ainda não há dados realizados em períodos comparáveis. As observações aparecem quando houver histórico suficiente."
            : "Não há dados realizados no mês anterior para gerar observações comparativas.";
      insightsList.append(item);
      return;
    }
    for (const insight of insights) {
      const item = document.createElement("li");
      item.className = `analytics-insight ${insight.kind}`;
      const title = document.createElement("strong");
      title.textContent = insight.title;
      const detail = document.createElement("p");
      detail.textContent = insight.detail;
      item.append(title, detail);
      insightsList.append(item);
    }
  }

  monthSelect.addEventListener("change", () => {
    const nextMonth = monthSelect.value;
    if (!nextMonth || nextMonth === selectedMonthKey) {
      return;
    }
    selectedMonthKey = nextMonth;
    renderAnalytics(false);
  });

  for (const button of seriesButtons) {
    button.addEventListener("click", () => {
      const nextMode = button.dataset.analyticsSeries;
      if (nextMode !== "movements" && nextMode !== "net") {
        throw new Error("A visualização escolhida para o gráfico é inválida.");
      }
      if (nextMode === seriesMode) {
        return;
      }
      seriesMode = nextMode;
      for (const candidate of seriesButtons) {
        candidate.setAttribute("aria-pressed", String(candidate === button));
      }
      const today = localToday();
      renderMonthlyChart(today, currentActiveContext(today), true);
    });
  }

  for (const button of rangeButtons) {
    button.addEventListener("click", () => {
      const value = Number(button.dataset.analyticsMonths);
      if (value !== 7 && value !== 30 && value !== 6 && value !== 12) {
        throw new Error("O período escolhido para as análises é inválido.");
      }
      if (value === monthsToShow) {
        return;
      }
      monthsToShow = value;
      for (const candidate of rangeButtons) {
        candidate.setAttribute("aria-pressed", String(candidate === button));
      }
      const today = localToday();
      renderMonthlyChart(today, currentActiveContext(today), true);
    });
  }

  window.addEventListener(financialDataChangedEvent, refreshData);
  window.addEventListener("storage", (event) => {
    if (
      event.key === "organiza.transactions.v1" ||
      event.key === "organiza.fixed-templates.v1" ||
      event.key === creditLedgerStorageKey ||
      event.key === reportingBasisStorageKey ||
      event.key?.endsWith(`:${creditLedgerStorageKey}`) ||
      event.key?.endsWith(`:${reportingBasisStorageKey}`)
    ) {
      refreshData();
    }
  });
  window.addEventListener("focus", refreshData);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      refreshData();
    }
  });

  refreshData();
}