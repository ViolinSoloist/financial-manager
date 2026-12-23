import { calculatePeriodTotals } from "./domain/calculations";
import {
  classificationFlows,
  compareWithPreviousMonth,
  expensesByCategory,
  financialInsights,
  monthlyFinancialFlow,
} from "./domain/analytics";
import { formatDueCountdown } from "./domain/dates";
import { dashboardPeriodRange } from "./dashboard-periods";
import { addMoney, formatMoney, moneyFromCents } from "./domain/money";
import type { FinancialEntry, FixedEntryTemplate, LocalDate } from "./domain/model";
import { monthlyEquivalentCents } from "./domain/fixed-template-schedule";
import { financialDataChangedEvent } from "./financial-data-events";
import type { FixedTemplateCatalog } from "./fixed-templates-page";
import {
  loadTransactions,
  TransactionStorageError,
} from "./storage/transaction-repository";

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

function amountOf(entries: readonly FinancialEntry[]): ReturnType<typeof moneyFromCents> {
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
  const trendCaption = requiredElement<HTMLElement>(
    "#analytics-trend-caption",
  );
  const monthlyChart = requiredElement<HTMLElement>(
    "#analytics-month-chart",
  );
  const monthlyChartEmpty = requiredElement<HTMLElement>(
    "#analytics-month-chart-empty",
  );
  const categoryTotal = requiredElement<HTMLElement>(
    "#analytics-category-total",
  );
  const categoryList = requiredElement<HTMLElement>(
    "#analytics-category-list",
  );
  const categoryEmpty = requiredElement<HTMLElement>(
    "#analytics-category-empty",
  );
  const classificationList = requiredElement<HTMLElement>(
    "#analytics-classification-list",
  );
  const classificationEmpty = requiredElement<HTMLElement>(
    "#analytics-classification-empty",
  );
  const comparisonList = requiredElement<HTMLElement>(
    "#analytics-comparison",
  );
  const comparisonEmpty = requiredElement<HTMLElement>(
    "#analytics-comparison-empty",
  );
  const fixedIncome = requiredElement<HTMLElement>(
    "#analytics-fixed-income",
  );
  const fixedExpense = requiredElement<HTMLElement>(
    "#analytics-fixed-expense",
  );
  const fixedNet = requiredElement<HTMLElement>("#analytics-fixed-net");
  const pendingDetailExpenseTotal = requiredElement<HTMLElement>(
    "#analytics-pending-detail-expense-total",
  );
  const pendingDetailIncomeTotal = requiredElement<HTMLElement>(
    "#analytics-pending-detail-income-total",
  );
  const pendingList = requiredElement<HTMLElement>(
    "#analytics-pending-list",
  );
  const pendingEmpty = requiredElement<HTMLElement>(
    "#analytics-pending-empty",
  );
  const insightsList = requiredElement<HTMLUListElement>(
    "#analytics-insights-list",
  );

  let entries: FinancialEntry[] = [];
  let entriesAvailable = true;
  let monthsToShow = 6;

  function currentTemplates(): FixedEntryTemplate[] {
    return [
      ...fixedTemplateCatalog.getTemplates("expense"),
      ...fixedTemplateCatalog.getTemplates("income"),
    ];
  }

  function refreshData(): void {
    const errors: string[] = [];
    try {
      entries = loadTransactions(window.localStorage);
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
    renderAnalytics();
  }

  function renderAnalytics(): void {
    const today = localToday();
    const range = dashboardPeriodRange("month", today);
    const monthEntries = entries.filter(
      (entry) => entry.date >= range.startOn && entry.date <= range.endOn,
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
    incomePeriod.textContent = range.label;
    expensePeriod.textContent = range.label;

    renderMonthlyChart(today);
    renderCategories(range);
    renderClassification(range);
    renderComparison(today);
    renderExpectedFixedTotals(today);
    renderPendingItems();
    renderInsights(today);
  }

  function renderMonthlyChart(today: LocalDate): void {
    const flows = monthlyFinancialFlow(entries, today, monthsToShow);
    const largest = Math.max(
      0,
      ...flows.flatMap((flow) => [
        flow.incomeCents,
        flow.expenseCents,
        Math.abs(flow.netCents),
      ]),
    );
    const hasMovements = flows.some(
      (flow) =>
        flow.incomeCents > 0 ||
        flow.expenseCents > 0 ||
        flow.netCents !== 0,
    );
    trendCaption.textContent =
      "Barras comparam valores recebidos e pagos; o saldo líquido aparece em cada mês. Valores pendentes não entram.";
    monthlyChart.replaceChildren(
      ...flows.map((flow) => {
        const month = document.createElement("article");
        month.className = "analytics-month";
        month.setAttribute(
          "aria-label",
          `${flow.label}${flow.isPartial ? ", período parcial" : ""}: recebidos ${formatMoney(flow.incomeCents)}, pagos ${formatMoney(flow.expenseCents)}, saldo ${formatMoney(flow.netCents)}`,
        );
        const monthLabel = document.createElement("h3");
        monthLabel.textContent = flow.label;
        const bars = document.createElement("div");
        bars.className = "analytics-month-bars";
        const barData = [
          ["income", "Entrada", flow.incomeCents],
          ["expense", "Saída", flow.expenseCents],
          [
            flow.netCents < 0 ? "net negative" : "net",
            "Líquido",
            moneyFromCents(Math.abs(flow.netCents)),
          ],
        ] as const;
        for (const [barClass, label, amount] of barData) {
          const track = document.createElement("span");
          track.className = "analytics-bar-track";
          const bar = document.createElement("span");
          bar.className = `analytics-bar ${barClass}`;
          bar.title = `${label}: ${formatMoney(amount)}`;
          bar.style.height =
            largest > 0
              ? `${Math.max((amount / largest) * 100, amount > 0 ? 2 : 0)}%`
              : "0%";
          track.append(bar);
          bars.append(track);
        }
        const netLabel = document.createElement("p");
        netLabel.className = `analytics-month-net ${flow.netCents < 0 ? "negative" : ""}`;
        netLabel.textContent = formatMoney(flow.netCents);
        const partial = document.createElement("small");
        partial.textContent = flow.isPartial ? "Parcial" : "Fechado";
        month.append(monthLabel, bars, netLabel, partial);
        return month;
      }),
    );
    monthlyChart.hidden = !hasMovements;
    monthlyChartEmpty.hidden = hasMovements || !entriesAvailable;
  }

  function renderCategories(range: ReturnType<typeof dashboardPeriodRange>): void {
    const categories = expensesByCategory(entries, range);
    const total = categories.reduce(
      (sum, category) => addMoney(sum, category.amountCents),
      moneyFromCents(0),
    );
    categoryTotal.textContent = formatMoney(total);
    categoryList.replaceChildren(
      ...categories.map((category) => {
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
    categoryEmpty.hidden = hasExpenses || !entriesAvailable;
  }

  function renderClassification(
    range: ReturnType<typeof dashboardPeriodRange>,
  ): void {
    const flows = classificationFlows(entries, range);
    const hasMovements = flows.some((flow) => flow.amountCents > 0);
    classificationList.replaceChildren(
      ...flows.map((flow) => {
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
    classificationList.hidden = !hasMovements;
    classificationEmpty.hidden = hasMovements || !entriesAvailable;
  }

  function renderComparison(today: LocalDate): void {
    const comparison = compareWithPreviousMonth(entries, today);
    const canCompare =
      comparison.hasCurrentData && comparison.hasPreviousData && entriesAvailable;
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
    const currentLabel = document.createElement("strong");
    currentLabel.textContent = comparison.currentRange.label;
    const previousLabel = document.createElement("strong");
    previousLabel.textContent = comparison.previousRange.label;
    heading.append(
      document.createElement("span"),
      currentLabel,
      previousLabel,
      document.createElement("span"),
    );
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

  function renderInsights(today: LocalDate): void {
    const insights = financialInsights(entries, today);
    insightsList.replaceChildren();
    if (!entriesAvailable) {
      const item = document.createElement("li");
      item.textContent = "As observações estão indisponíveis porque os lançamentos não puderam ser carregados.";
      insightsList.append(item);
      return;
    }
    if (insights.length === 0) {
      const item = document.createElement("li");
      item.textContent =
        entries.length === 0
          ? "Registre entradas e saídas para começar a acompanhar seus padrões."
          : "Ainda não há dados realizados em períodos comparáveis. As observações aparecem quando houver histórico suficiente.";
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

  for (const button of rangeButtons) {
    button.addEventListener("click", () => {
      const value = Number(button.dataset.analyticsMonths);
      if (value !== 6 && value !== 12) {
        throw new Error("O período escolhido para as análises é inválido.");
      }
      monthsToShow = value;
      for (const candidate of rangeButtons) {
        candidate.setAttribute(
          "aria-pressed",
          String(candidate === button),
        );
      }
      renderMonthlyChart(localToday());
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
