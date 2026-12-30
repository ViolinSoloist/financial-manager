import { categoryName } from "./domain/categories";
import { calculatePeriodTotals } from "./domain/calculations";
import {
  monthlyReportingEntriesAsFinancialEntries,
  selectReportingEntries,
} from "./domain/credit-cards";
import { summarizeInvestments } from "./domain/investments";
import {
  dailyFinancialFlow,
  expensesByCategory,
} from "./domain/analytics";
import { addMoney, formatMoney, moneyFromCents } from "./domain/money";
import type { FinancialEntry, LocalDate, ReportingBasis } from "./domain/model";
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
  CreditLedgerStorageError,
  creditLedgerStorageKey,
  loadCreditLedger,
} from "./storage/credit-ledger-repository";
import type { CreditLedgerData } from "./storage/credit-ledger-repository";
import {
  TransactionStorageError,
  loadTransactions,
} from "./storage/transaction-repository";
import {
  loadReportingBasis,
  ReportingBasisStorageError,
  reportingBasisStorageKey,
} from "./storage/reporting-basis-repository";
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

function amountOf(entries: readonly FinancialEntry[]): ReturnType<typeof moneyFromCents> {
  return entries.reduce(
    (total, entry) => addMoney(total, entry.amountCents),
    moneyFromCents(0),
  );
}

