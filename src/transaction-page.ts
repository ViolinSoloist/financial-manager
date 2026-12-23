import { categoryName, transactionCategories } from "./domain/categories";
import { generateAutomaticEntries } from "./domain/automatic-entries";
import { formatMoney, parseBrlMoney } from "./domain/money";
import { notifyFinancialDataChanged } from "./financial-data-events";
import type {
  FinancialEntry,
  FixedEntryTemplate,
  TransactionClassification,
  TransactionDirection,
} from "./domain/model";
import { filterTransactions } from "./domain/transactions";
import {
  loadTransactionState,
  saveTransactions,
  TransactionStorageError,
} from "./storage/transaction-repository";
import type { FixedTemplateCatalog } from "./fixed-templates-page";

type EntryKind = TransactionClassification;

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

function formatEntryDate(date: string, time?: string): string {
  const formattedDate = new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T12:00:00.000Z`));
  return time ? `${formattedDate} às ${time}` : formattedDate;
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
): void {
  const dialog = requiredElement<HTMLDialogElement>("#transaction-dialog");
  const form = requiredElement<HTMLFormElement>("#transaction-form");
  const formTitle = requiredElement<HTMLElement>("#transaction-dialog-title");
  const formSubtitle = requiredElement<HTMLElement>(
    "#transaction-dialog-subtitle",
  );
  const formNote = requiredElement<HTMLElement>("#transaction-form-note");
  const dynamicFields =
    requiredElement<HTMLFieldSetElement>("#dynamic-entry-fields");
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
    requiredElement<HTMLInputElement>("#transaction-description");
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
      emptyState.hidden = true;
      transactionList.hidden = true;
      resultCount.textContent = "";
    }
  }

  function clearStorageError(): void {
    storageError.hidden = true;
    storageError.textContent = "";
    storageReady = true;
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
    expenseCategoryField.hidden = !isExpense;
    categoryInput.disabled = !isExpense;
    categoryInput.required = isExpense;
    expenseDetailField.hidden = !isExpense;
    descriptionInput.disabled = !isExpense;
    incomeOriginField.hidden = isExpense;
    incomeOriginInput.disabled = isExpense;
    incomeOriginInput.required = !isExpense;
    fixedTemplateLabel.textContent = isExpense
      ? "Conta ou assinatura"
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
    formNote.textContent = isDynamic
      ? "A data começa no dia de hoje. Você pode alterá-la e incluir um horário se quiser."
      : "O valor vem do modelo escolhido. O lançamento ficará pendente para você confirmar depois.";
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
      direction === "expense" ? "Adicionar gasto" : "Adicionar ganho";
    formSubtitle.textContent =
      direction === "expense"
        ? "Preencha os dados desta saída."
        : "Informe de onde veio este valor.";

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
  ): boolean {
    try {
      saveTransactions(
        nextEntries,
        window.localStorage,
        nextSuppressions,
      );
    } catch (error) {
      setStorageError(error, error instanceof DOMException);
      return false;
    }

    entries = nextEntries;
    suppressedAutomaticOccurrenceIds = [...nextSuppressions];
    clearStorageError();
    feedback.textContent = successMessage;
    feedback.hidden = false;
    renderTransactions();
    notifyFinancialDataChanged();
    return true;
  }

  function renderEntry(entry: FinancialEntry): HTMLElement {
    const row = document.createElement("article");
    row.className = `ledger-entry ${entry.direction}`;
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

  function renderTransactions(): void {
    if (!storageReady) {
      return;
    }

    const orderedEntries = filterTransactions(entries, {
      direction: "all",
      classification: "all",
      status: "all",
      categoryId: "all",
      search: "",
    });
    transactionList.replaceChildren(
      ...orderedEntries.map((entry) => renderEntry(entry)),
    );
    transactionList.hidden = orderedEntries.length === 0;
    resultCount.textContent = `${orderedEntries.length} ${
      orderedEntries.length === 1 ? "lançamento" : "lançamentos"
    }`;
    emptyState.hidden = orderedEntries.length > 0;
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
      const template = getManualTemplates(direction)
        .find((item) => item.id === fixedTemplateSelect.value);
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
    const transactionState = loadTransactionState(window.localStorage);
    entries = transactionState.entries;
    suppressedAutomaticOccurrenceIds =
      transactionState.suppressedAutomaticOccurrenceIds;
  } catch (error) {
    setStorageError(error, true);
  }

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
      updateEntryKind(selectedKind);
      if (selectedKind === "fixed") {
        updateFixedTemplateOptions();
        fixedTemplateSelect.focus();
      } else {
        amountInput.focus();
      }
    });
  }

  for (const button of closeButtons) {
    button.addEventListener("click", () => dialog.close());
  }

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
    if (commit(nextEntries, message)) {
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
  window.addEventListener("focus", syncAutomaticEntries);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      syncAutomaticEntries();
    }
  });
  syncAutomaticEntries();
}
