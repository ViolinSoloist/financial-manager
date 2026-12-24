import {
  budgetProgress,
  isLocalMonth,
  unbudgetedExpenseTotals,
} from "./domain/budgets";
import { categoryName, transactionCategories } from "./domain/categories";
import { formatMoney, moneyFromCents, parseBrlMoney } from "./domain/money";
import type { FinancialEntry, LocalDate } from "./domain/model";
import type { MonthlyBudget } from "./domain/budgets";
import { financialDataChangedEvent, notifyFinancialDataChanged } from "./financial-data-events";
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
  return new Intl.DateTimeFormat("pt-BR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, monthNumber - 1, 1)));
}

function makeAction(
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

export function initializeBudgetPage(
  storage: KeyValueStorage = window.localStorage,
): void {
  const monthSelect = requiredElement<HTMLSelectElement>("#budget-period");
  const prevMonthButton = requiredElement<HTMLButtonElement>("#budget-month-prev");
  const nextMonthButton = requiredElement<HTMLButtonElement>("#budget-month-next");
  const addButton = requiredElement<HTMLButtonElement>("#budget-add");
  const emptyAddButton =
    requiredElement<HTMLButtonElement>("#budget-empty-add");
  const dialog = requiredElement<HTMLDialogElement>("#budget-dialog");
  const form = requiredElement<HTMLFormElement>("#budget-form");
  const categoryInput =
    requiredElement<HTMLSelectElement>("#budget-category");
  const amountInput =
    requiredElement<HTMLInputElement>("#budget-limit");
  const formMonthInput =
    requiredElement<HTMLInputElement>("#budget-form-month");
  const formError = requiredElement<HTMLElement>("#budget-form-error");
  const errorMessage = requiredElement<HTMLElement>("#budget-data-error");
  const feedback = requiredElement<HTMLElement>("#budget-feedback");
  const limitTotal = requiredElement<HTMLElement>("#budget-total-limit");
  const spentTotal = requiredElement<HTMLElement>("#budget-total-spent");
  const pendingTotal = requiredElement<HTMLElement>("#budget-total-pending");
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
  let editingId: string | null = null;
  let budgetsAvailable = true;
  let transactionsAvailable = true;
  let selectedMonth = localToday().slice(0, 7);

  const categoryPrompt = document.createElement("option");
  categoryPrompt.value = "";
  categoryPrompt.textContent = "Selecione uma categoria";
  categoryInput.append(categoryPrompt);
  for (const category of transactionCategories.expense) {
    const option = document.createElement("option");
    option.value = category.id;
    option.textContent = category.label;
    categoryInput.append(option);
  }

  function clearError(): void {
    formError.textContent = "";
    formError.hidden = true;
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
    errorMessage.textContent = errors.join(" ");
    errorMessage.hidden = errors.length === 0;
    render();
  }

  function renderBudget(progress: ReturnType<typeof budgetProgress>[number]): HTMLElement {
    const card = document.createElement("article");
    card.className = `budget-card ${progress.state}`;

    const heading = document.createElement("header");
    heading.className = "budget-card-heading";
    const title = document.createElement("h3");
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

    const amounts = document.createElement("div");
    amounts.className = "budget-card-amounts";
    const spent = document.createElement("strong");
    spent.textContent = formatMoney(progress.spentCents);
    const limit = document.createElement("span");
    limit.textContent = `de ${formatMoney(progress.budget.limitCents)}`;
    amounts.append(spent, limit);

    const track = document.createElement("div");
    track.className = "budget-progress-track";
    track.setAttribute("role", "progressbar");
    track.setAttribute("aria-label", `Uso do orçamento de ${progress.categoryLabel}`);
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", "100");
    track.setAttribute("aria-valuenow", String(progress.percentage));
    const fill = document.createElement("span");
    fill.className = "budget-progress-fill";
    fill.style.width = `${Math.min(progress.percentage, 100)}%`;
    track.append(fill);

    const details = document.createElement("div");
    details.className = "budget-card-details";
    const remaining = document.createElement("span");
    remaining.textContent =
      progress.overByCents > 0
        ? `Ultrapassou em ${formatMoney(progress.overByCents)}`
        : `Restam ${formatMoney(progress.remainingCents)}`;
    const percentage = document.createElement("strong");
    percentage.textContent = `${progress.percentage}%`;
    details.append(remaining, percentage);

    const pending = document.createElement("p");
    pending.className = "budget-pending-note";
    pending.textContent =
      progress.pendingCents > 0
        ? `${formatMoney(progress.pendingCents)} pendentes nesta categoria; não incluídos no gasto realizado.`
        : "Nenhum lançamento pendente nesta categoria.";

    const actions = document.createElement("div");
    actions.className = "budget-actions";
    const edit = makeAction(
      "Editar",
      "entry-action",
      `Editar orçamento de ${progress.categoryLabel}`,
    );
    edit.addEventListener("click", () => openForm(progress.budget));
    const remove = makeAction(
      "Remover",
      "entry-action remove-action",
      `Remover orçamento de ${progress.categoryLabel}`,
    );
    remove.addEventListener("click", () => {
      if (
        !window.confirm(
          `Remover o orçamento de ${progress.categoryLabel} para ${monthName(progress.budget.month)}?`,
        )
      ) {
        return;
      }
      commit(
        budgets.filter((budget) => budget.id !== progress.budget.id),
        "Orçamento removido.",
      );
    });
    actions.append(edit, remove);
    card.append(heading, amounts, track, details, pending, actions);
    return card;
  }

  function renderUnbudgeted(month: string): void {
    const totals = unbudgetedExpenseTotals(budgets, entries, month);
    const ordered = [...totals].sort((first, second) => second[1] - first[1]);
    unbudgetedList.replaceChildren(
      ...ordered.map(([categoryId, amount]) => {
        const row = document.createElement("div");
        row.className = "budget-unbudgeted-row";
        const label = document.createElement("span");
        label.textContent = categoryName(categoryId) ?? "Outras saídas";
        const value = document.createElement("strong");
        value.textContent = formatMoney(amount);
        row.append(label, value);
        return row;
      }),
    );
    unbudgetedList.hidden = ordered.length === 0;
    unbudgetedEmpty.hidden = ordered.length > 0 || !transactionsAvailable;
    unbudgetedHeading.textContent =
      ordered.length === 0
        ? "Sem gastos fora dos orçamentos"
        : "Gastos sem orçamento";
  }

  function availableMonths(): string[] {
    const months = new Set(budgets.map((budget) => budget.month));
    if (months.size === 0) {
      months.add(localToday().slice(0, 7));
    }
    return [...months].sort((a, b) => b.localeCompare(a));
  }

  function syncMonthSelector(): string {
    const months = availableMonths();
    if (!months.includes(selectedMonth)) {
      const currentMonth = localToday().slice(0, 7);
      selectedMonth = months.includes(currentMonth) ? currentMonth : months[0];
    }

    const currentMonth = localToday().slice(0, 7);
    monthSelect.replaceChildren(
      ...months.map((month) => {
        const option = document.createElement("option");
        option.value = month;
        const formatted = monthName(month);
        const label = formatted.charAt(0).toUpperCase() + formatted.slice(1);
        option.textContent = month === currentMonth ? `${label} (atual)` : label;
        return option;
      }),
    );
    monthSelect.value = selectedMonth;
    monthSelect.disabled = months.length <= 1;

    const index = months.indexOf(selectedMonth);
    // Lista está em ordem decrescente (mais recente no índice 0)
    prevMonthButton.disabled = index >= months.length - 1;
    nextMonthButton.disabled = index <= 0;

    return selectedMonth;
  }

  function render(): void {
    const month = syncMonthSelector();
    if (!isLocalMonth(month)) {
      throw new Error("O mês selecionado para os orçamentos é inválido.");
    }
    caption.textContent = `Limites e movimentações de ${monthName(month)}.`;
    const progress = budgetProgress(budgets, entries, month);
    const totalLimit = progress.reduce(
      (total, item) => total + item.budget.limitCents,
      0,
    );
    const totalSpent = progress.reduce(
      (total, item) => total + item.spentCents,
      0,
    );
    const totalPending = progress.reduce(
      (total, item) => total + item.pendingCents,
      0,
    );
    limitTotal.textContent = budgetsAvailable
      ? formatMoney(moneyFromCents(totalLimit))
      : "—";
    spentTotal.textContent = transactionsAvailable
      ? formatMoney(moneyFromCents(totalSpent))
      : "—";
    pendingTotal.textContent = transactionsAvailable
      ? formatMoney(moneyFromCents(totalPending))
      : "—";
    list.replaceChildren(...progress.map(renderBudget));
    list.hidden =
      progress.length === 0 || !budgetsAvailable || !transactionsAvailable;
    emptyState.hidden =
      progress.length > 0 || !budgetsAvailable || !transactionsAvailable;
    renderUnbudgeted(month);
  }

  function openForm(budget?: MonthlyBudget): void {
    if (!budgetsAvailable) {
      return;
    }
    form.reset();
    clearError();
    editingId = budget?.id ?? null;
    categoryInput.value = budget?.categoryId ?? "";
    amountInput.value = budget
      ? `${Math.floor(budget.limitCents / 100)},${String(budget.limitCents % 100).padStart(2, "0")}`
      : "";
    formMonthInput.value = budget?.month ?? selectedMonth;
    requiredElement<HTMLElement>("#budget-dialog-title").textContent =
      budget ? "Editar orçamento" : "Novo orçamento";
    dialog.showModal();
    categoryInput.focus();
  }

  function commit(nextBudgets: MonthlyBudget[], message: string): void {
    try {
      saveBudgets(nextBudgets, storage);
    } catch (error) {
      if (error instanceof BudgetStorageError) {
        formError.textContent = error.message;
        formError.hidden = false;
        return;
      }
      if (error instanceof DOMException) {
        errorMessage.textContent =
          "O navegador não permitiu salvar os orçamentos.";
        errorMessage.hidden = false;
        return;
      }
      throw error;
    }
    budgets = nextBudgets;
    feedback.textContent = message;
    feedback.hidden = false;
    render();
    notifyFinancialDataChanged();
  }

  form.addEventListener("input", clearError);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    clearError();
    const amount = parseBrlMoney(amountInput.value);
    const month = formMonthInput.value;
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
    if (!category) {
      formError.textContent = "Selecione uma categoria válida.";
      formError.hidden = false;
      return;
    }
    const duplicate = budgets.some(
      (budget) =>
        budget.id !== editingId &&
        budget.month === month &&
        budget.categoryId === category.id,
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
      categoryId: category.id,
      limitCents: amount,
    };
    const nextBudgets = editingId
      ? budgets.map((budget) =>
          budget.id === editingId ? nextBudget : budget,
        )
      : [...budgets, nextBudget];
    selectedMonth = month;
    commit(
      nextBudgets,
      editingId ? "Orçamento atualizado." : "Orçamento cadastrado.",
    );
    if (!formError.hidden) {
      return;
    }
    dialog.close();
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

  prevMonthButton.addEventListener("click", () => {
    const months = availableMonths();
    const index = months.indexOf(selectedMonth);
    if (index < months.length - 1) {
      selectedMonth = months[index + 1];
      render();
    }
  });

  nextMonthButton.addEventListener("click", () => {
    const months = availableMonths();
    const index = months.indexOf(selectedMonth);
    if (index > 0) {
      selectedMonth = months[index - 1];
      render();
    }
  });
  for (const button of document.querySelectorAll<HTMLElement>(
    "[data-close-budget-dialog]",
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
    if (
      event.key === budgetStorageKey ||
      event.key === "organiza.transactions.v1"
    ) {
      refreshData();
    }
  });
  window.addEventListener("focus", refreshData);

  refreshData();
}
