import { calculatePeriodTotals } from "./domain/calculations";
import {
  classificationFlows,
  compareWithPreviousMonth,
  expensesByCategory,
  financialInsights,
  listAnalyticsMonths,
  monthlyFinancialFlow,
} from "./domain/analytics";
import type { AnalyticsMonthOption } from "./domain/analytics";
import type { DateRange } from "./domain/date-range";
import { formatDueCountdown } from "./domain/dates";
import { dashboardPeriodRange } from "./dashboard-periods";
import { addMoney, formatMoney, moneyFromCents } from "./domain/money";
import type {
  FinancialEntry,
  FixedEntryTemplate,
  LocalDate,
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

interface ActivePeriodContext {
  readonly availableMonths: readonly AnalyticsMonthOption[];
  readonly selectedOption: AnalyticsMonthOption | null;
  readonly range: DateRange;
  readonly referenceDate: LocalDate;
  readonly isCurrent: boolean;
  readonly periodCaption: string;
}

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

function amountOf(
  entries: readonly FinancialEntry[],
): ReturnType<typeof moneyFromCents> {
  return entries.reduce(
    (total, entry) => addMoney(total, entry.amountCents),
    moneyFromCents(0),
  );
}

function linkedTemplate(
  templates: readonly FixedEntryTemplate[],
  entry: FinancialEntry,
): FixedEntryTemplate | undefined {
  return entry.fixedTemplateId
    ? templates.find((template) => template.id === entry.fixedTemplateId)
    : undefined;
}

function comparePeriodTotals(
  current: ReturnType<typeof moneyFromCents>,
  previous: ReturnType<typeof moneyFromCents>,
): string {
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
  const pendingExpenseTotal = requiredElement<HTMLElement>(
    "#analytics-pending-expense-total",
  );
  const pendingIncomeTotal = requiredElement<HTMLElement>(
    "#analytics-pending-income-total",
  );
  const pendingCount = requiredElement<HTMLElement>("#analytics-pending-count");
  const incomePeriod = requiredElement<HTMLElement>("#analytics-income-period");
  const expensePeriod = requiredElement<HTMLElement>("#analytics-expense-period");
  const rangeButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>("[data-analytics-months]"),
  );
  const trendCaption = requiredElement<HTMLElement>("#analytics-trend-caption",);
  const monthlyChart = requiredElement<SVGSVGElement>("#analytics-month-chart",);
  const monthlyChartEmpty = requiredElement<HTMLElement>("#analytics-month-chart-empty",);
  const categoryTotal = requiredElement<HTMLElement>("#analytics-category-total",);
  const categoryList = requiredElement<HTMLElement>("#analytics-category-list",);
  const categoryWidget = requiredElement<HTMLElement>("#analytics-category-widget",);
  const categoryExpand = requiredElement<HTMLButtonElement>("#analytics-category-expand",);
  const categoryEmpty = requiredElement<HTMLElement>("#analytics-category-empty",);
  const categoryEyebrow = requiredElement<HTMLElement>("#analytics-category-eyebrow",);
  const classificationEyebrow = requiredElement<HTMLElement>("#analytics-classification-eyebrow",);
  const comparisonEyebrow = requiredElement<HTMLElement>("#analytics-comparison-eyebrow",);
  const classificationList = requiredElement<HTMLElement>("#analytics-classification-list",);
  const classificationWidget = requiredElement<HTMLElement>("#analytics-classification-widget",);
  const classificationExpand = requiredElement<HTMLButtonElement>("#analytics-classification-expand",);
  const classificationEmpty = requiredElement<HTMLElement>("#analytics-classification-empty",);
  const comparisonList = requiredElement<HTMLElement>("#analytics-comparison",);
  const comparisonEmpty = requiredElement<HTMLElement>("#analytics-comparison-empty",);
  const fixedIncome = requiredElement<HTMLElement>("#analytics-fixed-income");
  const fixedExpense = requiredElement<HTMLElement>("#analytics-fixed-expense");
  const fixedNet = requiredElement<HTMLElement>("#analytics-fixed-net");
  const pendingDetailExpenseTotal = requiredElement<HTMLElement>("#analytics-pending-detail-expense-total",);
  const pendingDetailIncomeTotal = requiredElement<HTMLElement>("#analytics-pending-detail-income-total",);
  const pendingList = requiredElement<HTMLElement>("#analytics-pending-list");
  const pendingEmpty = requiredElement<HTMLElement>("#analytics-pending-empty");
  const insightsList = requiredElement<HTMLUListElement>("#analytics-insights-list",);

  // Month selector inserted dynamically without requiring index.html edits.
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
  let entriesAvailable = true;
  let monthsToShow = 6;
  let selectedMonthKey: string | null = null;
  let renderedMonthSignature = "";
  let categoriesExpanded = false;
  let classificationExpanded = false;
  const widgetResizeAnimations = new WeakMap<HTMLElement, Animation>();

  function animateWidgetResize(
    widget: HTMLElement,
    update: () => void,
  ): void {
    widgetResizeAnimations.get(widget)?.cancel();
    widgetResizeAnimations.delete(widget);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      update();
      return;
    }

    const startingHeight = widget.getBoundingClientRect().height;
    update();
    const endingHeight = widget.getBoundingClientRect().height;
    if (Math.abs(endingHeight - startingHeight) < 1) {
      return;
    }

    const animation = widget.animate(
      [
        { height: `${startingHeight}px`, overflow: "hidden" },
        { height: `${endingHeight}px`, overflow: "hidden" },
      ],
      {
        duration: 260,
        easing: "cubic-bezier(0.2, 0.75, 0.25, 1)",
      },
    );
    widgetResizeAnimations.set(widget, animation);
    animation.addEventListener(
      "finish",
      () => {
        if (widgetResizeAnimations.get(widget) === animation) {
          widgetResizeAnimations.delete(widget);
        }
      },
      { once: true },
    );
  }

  function currentTemplates(): FixedEntryTemplate[] {
    return [
      ...fixedTemplateCatalog.getTemplates("expense"),
      ...fixedTemplateCatalog.getTemplates("income"),
    ];
  }

  function currentActiveContext(today: LocalDate): ActivePeriodContext {
    const availableMonths = entriesAvailable
      ? listAnalyticsMonths(entries, today, 1)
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
      !entriesAvailable ||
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
    const settledText = `${settledCount} ${settledCount === 1 ? "realizado" : "realizados"}`;
    if (context.availableMonths.length <= 1) {
      monthMeta.textContent =
        "Outros meses aparecem quando houver lançamentos realizados.";
      monthMeta.classList.remove("is-historical");
      monthMeta.hidden = false;
    } else if (!context.selectedOption.isCurrent) {
      monthMeta.textContent = `Mês completo · ${settledText}`;
      monthMeta.classList.add("is-historical");
      monthMeta.hidden = false;
    } else {
      monthMeta.textContent = `Parcial · ${settledText}`;
      monthMeta.classList.remove("is-historical");
      monthMeta.hidden = false;
    }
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

    const monthEntries = entries.filter(
      (entry) =>
        entry.date >= context.range.startOn &&
        entry.date <= context.range.endOn,
    );
    const monthTotals = calculatePeriodTotals(monthEntries);
    const pendingEntries = entries.filter(
      (entry) => entry.status === "pending",
    );
    const pendingOutgoings = pendingEntries.filter(
      (entry) => entry.direction === "expense",
    );
    const pendingIncomes = pendingEntries.filter(
      (entry) => entry.direction === "income",
    );
    incomeTotal.textContent = entriesAvailable
      ? formatMoney(monthTotals.incomeCents)
      : "—";
    expenseTotal.textContent = entriesAvailable
      ? formatMoney(monthTotals.expenseCents)
      : "—";
    netTotal.textContent = entriesAvailable
      ? formatMoney(monthTotals.netCashFlowCents)
      : "—";
    pendingExpenseTotal.textContent = entriesAvailable
      ? formatMoney(amountOf(pendingOutgoings))
      : "—";
    pendingIncomeTotal.textContent = entriesAvailable
      ? formatMoney(amountOf(pendingIncomes))
      : "—";
    pendingCount.textContent = entriesAvailable
      ? pendingEntries.length === 0
        ? "Nenhum lançamento pendente"
        : `${pendingEntries.length} lançamento${pendingEntries.length === 1 ? "" : "s"} pendente${pendingEntries.length === 1 ? "" : "s"}`
      : "Dados indisponíveis";
    incomePeriod.textContent = context.periodCaption;
    expensePeriod.textContent = context.periodCaption;
    summaryGrid?.setAttribute(
      "aria-label",
      context.isCurrent || !context.selectedOption
        ? "Resumo deste mês"
        : `Resumo de ${context.selectedOption.label.toLocaleLowerCase("pt-BR")}`,
    );

    renderMonthlyChart(today, context, animateChart);
    renderCategories(context);
    renderClassification(context);
    renderComparison(context);
    renderExpectedFixedTotals(today);
    renderPendingItems();
    renderInsights(context);
  }

  function renderMonthlyChart(
    today: LocalDate,
    context: ActivePeriodContext,
    animate: boolean,
  ): void {
    const flows = monthlyFinancialFlow(entries, today, monthsToShow);
    const hasMovements = flows.some(
      (flow) =>
        flow.incomeCents > 0 ||
        flow.expenseCents > 0 ||
        flow.netCents !== 0,
    );
    const currentFlow = flows.at(-1);
    const foundIndex = context.selectedOption
      ? flows.findIndex(
          (flow) => flow.month.slice(0, 7) === context.selectedOption!.month,
        )
      : -1;
    const selectedIndex = foundIndex >= 0 ? foundIndex : undefined;

    const captionParts: string[] = [];
    if (currentFlow?.isPartial) {
      captionParts.push("O mês atual está parcial.");
    }
    if (context.selectedOption !== null && selectedIndex === undefined) {
      captionParts.push(
        `O mês selecionado (${context.selectedOption.shortLabel}) está fora da janela de ${monthsToShow} meses.`,
      );
    }
    captionParts.push("Lançamentos pendentes não entram.");
    trendCaption.textContent = `Linhas com pontos mostram entradas, saídas e saldo líquido. ${captionParts.join(" ")}`;

    renderPointLineChart(
      monthlyChart,
      flows.map((flow) => chartMonthLabel(flow.month)),
      [
        {
          id: "income",
          label: "Entradas",
          values: flows.map((flow) => flow.incomeCents),
        },
        {
          id: "expense",
          label: "Saídas",
          values: flows.map((flow) => flow.expenseCents),
        },
        {
          id: "net",
          label: "Fluxo líquido",
          values: flows.map((flow) => flow.netCents),
        },
      ],
      (value) => formatMoney(moneyFromCents(value)),
      { animate, selectedIndex },
    );
    monthlyChart.toggleAttribute("hidden", !hasMovements);
    monthlyChartEmpty.hidden = hasMovements || !entriesAvailable;
  }

  function renderCategories(context: ActivePeriodContext): void {
    const monthLabelText = context.selectedOption?.label;
    categoryEyebrow.textContent =
      context.isCurrent || !monthLabelText
        ? "Saídas pagas neste mês"
        : `Saídas pagas · ${monthLabelText}`;
    categoryEmpty.textContent =
      context.isCurrent || !monthLabelText
        ? "Nenhuma saída paga neste mês."
        : `Nenhuma saída paga em ${monthLabelText.toLocaleLowerCase("pt-BR")}.`;

    const categories = expensesByCategory(entries, context.range);
    const total = categories.reduce(
      (sum, category) => addMoney(sum, category.amountCents),
      moneyFromCents(0),
    );
    categoryTotal.textContent = formatMoney(total);
    if (categories.length <= 3) {
      categoriesExpanded = false;
    }
    categoryList.replaceChildren(
      ...categories
        .slice(0, categoriesExpanded ? categories.length : 3)
        .map((category) => {
          const item = document.createElement("li");
          const heading = document.createElement("div");
          heading.className = "analytics-category-heading";
          const label = document.createElement("span");
          label.textContent = category.label;
          const amount = document.createElement("strong");
          amount.textContent = formatMoney(category.amountCents);
          heading.append(label, amount);
          const track = document.createElement("span");
          track.className = "analytics-progress-track";
          const progress = document.createElement("span");
          progress.className = "analytics-progress expense-progress";
          progress.style.width = `${category.percentage}%`;
          track.append(progress);
          const percent = document.createElement("small");
          percent.textContent = `${category.percentage}% do total`;
          item.append(heading, track, percent);
          return item;
        }),
    );
    const hasExpenses = categories.length > 0;
    categoryList.hidden = !hasExpenses;
    categoryExpand.hidden = categories.length <= 3 || !entriesAvailable;
    categoryExpand.textContent = categoriesExpanded
      ? "Mostrar menos"
      : "Ver todas as categorias";
    categoryExpand.setAttribute("aria-expanded", String(categoriesExpanded));
    categoryEmpty.hidden = hasExpenses || !entriesAvailable;
  }

  function renderClassification(context: ActivePeriodContext): void {
    const monthLabelText = context.selectedOption?.label;
    classificationEyebrow.textContent =
      context.isCurrent || !monthLabelText
        ? "Movimentações realizadas neste mês"
        : `Movimentações realizadas · ${monthLabelText}`;
    classificationEmpty.textContent =
      context.isCurrent || !monthLabelText
        ? "Nenhuma movimentação realizada neste mês."
        : `Nenhuma movimentação realizada em ${monthLabelText.toLocaleLowerCase("pt-BR")}.`;

    const flows = classificationFlows(entries, context.range)
      .filter((flow) => flow.amountCents > 0)
      .sort((first, second) => second.amountCents - first.amountCents);
    if (flows.length <= 3) {
      classificationExpanded = false;
    }
    classificationList.replaceChildren(
      ...flows
        .slice(0, classificationExpanded ? flows.length : 3)
        .map((flow) => {
          const item = document.createElement("div");
          item.className = "analytics-classification-row";
          const label = document.createElement("div");
          label.className = "analytics-category-heading";
          const name = document.createElement("span");
          name.textContent = `${flow.direction === "income" ? "Ganho" : "Gasto"} ${flow.classification === "fixed" ? "fixo" : "dinâmico"}`;
          const amount = document.createElement("strong");
          amount.textContent = formatMoney(flow.amountCents);
          label.append(name, amount);
          const track = document.createElement("span");
          track.className = "analytics-progress-track";
          const progress = document.createElement("span");
          progress.className = `analytics-progress ${flow.direction === "income" ? "income-progress" : "expense-progress"}`;
          progress.style.width = `${flow.percentage}%`;
          track.append(progress);
          const percent = document.createElement("small");
          percent.textContent = `${flow.percentage}% dos ${flow.direction === "income" ? "ganhos" : "gastos"}`;
          item.append(label, track, percent);
          return item;
        }),
    );
    const hasMovements = flows.length > 0;
    classificationList.hidden = !hasMovements;
    classificationExpand.hidden = flows.length <= 3 || !entriesAvailable;
    classificationExpand.textContent = classificationExpanded
      ? "Mostrar menos"
      : "Ver todos os tipos";
    classificationExpand.setAttribute(
      "aria-expanded",
      String(classificationExpanded),
    );
    classificationEmpty.hidden = hasMovements || !entriesAvailable;
  }

  function renderComparison(context: ActivePeriodContext): void {
    const comparison = compareWithPreviousMonth(
      entries,
      context.referenceDate,
      !context.isCurrent,
    );
    const canCompare =
      comparison.hasCurrentData &&
      comparison.hasPreviousData &&
      entriesAvailable;
    comparisonEyebrow.textContent = context.isCurrent
      ? "Mesmo intervalo do mês anterior"
      : canCompare
        ? `Mês completo vs. ${comparison.previousRange.label}`
        : "Mês completo comparado ao mês anterior";
    comparisonList.replaceChildren();

    if (!canCompare) {
      comparisonList.hidden = true;
      comparisonEmpty.hidden = !entriesAvailable;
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
        label: "Saídas pagas",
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

  function renderPendingItems(): void {
    const templates = currentTemplates();
    const pendingEntries = entries
      .filter((entry) => entry.status === "pending")
      .sort((first, second) => first.date.localeCompare(second.date));
    const today = localToday();
    pendingDetailExpenseTotal.textContent = entriesAvailable
      ? formatMoney(
          amountOf(
            pendingEntries.filter((entry) => entry.direction === "expense"),
          ),
        )
      : "—";
    pendingDetailIncomeTotal.textContent = entriesAvailable
      ? formatMoney(
          amountOf(
            pendingEntries.filter((entry) => entry.direction === "income"),
          ),
        )
      : "—";
    pendingList.replaceChildren(
      ...pendingEntries.map((entry) => {
        const item = document.createElement("article");
        item.className = `analytics-pending-item ${entry.direction}`;
        const details = document.createElement("div");
        const name = document.createElement("strong");
        name.textContent = entry.description;
        const template = linkedTemplate(templates, entry);
        const dueOn =
          template?.kind === "one-time-expense" ||
          template?.kind === "one-time-income"
            ? template.dueOn
            : undefined;
        const dueLabel = document.createElement("small");
        dueLabel.textContent = dueOn
          ? `${formatDueCountdown(dueOn, today)} · ${dateLabel(dueOn)}`
          : `Data de vencimento não informada · ${dateLabel(entry.date)}`;
        details.append(name, dueLabel);
        const amount = document.createElement("strong");
        amount.textContent = `${entry.direction === "income" ? "+" : "−"} ${formatMoney(entry.amountCents)}`;
        item.append(details, amount);
        return item;
      }),
    );
    pendingList.hidden = pendingEntries.length === 0;
    pendingEmpty.hidden = pendingEntries.length > 0 || !entriesAvailable;
  }

  function renderInsights(context: ActivePeriodContext): void {
    const insights = financialInsights(
      entries,
      context.referenceDate,
      !context.isCurrent,
    );
    insightsList.replaceChildren();
    if (!entriesAvailable) {
      const item = document.createElement("li");
      item.textContent =
        "As observações estão indisponíveis porque os lançamentos não puderam ser carregados.";
      insightsList.append(item);
      return;
    }
    if (insights.length === 0) {
      const item = document.createElement("li");
      item.textContent =
        entries.length === 0
          ? "Registre entradas e saídas para começar a acompanhar seus padrões."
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

  categoryExpand.addEventListener("click", () => {
    animateWidgetResize(categoryWidget, () => {
      categoriesExpanded = !categoriesExpanded;
      renderCategories(currentActiveContext(localToday()));
    });
  });

  classificationExpand.addEventListener("click", () => {
    animateWidgetResize(classificationWidget, () => {
      classificationExpanded = !classificationExpanded;
      renderClassification(currentActiveContext(localToday()));
    });
  });

  for (const button of rangeButtons) {
    button.addEventListener("click", () => {
      const value = Number(button.dataset.analyticsMonths);
      if (value !== 6 && value !== 12) {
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
      event.key === "organiza.fixed-templates.v1"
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