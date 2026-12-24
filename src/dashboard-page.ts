import { categoryName } from "./domain/categories";
import { calculatePeriodTotals } from "./domain/calculations";
import { formatDueCountdown } from "./domain/dates";
import { summarizeInvestments } from "./domain/investments";
import {
  expensesByCategory,
  monthlyFinancialFlow,
} from "./domain/analytics";
import { addMoney, formatMoney, moneyFromCents } from "./domain/money";
import type { FinancialEntry, FixedEntryTemplate, LocalDate } from "./domain/model";
import { filterTransactions } from "./domain/transactions";
import {
  dashboardPeriodLabels,
  dashboardPeriodRange,
  dashboardPeriodTotals,
  nextDashboardPeriod,
} from "./dashboard-periods";
import type { DashboardPeriod } from "./dashboard-periods";
import { financialDataChangedEvent } from "./financial-data-events";
import type { FixedTemplateCatalog } from "./fixed-templates-page";
import { renderPointLineChart } from "./point-line-chart";
import {
  TransactionStorageError,
  loadTransactions,
} from "./storage/transaction-repository";
import {
  InvestmentStorageError,
  investmentStorageKey,
  loadInvestments,
} from "./storage/investment-repository";
import type { KeyValueStorage } from "./storage/transaction-repository";

const chartColors = [
  "#1D5A96",
  "#3378A8",
  "#5D99BA",
  "#83B0C7",
  "#A7C5D1",
  "#677F9A",
  "#8997A7",
  "#B1B9C2",
] as const;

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