export function initializeDashboardPage(
  _fixedTemplateCatalog: FixedTemplateCatalog,
  storage: KeyValueStorage = window.localStorage,
): void {
  const periodButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>("[data-period-toggle]"),
  );
  const dataError = requiredElement<HTMLElement>("#dashboard-data-error");
  const flowRange = requiredElement<HTMLElement>("#dashboard-flow-range");
  const flowExpenseLabel = requiredElement<HTMLElement>(
    "#dashboard-flow-expense-label",
  );
  const flowCaption = requiredElement<HTMLElement>("#dashboard-flow-caption");
  const flowCard = requiredElement<HTMLElement>(".flow-card");
  const spendingCard = requiredElement<HTMLElement>(".spending-card");
  const flowChart = requiredElement<SVGSVGElement>("#dashboard-flow-chart");
  const flowEmpty = requiredElement<HTMLElement>("#dashboard-flow-empty");
  const spendingRange = requiredElement<HTMLElement>(
    "#dashboard-spending-range",
  );
  const spendingBasisLabel = requiredElement<HTMLElement>(
    "#dashboard-spending-basis",
  );
  const spendingContent = requiredElement<HTMLElement>(".spending-content");
  const donutWrap = requiredElement<HTMLElement>("#dashboard-donut-wrap");
  const donut = requiredElement<HTMLElement>("#dashboard-donut");
  const donutTotal = requiredElement<HTMLElement>(
    "#dashboard-donut-total",
  );
  const donutTotalLabel = requiredElement<HTMLElement>(
    "#dashboard-donut-total-label",
  );
  const donutEmpty = requiredElement<HTMLElement>("#dashboard-donut-empty");
  const categoryList = requiredElement<HTMLUListElement>(
    "#dashboard-category-list",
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
  let creditLedger: CreditLedgerData = {
    cards: [],
    purchases: [],
    installments: [],
    payments: [],
  };
  let reportingBasis: ReportingBasis = "cash";
  let investmentCount = 0;
  let investmentReturnCents = moneyFromCents(0);
  let investmentsAvailable = true;
  let entriesAvailable = true;
  let creditLedgerAvailable = true;
  let reportingBasisAvailable = true;
  let selectedPeriod: DashboardPeriod = "week";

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
    try {
      creditLedger = loadCreditLedger(storage);
      creditLedgerAvailable = true;
    } catch (error) {
      creditLedgerAvailable = false;
      if (
        error instanceof CreditLedgerStorageError ||
        error instanceof DOMException
      ) {
        messages.push(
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
        messages.push(
          error instanceof Error
            ? error.message
            : "Não foi possível acessar a base dos relatórios.",
        );
      } else {
        throw error;
      }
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
    const available = reportingAvailable();
    const reportEntries = reportingEntries(
      selectedPeriod === "day" || selectedPeriod === "week"
        ? "daily"
        : "monthly",
    );
    const totals = dashboardPeriodTotals(reportEntries, selectedPeriod, today);
    const periodLabel = dashboardPeriodLabels[selectedPeriod];
    const expenseLabel =
      reportingBasis === "accrual" ? "Despesas por competência" : "Despesas pagas";
    for (const button of periodButtons) {
      const metric = button.dataset.metric;
      if (metric !== "income" && metric !== "expenses") {
        throw new Error("Um indicador do dashboard não possui um tipo válido.");
      }
      const value = button.querySelector<HTMLElement>("[data-period-value]");
      const range = button.querySelector<HTMLElement>("[data-period-range]");
      const label = button.querySelector<HTMLElement>("[data-period-label]");
      const heading =
        button.querySelector<HTMLElement>("[data-period-heading]");
      if (!value || !range || !label || !heading) {
        throw new Error("Um indicador do dashboard está sem dados de período.");
      }
      const headingText =
        metric === "income" ? "Entradas recebidas" : expenseLabel;
      heading.textContent = headingText;
      const realized =
        metric === "income" ? totals.incomeCents : totals.expenseCents;
      value.textContent = available ? formatMoney(realized) : "—";
      range.textContent = available ? totals.rangeLabel : "Dados indisponíveis";
      label.textContent = periodLabel;
      button.setAttribute(
        "aria-label",
        `${headingText}: ${available ? formatMoney(realized) : "indisponível"}. Período atual: ${periodLabel}. Ative para alternar entre dia, semana, mês e ano.`,
      );
    }
  }

  function renderMonthlyFlow(): void {
    const today = localToday();
    const available = reportingAvailable();
    const flows = dailyFinancialFlow(reportingEntries("daily"), today, 7);
    const hasMovements = flows.some(
      (flow) => flow.incomeCents > 0 || flow.expenseCents > 0,
    );
    const basisLabel =
      reportingBasis === "accrual" ? "Competência" : "Caixa";
    flowRange.textContent = `${basisLabel} · últimos 7 dias até ${formatDate(today)}`;
    flowExpenseLabel.textContent =
      reportingBasis === "accrual" ? "Despesas registradas" : "Despesas pagas";
    flowCaption.textContent =
      reportingBasis === "accrual"
        ? "Competência: parcelas sem dia próprio não aparecem no gráfico diário."
        : "Caixa: faturas pagas são detalhadas por categoria na data do pagamento.";
    flowChart.setAttribute(
      "aria-label",
      `Entradas e despesas dos últimos sete dias na base ${basisLabel}`,
    );
    renderPointLineChart(
      flowChart,
      flows.map((flow) => {
        const [year, month, day] = flow.date.split("-").map(Number);
        return new Intl.DateTimeFormat("pt-BR", {
          day: "numeric",
          month: "short",
          timeZone: "UTC",
        })
          .format(new Date(Date.UTC(year, month - 1, day)))
          .replace(/\./g, "");
      }),
      [
        {
          id: "income",
          label: "Entradas",
          values: flows.map((flow) => flow.incomeCents),
        },
        {
          id: "expense",
          label: "Despesas",
          values: flows.map((flow) => flow.expenseCents),
        },
      ],
      (value) => formatMoney(moneyFromCents(value)),
    );
    flowChart.toggleAttribute("hidden", !hasMovements || !available);
    flowEmpty.hidden = hasMovements && available;
    flowEmpty.textContent = !available
      ? "Dados do relatório indisponíveis."
      : !hasMovements
        ? "Sem transações na última semana"
        : "";
    flowCard.classList.toggle("is-empty", !hasMovements || !available);
  }

  function renderCategoryDistribution(): void {
    const today = localToday();
    const available = reportingAvailable();
    const range = dashboardPeriodRange("month", today);
    const reportEntries = reportingEntries("monthly");
    const categories = expensesByCategory(reportEntries, range);
    const totals = calculatePeriodTotals(
      reportEntries.filter(
        (entry) =>
          entry.date >= range.startOn &&
          entry.date <= range.endOn &&
          entry.direction === "expense" &&
          entry.status === "settled",
      ),
    );
    spendingRange.textContent = range.label;
    spendingBasisLabel.textContent =
      reportingBasis === "accrual" ? "Competência" : "Caixa";
    donutTotalLabel.textContent =
      reportingBasis === "accrual" ? "Total por competência" : "Total pago";
    donutTotal.textContent = available ? formatMoney(totals.expenseCents) : "—";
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
    categoryList.hidden = categories.length === 0 || !available;
    const hasExpenses = totals.expenseCents > 0;
    donut.hidden = !hasExpenses || !available;
    donutEmpty.hidden = hasExpenses && available;
    donutEmpty.textContent = available
      ? reportingBasis === "accrual"
        ? "Sem despesas por competência neste mês."
        : "Sem despesas pagas neste mês."
      : "Dados do relatório indisponíveis.";
    donutWrap.classList.toggle("is-empty", !hasExpenses);
    spendingContent.classList.toggle("is-empty", !hasExpenses);
    spendingCard.classList.toggle("is-empty", !hasExpenses);
    if (!hasExpenses || !available) {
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
      `Despesas no mês pela base ${reportingBasis === "accrual" ? "Competência" : "Caixa"}: ${formatMoney(totals.expenseCents)}. ${categories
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
      status: "settled",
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
        subtitle.textContent = `${categoryName(entry.categoryId) ?? "Sem categoria"} · ${entry.classification === "fixed" ? "Fixo" : "Dinâmico"}`;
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
    const available = reportingAvailable();
    const reportEntries = reportingEntries(
      reportingBasis === "cash" ? "daily" : "monthly",
    );
    const currentEntries = reportEntries.filter(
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
    const previousMonthLastDay = new Date(
      Date.UTC(
        previousMonth.getUTCFullYear(),
        previousMonth.getUTCMonth() + 1,
        0,
      ),
    ).getUTCDate();
    const previousEndDay =
      reportingBasis === "accrual"
        ? previousMonthLastDay
        : Math.min(Number(today.slice(8, 10)), previousMonthLastDay);
    const previousEnd = `${previousMonth.getUTCFullYear()}-${String(previousMonth.getUTCMonth() + 1).padStart(2, "0")}-${String(previousEndDay).padStart(2, "0")}`;
    const previousEntries = reportEntries.filter(
      (entry) =>
        entry.date >= previousStart &&
        entry.date <= previousEnd &&
        entry.direction === "expense" &&
        entry.status === "settled",
    );

    insightLabel.textContent = "UM OLHAR SOBRE O MÊS";
    insightSign.textContent = "·";
    if (!available) {
      insightTitle.textContent = "Os dados não estão disponíveis para comparação.";
      insightCopy.textContent =
        "Verifique os dados de cartão e a preferência de relatórios.";
      insightFoot.textContent = "Nenhum total foi estimado.";
      return;
    }
    if (currentEntries.length === 0 || previousEntries.length === 0) {
      insightTitle.textContent = "Ainda não há histórico suficiente para comparar.";
      insightCopy.textContent =
        reportingBasis === "accrual"
          ? "Registre compras e movimentações para comparar os meses pela competência das faturas."
          : "Registre as movimentações realizadas; valores em aberto ficam em Mensalidades e não entram nesta comparação.";
      insightFoot.textContent = "Nenhum dado foi estimado.";
      return;
    }
    const currentTotal = amountOf(currentEntries);
    const previousTotal = amountOf(previousEntries);
    const difference = currentTotal - previousTotal;
    const expensePhrase =
      reportingBasis === "accrual"
        ? "despesas por competência"
        : "despesas pagas";
    insightSign.textContent = difference > 0 ? "↗" : difference < 0 ? "↘" : "·";
    if (difference === 0) {
      insightTitle.textContent = "Seus gastos estão no mesmo nível do período anterior.";
      insightCopy.textContent = `Nos dois períodos, as ${expensePhrase} somaram ${formatMoney(currentTotal)}.`;
    } else {
      insightTitle.textContent =
        difference > 0
          ? `Seus gastos estão ${formatMoney(moneyFromCents(difference))} acima do período anterior.`
          : `Seus gastos estão ${formatMoney(moneyFromCents(Math.abs(difference)))} abaixo do período anterior.`;
      insightCopy.textContent = `Período atual: ${formatMoney(currentTotal)}. Mesmo intervalo anterior: ${formatMoney(previousTotal)}.`;
    }
    insightFoot.textContent =
      reportingBasis === "accrual"
        ? "Comparação entre meses pela competência das faturas."
        : "Comparação entre dias equivalentes dos dois meses.";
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
      event.key === investmentStorageKey ||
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