function formatDate(date: LocalDate): string {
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

function shortMonth(date: LocalDate): string {
  const [year, month] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("pt-BR", {
    month: "short",
    timeZone: "UTC",
  })
    .format(new Date(Date.UTC(year, month - 1, 1)))
    .replace(/\./g, "");
}

function amountOf(entries: readonly FinancialEntry[]): ReturnType<typeof moneyFromCents> {
  return entries.reduce(
    (total, entry) => addMoney(total, entry.amountCents),
    moneyFromCents(0),
  );
}

function fixedTemplateFor(
  templates: readonly FixedEntryTemplate[],
  entry: FinancialEntry,
): FixedEntryTemplate | undefined {
  return entry.fixedTemplateId
    ? templates.find((template) => template.id === entry.fixedTemplateId)
    : undefined;
}

export function initializeDashboardPage(
  fixedTemplateCatalog: FixedTemplateCatalog,
  storage: KeyValueStorage = window.localStorage,
): void {
  const periodButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>("[data-period-toggle]"),
  );
  const dataError = requiredElement<HTMLElement>("#dashboard-data-error");
  const flowRange = requiredElement<HTMLElement>("#dashboard-flow-range");
  const flowCard = requiredElement<HTMLElement>(".flow-card");
  const spendingCard = requiredElement<HTMLElement>(".spending-card");
  const flowChart = requiredElement<SVGSVGElement>("#dashboard-flow-chart");
  const flowEmpty = requiredElement<HTMLElement>("#dashboard-flow-empty");
  const spendingRange = requiredElement<HTMLElement>(
    "#dashboard-spending-range",
  );
  const spendingContent = requiredElement<HTMLElement>(".spending-content");
  const donutWrap = requiredElement<HTMLElement>("#dashboard-donut-wrap");
  const donut = requiredElement<HTMLElement>("#dashboard-donut");
  const donutTotal = requiredElement<HTMLElement>(
    "#dashboard-donut-total",
  );
  const donutEmpty = requiredElement<HTMLElement>("#dashboard-donut-empty");
  const categoryList = requiredElement<HTMLUListElement>(
    "#dashboard-category-list",
  );
  const pendingTotal = requiredElement<HTMLElement>(
    "#dashboard-pending-total",
  );
  const pendingCount = requiredElement<HTMLElement>(
    "#dashboard-pending-count",
  );
  const pendingList = requiredElement<HTMLElement>("#dashboard-bills-list");
  const pendingEmpty = requiredElement<HTMLElement>(
    "#dashboard-bills-empty",
  );
  const recentList = requiredElement<HTMLElement>(
    "#dashboard-transactions",
  );
  const recentEmpty = requiredElement<HTMLElement>(
    "#dashboard-transactions-empty",
  );
  const insightLabel = requiredElement<HTMLElement>(
    "#dashboard-insight-label",
  );
  const insightSign = requiredElement<HTMLElement>(
    "#dashboard-insight-sign",
  );
  const insightTitle = requiredElement<HTMLElement>(
    "#dashboard-insight-title",
  );
  const insightCopy = requiredElement<HTMLElement>(
    "#dashboard-insight-copy",
  );
  const insightFoot = requiredElement<HTMLElement>(
    "#dashboard-insight-foot",
  );
  const investmentReturn = requiredElement<HTMLElement>(
    "#dashboard-investment-return",
  );
  const investmentNote = requiredElement<HTMLElement>(
    "#dashboard-investment-note",
  );

  let entries: FinancialEntry[] = [];
  let investmentCount = 0;
  let investmentReturnCents = moneyFromCents(0);
  let investmentsAvailable = true;
  let entriesAvailable = true;
  let selectedPeriod: DashboardPeriod = "month";

  function currentTemplates(): FixedEntryTemplate[] {
    return [
      ...fixedTemplateCatalog.getTemplates("expense"),
      ...fixedTemplateCatalog.getTemplates("income"),
    ];
  }

  function refreshData(): void {
    const messages: string[] = [];
    try {
      entries = loadTransactions(storage);
      entriesAvailable = true;
    } catch (error) {
      entries = [];
      entriesAvailable = false;
      if (error instanceof TransactionStorageError) {
        messages.push(error.message);
      } else if (error instanceof DOMException) {
        messages.push(
          "O navegador não permitiu acessar os lançamentos salvos.",
        );
      } else {
        throw error;
      }
    }
    if (!fixedTemplateCatalog.isAvailable()) {
      messages.push("Não foi possível carregar os compromissos fixos.");
    }
    try {
      const assets = loadInvestments(storage);
      investmentsAvailable = true;
      investmentCount = assets.filter(
        (asset) => asset.kind === "investment",
      ).length;
      investmentReturnCents =
        summarizeInvestments(assets).investmentEarningsCents;
    } catch (error) {
      if (error instanceof InvestmentStorageError) {
        messages.push(error.message);
        investmentCount = 0;
        investmentsAvailable = false;
      } else if (error instanceof DOMException) {
        messages.push(
          "Não foi possível acessar os rendimentos dos investimentos.",
        );
        investmentCount = 0;
        investmentsAvailable = false;
      } else {
        throw error;
      }
    }
    dataError.textContent = messages.join(" ");
    dataError.hidden = messages.length === 0;

    renderDashboardPeriod();
    renderPendingItems();
    renderMonthlyFlow();
    renderCategoryDistribution();
    renderRecentEntries();
    renderInsight();
    renderInvestmentReturn();
  }

  function renderInvestmentReturn(): void {
    investmentReturn.textContent =
      !investmentsAvailable
        ? "—"
        : investmentCount > 0
          ? formatMoney(investmentReturnCents)
          : "—";
    investmentNote.textContent =
      !investmentsAvailable
        ? "Dados de investimento indisponíveis."
        : investmentCount > 0
          ? "Rendimento acumulado informado nos saldos."
          : "Sem dados de investimento registrados.";
  }

  function renderDashboardPeriod(): void {
    const today = localToday();
    const totals = dashboardPeriodTotals(entries, selectedPeriod, today);
    const periodLabel = dashboardPeriodLabels[selectedPeriod];
    for (const button of periodButtons) {
      const metric = button.dataset.metric;
      if (metric !== "income" && metric !== "expenses") {
        throw new Error("Um indicador do dashboard não possui um tipo válido.");
      }
      const value = button.querySelector<HTMLElement>("[data-period-value]");
      const range = button.querySelector<HTMLElement>("[data-period-range]");
      const pending = button.querySelector<HTMLElement>(
        "[data-period-pending]",
      );
      const label = button.querySelector<HTMLElement>("[data-period-label]");
      if (!value || !range || !pending || !label) {
        throw new Error("Um indicador do dashboard está sem dados de período.");
      }
      const realized =
        metric === "income" ? totals.incomeCents : totals.expenseCents;
      const pendingAmount =
        metric === "income"
          ? totals.pendingIncomeCents
          : totals.pendingExpenseCents;
      value.textContent = entriesAvailable ? formatMoney(realized) : "—";
      range.textContent = entriesAvailable ? totals.rangeLabel : "Dados indisponíveis";
      pending.textContent = entriesAvailable
        ? pendingAmount > 0
          ? `${formatMoney(pendingAmount)} pendente no período`
          : "Sem valor pendente no período"
        : "";
      label.textContent = periodLabel;
      button.setAttribute(
        "aria-label",
        `${metric === "income" ? "Entradas realizadas" : "Saídas realizadas"}: ${entriesAvailable ? formatMoney(realized) : "indisponível"}. Período atual: ${periodLabel}. Ative para alternar entre dia, semana, mês e ano.`,
      );
    }
  }

  function renderPendingItems(): void {
    const templates = currentTemplates();
    const pendingExpenses = entries
      .filter(
        (entry) =>
          entry.direction === "expense" &&
          entry.classification === "fixed" &&
          entry.status === "pending",
      )
      .sort((first, second) => first.date.localeCompare(second.date));
    pendingTotal.textContent = entriesAvailable
      ? formatMoney(amountOf(pendingExpenses))
      : "—";
    pendingCount.textContent = entriesAvailable
      ? `${pendingExpenses.length} ${
          pendingExpenses.length === 1 ? "lançamento pendente" : "lançamentos pendentes"
        }`
      : "Dados indisponíveis";
    pendingList.replaceChildren(
      ...pendingExpenses.slice(0, 5).map((entry) => {
        const row = document.createElement("div");
        const template = fixedTemplateFor(templates, entry);
        const dueOn =
          template?.kind === "one-time-expense" ? template.dueOn : undefined;
        row.className = "bill-row";
        if (dueOn) {
          row.dataset.dueOn = dueOn;
        }

        if (dueOn) {
          const [year, month, day] = dueOn.split("-").map(Number);
          const dueDate = document.createElement("time");
          dueDate.className = "bill-date";
          dueDate.dateTime = dueOn;
          const dayText = document.createElement("b");
          dayText.textContent = String(day).padStart(2, "0");
          const monthText = document.createElement("small");
          monthText.textContent = new Intl.DateTimeFormat("pt-BR", {
            month: "short",
            timeZone: "UTC",
          })
            .format(new Date(Date.UTC(year, month - 1, day)))
            .replace(/\./g, "")
            .toLocaleUpperCase("pt-BR");
          dueDate.append(dayText, monthText);
          row.append(dueDate);
        }

        const details = document.createElement("span");
        details.className = "bill-detail";
        const name = document.createElement("b");
        name.textContent = entry.description;
        const category = document.createElement("small");
        category.textContent = categoryName(entry.categoryId) ?? "Gasto fixo";
        const countdown = document.createElement("small");
        countdown.className = "bill-countdown";
        countdown.textContent = formatDueCountdown(dueOn, localToday());
        details.append(name, category, countdown);
        const amount = document.createElement("strong");
        amount.className = "money";
        amount.textContent = formatMoney(entry.amountCents);
        row.append(details, amount);
        return row;
      }),
    );
    pendingList.hidden = pendingExpenses.length === 0;
    pendingEmpty.hidden = pendingExpenses.length > 0 || !entriesAvailable;
  }

  function renderMonthlyFlow(): void {
    const today = localToday();
    const flows = monthlyFinancialFlow(entries, today, 6);
    const hasMovements = flows.some(
      (flow) => flow.incomeCents > 0 || flow.expenseCents > 0,
    );
    flowRange.textContent = `Últimos 6 meses até ${formatDate(today)}`;
    renderPointLineChart(
      flowChart,
      flows.map((flow) => `${shortMonth(flow.month)}/${flow.month.slice(2, 4)}`),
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
      ],
      (value) => formatMoney(moneyFromCents(value)),
    );
    flowChart.toggleAttribute("hidden", !hasMovements);
    flowEmpty.hidden = hasMovements || !entriesAvailable;
    flowCard.classList.toggle("is-empty", !hasMovements);
  }

  function renderCategoryDistribution(): void {
    const today = localToday();
    const range = dashboardPeriodRange("month", today);
    const categories = expensesByCategory(entries, range);
    const totals = calculatePeriodTotals(
      entries.filter(
        (entry) =>
          entry.date >= range.startOn &&
          entry.date <= range.endOn &&
          entry.direction === "expense" &&
          entry.status === "settled",
      ),
    );
    spendingRange.textContent = range.label;
    donutTotal.textContent = formatMoney(totals.expenseCents);
    categoryList.replaceChildren(
      ...categories.slice(0, 6).map((category, index) => {
        const item = document.createElement("li");
        const label = document.createElement("span");
        const dot = document.createElement("i");
        dot.className = "category-dot";
        dot.style.backgroundColor = chartColors[index % chartColors.length];
        const categoryNameElement = document.createElement("span");
        categoryNameElement.textContent = category.label;
        label.append(dot, categoryNameElement);
        const amount = document.createElement("strong");
        amount.textContent = formatMoney(category.amountCents);
        const percentage = document.createElement("small");
        percentage.textContent = `${category.percentage}%`;
        item.append(label, amount, percentage);
        return item;
      }),
    );
    categoryList.hidden = categories.length === 0;
    const hasExpenses = totals.expenseCents > 0;
    donut.hidden = !hasExpenses;
    donutEmpty.hidden = hasExpenses || !entriesAvailable;
    donutWrap.classList.toggle("is-empty", !hasExpenses);
    spendingContent.classList.toggle("is-empty", !hasExpenses);
    spendingCard.classList.toggle("is-empty", !hasExpenses);
    if (!hasExpenses) {
      donut.style.background = "var(--bg-subtle)";
      return;
    }
    let offset = 0;
    const segments = categories.map((category, index) => {
      const start = Math.min(offset, 100);
      offset =
        index === categories.length - 1
          ? 100
          : Math.min(100, offset + category.percentage);
      return `${chartColors[index % chartColors.length]} ${start}% ${offset}%`;
    });
    donut.style.background = `conic-gradient(${segments.join(", ")})`;
    donut.setAttribute(
      "aria-label",
      `Gastos realizados no mês: ${formatMoney(totals.expenseCents)}. ${categories
        .map(
          (category) =>
            `${category.label}: ${formatMoney(category.amountCents)}, ${category.percentage}%`,
        )
        .join("; ")}`,
    );
  }

  function renderRecentEntries(): void {
    const recentEntries = filterTransactions(entries, {
      direction: "all",
      classification: "all",
      status: "all",
      categoryId: "all",
      search: "",
    }).slice(0, 5);
    recentList.replaceChildren(
      ...recentEntries.map((entry) => {
        const row = document.createElement("div");
        row.className = "transaction-row";
        row.setAttribute("role", "row");
        const name = document.createElement("span");
        name.className = "transaction-name";
        name.setAttribute("role", "cell");
        const icon = document.createElement("span");
        icon.className = `transaction-icon ${entry.direction === "income" ? "income-icon" : "expense-icon"}`;
        icon.setAttribute("aria-hidden", "true");
        icon.textContent = entry.direction === "income" ? "+" : "−";
        const copy = document.createElement("span");
        copy.className = "transaction-copy";
        const title = document.createElement("b");
        title.textContent = entry.description;
        const subtitle = document.createElement("small");
        subtitle.textContent = `${categoryName(entry.categoryId) ?? "Sem categoria"} · ${entry.classification === "fixed" ? "Fixo" : "Dinâmico"} · ${entry.status === "pending" ? "Pendente" : "Realizado"}`;
        copy.append(title, subtitle);
        name.append(icon, copy);
        const category = document.createElement("span");
        category.setAttribute("role", "cell");
        category.dataset.label = "Categoria";
        category.textContent = categoryName(entry.categoryId) ?? "—";
        const date = document.createElement("span");
        date.setAttribute("role", "cell");
        date.dataset.label = "Data";
        date.textContent = formatDate(entry.date);
        const type = document.createElement("span");
        type.setAttribute("role", "cell");
        type.dataset.label = "Tipo";
        const typeLabel = document.createElement("span");
        typeLabel.className = `type-label ${entry.direction === "income" ? "income-label" : ""}`;
        typeLabel.textContent = entry.classification === "fixed" ? "Fixo" : "Dinâmico";
        type.append(typeLabel);
        const amount = document.createElement("strong");
        amount.className = "money";
        amount.setAttribute("role", "cell");
        amount.dataset.label = "Valor";
        amount.textContent = `${entry.direction === "income" ? "+" : "−"} ${formatMoney(entry.amountCents)}`;
        row.append(name, category, date, type, amount);
        return row;
      }),
    );
    recentList.hidden = recentEntries.length === 0;
    recentEmpty.hidden = recentEntries.length > 0 || !entriesAvailable;
  }

  function renderInsight(): void {
    const today = localToday();
    const range = dashboardPeriodRange("month", today);
    const currentEntries = entries.filter(
      (entry) =>
        entry.date >= range.startOn &&
        entry.date <= range.endOn &&
        entry.direction === "expense" &&
        entry.status === "settled",
    );
    const previousMonth = new Date(
      Date.UTC(
        Number(today.slice(0, 4)),
        Number(today.slice(5, 7)) - 2,
        1,
      ),
    );
    const previousStart = `${previousMonth.getUTCFullYear()}-${String(previousMonth.getUTCMonth() + 1).padStart(2, "0")}-01`;
    const previousEndDay = Math.min(
      Number(today.slice(8, 10)),
      new Date(
        Date.UTC(
          previousMonth.getUTCFullYear(),
          previousMonth.getUTCMonth() + 1,
          0,
        ),
      ).getUTCDate(),
    );
    const previousEnd = `${previousMonth.getUTCFullYear()}-${String(previousMonth.getUTCMonth() + 1).padStart(2, "0")}-${String(previousEndDay).padStart(2, "0")}`;
    const previousEntries = entries.filter(
      (entry) =>
        entry.date >= previousStart &&
        entry.date <= previousEnd &&
        entry.direction === "expense" &&
        entry.status === "settled",
    );

    insightLabel.textContent = "UM OLHAR SOBRE O MÊS";
    insightSign.textContent = "·";
    if (currentEntries.length === 0 || previousEntries.length === 0) {
      insightTitle.textContent = "Ainda não há histórico suficiente para comparar.";
      insightCopy.textContent =
        "Registre as movimentações realizadas; os lançamentos pendentes não entram nesta comparação.";
      insightFoot.textContent = "Nenhum dado foi estimado.";
      return;
    }
    const currentTotal = amountOf(currentEntries);
    const previousTotal = amountOf(previousEntries);
    const difference = currentTotal - previousTotal;
    insightSign.textContent = difference > 0 ? "↗" : difference < 0 ? "↘" : "·";
    if (difference === 0) {
      insightTitle.textContent = "Seus gastos estão no mesmo nível do período anterior.";
      insightCopy.textContent = `Nos dois períodos, as saídas pagas somaram ${formatMoney(currentTotal)}.`;
    } else {
      insightTitle.textContent =
        difference > 0
          ? `Seus gastos estão ${formatMoney(moneyFromCents(difference))} acima do período anterior.`
          : `Seus gastos estão ${formatMoney(moneyFromCents(Math.abs(difference)))} abaixo do período anterior.`;
      insightCopy.textContent = `Período atual: ${formatMoney(currentTotal)}. Mesmo intervalo anterior: ${formatMoney(previousTotal)}.`;
    }
    insightFoot.textContent = "Comparação entre dias equivalentes dos dois meses.";
  }

  for (const button of periodButtons) {
    button.addEventListener("click", () => {
      selectedPeriod = nextDashboardPeriod(selectedPeriod);
      renderDashboardPeriod();
    });
  }

  window.addEventListener(financialDataChangedEvent, refreshData);
  window.addEventListener("storage", (event) => {
    if (
      event.key === "organiza.transactions.v1" ||
      event.key === "organiza.fixed-templates.v1" ||
      event.key === investmentStorageKey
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
