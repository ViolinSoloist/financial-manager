import { transactionCategories } from "./domain/categories";
import { formatDueCountdown } from "./domain/dates";
import {
  monthlyEquivalentCents,
  recurrenceLabel,
} from "./domain/fixed-template-schedule";
import {
  financialDataChangedEvent,
  notifyFinancialDataChanged,
} from "./financial-data-events";
import { formatMoney, moneyFromCents, parseBrlMoney } from "./domain/money";
import type {
  FixedEntryTemplate,
  LocalDate,
  RecurrenceSchedule,
  TransactionDirection,
} from "./domain/model";
import {
  FixedTemplateStorageError,
  loadFixedTemplates,
  saveFixedTemplates,
} from "./storage/fixed-template-repository";
import type { KeyValueStorage } from "./storage/transaction-repository";

export interface FixedTemplateCatalog {
  getTemplates(direction: TransactionDirection): readonly FixedEntryTemplate[];
  isAvailable(): boolean;
  subscribe(listener: () => void): () => void;
}

type TemplateKind = FixedEntryTemplate["kind"];

interface TemplateSection {
  readonly kinds: readonly TemplateKind[];
  readonly container: HTMLElement;
  readonly list: HTMLElement;
  readonly empty: HTMLElement;
}

function requiredElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) {
    throw new Error(`Elemento obrigatório não encontrado: ${selector}`);
  }

  return element;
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

function localToday(): LocalDate {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function isLocalDate(value: string): value is LocalDate {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function directionForKind(kind: TemplateKind): TransactionDirection {
  return kind === "fixed-income" || kind === "one-time-income"
    ? "income"
    : "expense";
}

function kindLabel(template: FixedEntryTemplate): string {
  switch (template.kind) {
    case "subscription":
      return `Assinatura · ${recurrenceLabel(template.schedule)} · dia ${template.cycleDay}`;
    case "bill":
      return template.expiresOn
        ? `Conta · ${recurrenceLabel(template.schedule)} · válida até ${formatDate(template.expiresOn)}`
        : `Conta · ${recurrenceLabel(template.schedule)} · validade não informada`;
    case "fixed-income":
      return `Ganho fixo · ${recurrenceLabel(template.schedule)} · ${
        template.autoGenerate ? "lançamento automático" : "lançamento manual"
      }`;
    case "one-time-expense":
      return `Pagamento único · ${formatDueCountdown(template.dueOn, localToday())}`;
    case "one-time-income":
      return `Recebimento único · ${formatIncomeCountdown(template.dueOn)}`;
  }
}

function formatIncomeCountdown(dueOn: LocalDate): string {
  return formatDueCountdown(dueOn, localToday())
    .replace("Vence hoje", "Previsto para hoje")
    .replace("Vence em ", "Previsto em ")
    .replace("Atrasada há ", "Atrasado há ");
}

function formatDate(date: LocalDate): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short" }).format(
    new Date(year, month - 1, day),
  );
}

function isRecurringTemplate(
  template: FixedEntryTemplate,
): template is Extract<
  FixedEntryTemplate,
  { kind: "subscription" | "bill" | "fixed-income" }
> {
  return (
    template.kind === "subscription" ||
    template.kind === "bill" ||
    template.kind === "fixed-income"
  );
}

export function initializeFixedTemplatesPage(
  storage: KeyValueStorage = window.localStorage,
): FixedTemplateCatalog {
  const dialog = requiredElement<HTMLDialogElement>("#fixed-template-dialog");
  const form = requiredElement<HTMLFormElement>("#fixed-template-form");
  const dialogTitle = requiredElement<HTMLElement>(
    "#fixed-template-dialog-title",
  );
  const kindInput = requiredElement<HTMLSelectElement>("#fixed-template-kind");
  const nameInput = requiredElement<HTMLInputElement>("#fixed-template-name");
  const amountInput = requiredElement<HTMLInputElement>(
    "#fixed-template-amount",
  );
  const categoryInput = requiredElement<HTMLSelectElement>(
    "#fixed-template-category",
  );
  const categoryField = requiredElement<HTMLElement>(
    "#fixed-template-category-field",
  );
  const frequencyInput = requiredElement<HTMLSelectElement>(
    "#fixed-template-frequency",
  );
  const frequencyField = requiredElement<HTMLElement>(
    "#fixed-template-frequency-field",
  );
  const cycleDayInput = requiredElement<HTMLInputElement>(
    "#fixed-template-cycle-day",
  );
  const cycleField = requiredElement<HTMLElement>("#fixed-template-cycle-field");
  const intervalInput = requiredElement<HTMLInputElement>(
    "#fixed-template-interval",
  );
  const intervalField = requiredElement<HTMLElement>(
    "#fixed-template-interval-field",
  );
  const unitInput = requiredElement<HTMLSelectElement>(
    "#fixed-template-unit",
  );
  const unitField = requiredElement<HTMLElement>("#fixed-template-unit-field");
  const expiresOnInput = requiredElement<HTMLInputElement>(
    "#fixed-template-expires-on",
  );
  const expiresField = requiredElement<HTMLElement>(
    "#fixed-template-expires-field",
  );
  const dueOnInput = requiredElement<HTMLInputElement>(
    "#fixed-template-due-on",
  );
  const dueField = requiredElement<HTMLElement>("#fixed-template-due-field");
  const autoGenerateInput = requiredElement<HTMLInputElement>(
    "#fixed-template-auto-generate",
  );
  const autoField = requiredElement<HTMLElement>("#fixed-template-auto-field");
  const formNote = requiredElement<HTMLElement>("#fixed-template-form-note");
  const formError = requiredElement<HTMLElement>(
    "#fixed-template-form-error",
  );
  const storageError = requiredElement<HTMLElement>(
    "#fixed-template-storage-error",
  );
  const feedback = requiredElement<HTMLElement>("#fixed-template-feedback");
  const addButton = requiredElement<HTMLButtonElement>(
    "[data-open-fixed-template]",
  );
  const closeButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>(
      "[data-close-fixed-template-dialog]",
    ),
  );
  const submitButton = requiredElement<HTMLButtonElement>(
    "#fixed-template-form button[type='submit']",
  );
  const expectedIncome = requiredElement<HTMLElement>(
    "#expected-fixed-income",
  );
  const expectedExpense = requiredElement<HTMLElement>(
    "#expected-fixed-expense",
  );
  const expectedProfit = requiredElement<HTMLElement>(
    "#expected-fixed-profit",
  );
  const sections: readonly TemplateSection[] = [
    {
      kinds: ["subscription"],
      container: requiredElement<HTMLElement>("#fixed-subscription-section"),
      list: requiredElement<HTMLElement>("#fixed-subscription-list"),
      empty: requiredElement<HTMLElement>("#fixed-subscription-empty"),
    },
    {
      kinds: ["bill"],
      container: requiredElement<HTMLElement>("#fixed-bill-section"),
      list: requiredElement<HTMLElement>("#fixed-bill-list"),
      empty: requiredElement<HTMLElement>("#fixed-bill-empty"),
    },
    {
      kinds: ["fixed-income"],
      container: requiredElement<HTMLElement>("#fixed-income-section"),
      list: requiredElement<HTMLElement>("#fixed-income-list"),
      empty: requiredElement<HTMLElement>("#fixed-income-empty"),
    },
    {
      kinds: ["one-time-expense"],
      container: requiredElement<HTMLElement>(
        "#fixed-one-time-expense-section",
      ),
      list: requiredElement<HTMLElement>("#fixed-one-time-expense-list"),
      empty: requiredElement<HTMLElement>("#fixed-one-time-expense-empty"),
    },
    {
      kinds: ["one-time-income"],
      container: requiredElement<HTMLElement>(
        "#fixed-one-time-income-section",
      ),
      list: requiredElement<HTMLElement>("#fixed-one-time-income-list"),
      empty: requiredElement<HTMLElement>("#fixed-one-time-income-empty"),
    },
  ];
  const groupEmpty = {
    expense: requiredElement<HTMLElement>("#fixed-expenses-empty"),
    income: requiredElement<HTMLElement>("#fixed-incomes-empty"),
  };

  for (const category of transactionCategories.expense) {
    const option = document.createElement("option");
    option.value = category.id;
    option.textContent = category.label;
    categoryInput.append(option);
  }

  let templates: FixedEntryTemplate[] = [];
  let available = true;
  let editingId: string | null = null;
  const listeners = new Set<() => void>();

  function setStorageError(error: unknown, blockStorage: boolean): void {
    if (error instanceof FixedTemplateStorageError) {
      storageError.textContent = error.message;
    } else if (error instanceof DOMException) {
      storageError.textContent =
        "O navegador não permitiu acessar os modelos fixos salvos. Confira as permissões de armazenamento.";
    } else {
      throw error;
    }

    storageError.hidden = false;
    if (blockStorage) {
      available = false;
      addButton.disabled = true;
      for (const emptyState of Object.values(groupEmpty)) {
        emptyState.hidden = true;
      }
      for (const section of sections) {
        section.container.hidden = true;
        section.list.hidden = true;
        section.empty.hidden = true;
      }
    }
  }

  function clearStorageError(): void {
    available = true;
    storageError.hidden = true;
    storageError.textContent = "";
    addButton.disabled = false;
  }

  function setFormError(message: string): void {
    formError.textContent = message;
    formError.hidden = false;
  }

  function clearFormError(): void {
    formError.textContent = "";
    formError.hidden = true;
  }

  function updateConditionalFields(): void {
    const kind = kindInput.value as TemplateKind;
    const direction = directionForKind(kind);
    const hasSchedule =
      kind === "subscription" ||
      kind === "bill" ||
      kind === "fixed-income";
    const hasCycleDay = kind === "subscription" || kind === "fixed-income";
    const isCustom = hasSchedule && frequencyInput.value === "custom";
    const isBill = kind === "bill";
    const isOneTime =
      kind === "one-time-expense" || kind === "one-time-income";
    const isFixedIncome = kind === "fixed-income";

    categoryField.hidden = direction === "income";
    categoryInput.disabled = direction === "income";
    categoryInput.required = direction === "expense";
    frequencyField.hidden = !hasSchedule;
    frequencyInput.disabled = !hasSchedule;
    cycleField.hidden = !hasCycleDay;
    cycleDayInput.disabled = !hasCycleDay;
    cycleDayInput.required = hasCycleDay;
    intervalField.hidden = !isCustom;
    intervalInput.disabled = !isCustom;
    intervalInput.required = isCustom;
    unitField.hidden = !isCustom;
    unitInput.disabled = !isCustom;
    expiresField.hidden = !isBill;
    expiresOnInput.disabled = !isBill;
    expiresOnInput.required = isBill;
    dueField.hidden = !isOneTime;
    dueOnInput.disabled = !isOneTime;
    dueOnInput.required = isOneTime;
    autoField.hidden = !isFixedIncome;
    autoGenerateInput.disabled = !isFixedIncome;

    if (kind === "subscription") {
      formNote.textContent =
        "A assinatura será adicionada automaticamente como paga na data de cada ciclo.";
    } else if (kind === "bill") {
      formNote.textContent =
        "A conta não será lançada sozinha. Escolha-a em Transações quando quiser registrar o pagamento.";
    } else if (kind === "fixed-income") {
      formNote.textContent = autoGenerateInput.checked
        ? "Os ganhos serão adicionados automaticamente como recebidos em cada ciclo."
        : "Com a opção desmarcada, escolha o ganho em Transações para adicioná-lo como pendente.";
    } else if (kind === "one-time-expense") {
      formNote.textContent =
        "Este pagamento poderá ser lançado uma única vez em Transações e ficará pendente.";
    } else {
      formNote.textContent =
        "Este recebimento poderá ser lançado uma única vez em Transações e ficará pendente.";
    }
  }

  function renderTemplate(template: FixedEntryTemplate): HTMLElement {
    const card = document.createElement("article");
    card.className = `fixed-template-card ${template.kind} ${template.direction}`;

    const details = document.createElement("div");
    details.className = "fixed-template-copy";
    const title = document.createElement("h3");
    title.textContent = template.name;
    const subtitle = document.createElement("p");
    subtitle.className = `fixed-template-type ${template.direction}`;
    subtitle.textContent =
      template.kind === "bill" && !template.expiresOn
        ? `${kindLabel(template)} · edite para informar a validade`
        : kindLabel(template);
    details.append(title, subtitle);

    const amount = document.createElement("strong");
    amount.className = "fixed-template-amount";
    amount.textContent = formatMoney(template.amountCents);

    const actions = document.createElement("div");
    actions.className = "fixed-template-actions";
    const editButton = makeButton(
      "Editar",
      "entry-action",
      `Editar ${template.name}`,
    );
    editButton.addEventListener("click", () => openForm(template));
    const removeButton = makeButton(
      "Remover",
      "entry-action remove-action",
      `Remover ${template.name}`,
    );
    removeButton.addEventListener("click", () => {
      if (!window.confirm(`Remover “${template.name}” dos compromissos fixos?`)) {
        return;
      }
      commit(
        templates.filter((current) => current.id !== template.id),
        "Compromisso removido. Lançamentos já registrados foram mantidos.",
      );
    });
    actions.append(editButton, removeButton);
    card.append(details, amount, actions);
    return card;
  }

  function renderTemplates(): void {
    if (!available) {
      return;
    }

    for (const section of sections) {
      const sectionTemplates = templates
        .filter((template) => section.kinds.includes(template.kind))
        .sort((first, second) =>
          first.name.localeCompare(second.name, "pt-BR"),
        );
      section.list.replaceChildren(
        ...sectionTemplates.map((template) => renderTemplate(template)),
      );
      section.container.hidden = sectionTemplates.length === 0;
      section.list.hidden = false;
      section.empty.hidden = true;
    }
    groupEmpty.expense.hidden = templates.some(
      (template) => template.direction === "expense",
    );
    groupEmpty.income.hidden = templates.some(
      (template) => template.direction === "income",
    );

    let incomeCents = 0;
    let expenseCents = 0;
    const today = localToday();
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
        incomeCents += monthlyAmount;
      } else {
        expenseCents += monthlyAmount;
      }
    }
    expectedIncome.textContent = formatMoney(moneyFromCents(incomeCents));
    expectedExpense.textContent = formatMoney(moneyFromCents(expenseCents));
    expectedProfit.textContent = formatMoney(
      moneyFromCents(incomeCents - expenseCents),
    );
    expectedProfit.classList.toggle("negative", incomeCents < expenseCents);
  }

  function refreshTemplates(): void {
    try {
      templates = loadFixedTemplates(storage);
      clearStorageError();
      renderTemplates();
      for (const listener of listeners) {
        listener();
      }
    } catch (error) {
      setStorageError(error, true);
    }
  }

  function commit(
    nextTemplates: FixedEntryTemplate[],
    successMessage: string,
  ): boolean {
    try {
      saveFixedTemplates(nextTemplates, storage);
    } catch (error) {
      setStorageError(error, error instanceof DOMException);
      return false;
    }

    templates = nextTemplates;
    clearStorageError();
    feedback.textContent = successMessage;
    feedback.hidden = false;
    renderTemplates();
    for (const listener of listeners) {
      listener();
    }
    notifyFinancialDataChanged();
    return true;
  }

  function openForm(template?: FixedEntryTemplate): void {
    if (!available) {
      return;
    }

    form.reset();
    clearFormError();
    editingId = template?.id ?? null;
    kindInput.value = template?.kind ?? "subscription";
    kindInput.disabled = Boolean(template);
    frequencyInput.value = "monthly";
    cycleDayInput.value = "1";
    intervalInput.value = "2";
    unitInput.value = "months";
    autoGenerateInput.checked = true;
    nameInput.value = template?.name ?? "";
    amountInput.value = template
      ? `${Math.floor(template.amountCents / 100)},${String(template.amountCents % 100).padStart(2, "0")}`
      : "";
    categoryInput.value = template?.categoryId ?? categoryInput.options[0]?.value ?? "";
    expiresOnInput.value =
      template?.kind === "bill" ? template.expiresOn ?? "" : "";
    dueOnInput.value =
      template?.kind === "one-time-expense" ||
      template?.kind === "one-time-income"
        ? template.dueOn
        : "";

    if (template && isRecurringTemplate(template)) {
      frequencyInput.value =
        template.schedule.frequency === "custom"
          ? "custom"
          : template.schedule.frequency;
      if (template.schedule.frequency === "custom") {
        intervalInput.value = String(template.schedule.interval);
        unitInput.value = template.schedule.unit;
      }
    }
    if (
      template?.kind === "subscription" ||
      template?.kind === "fixed-income"
    ) {
      cycleDayInput.value = String(template.cycleDay);
    }
    if (template?.kind === "fixed-income") {
      autoGenerateInput.checked = template.autoGenerate;
    }

    dialogTitle.textContent = template
      ? "Editar compromisso fixo"
      : "Cadastrar compromisso";
    submitButton.textContent = template
      ? "Salvar alterações"
      : "Salvar compromisso";
    updateConditionalFields();
    dialog.showModal();
    nameInput.focus();
  }

  function readSchedule(): RecurrenceSchedule | null {
    const frequency = frequencyInput.value;
    if (frequency === "custom") {
      const interval = Number(intervalInput.value);
      if (
        !Number.isInteger(interval) ||
        interval < 1 ||
        interval > 365 ||
        (unitInput.value !== "days" &&
          unitInput.value !== "weeks" &&
          unitInput.value !== "months")
      ) {
        setFormError("Informe um intervalo válido entre 1 e 365.");
        return null;
      }
      return {
        frequency: "custom",
        interval,
        unit: unitInput.value,
      };
    }
    if (
      frequency === "daily" ||
      frequency === "weekly" ||
      frequency === "monthly" ||
      frequency === "semiannual" ||
      frequency === "annual"
    ) {
      return { frequency };
    }
    setFormError("Selecione uma frequência válida.");
    return null;
  }

  function readTemplate(): FixedEntryTemplate | null {
    const name = nameInput.value.trim();
    const amountCents = parseBrlMoney(amountInput.value);
    const kind = kindInput.value as TemplateKind;
    const direction = directionForKind(kind);
    const categoryId =
      direction === "income" ? "other-income" : categoryInput.value;
    const createdOn =
      templates.find((template) => template.id === editingId)?.createdOn ??
      localToday();

    if (!name) {
      setFormError("Dê um nome a este compromisso.");
      return null;
    }
    if (amountCents === null || amountCents <= 0) {
      setFormError("Informe um valor maior que zero, por exemplo 850,00.");
      return null;
    }
    if (
      direction === "expense" &&
      !transactionCategories.expense.some(
        (category) => category.id === categoryId,
      )
    ) {
      setFormError("Selecione uma categoria válida.");
      return null;
    }

    const base = {
      id: editingId ?? crypto.randomUUID(),
      name,
      amountCents,
      categoryId,
      createdOn,
    };

    if (kind === "one-time-expense" || kind === "one-time-income") {
      if (!isLocalDate(dueOnInput.value)) {
        setFormError("Informe uma data de vencimento ou recebimento válida.");
        return null;
      }
      return kind === "one-time-expense"
        ? {
            ...base,
            kind,
            direction: "expense",
            dueOn: dueOnInput.value,
          }
        : {
            ...base,
            kind,
            direction: "income",
            dueOn: dueOnInput.value,
          };
    }

    const schedule = readSchedule();
    if (!schedule) {
      return null;
    }
    if (kind === "bill") {
      if (!isLocalDate(expiresOnInput.value)) {
        setFormError("Informe a data de validade da conta.");
        return null;
      }
      return {
        ...base,
        kind,
        direction: "expense",
        schedule,
        expiresOn: expiresOnInput.value,
      };
    }

    const cycleDay = Number(cycleDayInput.value);
    if (!Number.isInteger(cycleDay) || cycleDay < 1 || cycleDay > 31) {
      setFormError("O dia do ciclo deve estar entre 1 e 31.");
      return null;
    }
    if (kind === "subscription") {
      return {
        ...base,
        kind,
        direction: "expense",
        schedule,
        cycleDay,
      };
    }
    return {
      ...base,
      kind,
      direction: "income",
      schedule,
      cycleDay,
      autoGenerate: autoGenerateInput.checked,
    };
  }

  try {
    templates = loadFixedTemplates(storage);
  } catch (error) {
    setStorageError(error, true);
  }

  addButton.addEventListener("click", () => openForm());
  for (const button of closeButtons) {
    button.addEventListener("click", () => {
      kindInput.disabled = false;
      dialog.close();
    });
  }
  kindInput.addEventListener("change", updateConditionalFields);
  frequencyInput.addEventListener("change", updateConditionalFields);
  autoGenerateInput.addEventListener("change", updateConditionalFields);
  form.addEventListener("input", clearFormError);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    clearFormError();
    const template = readTemplate();
    if (!template) {
      return;
    }

    const nextTemplates = editingId
      ? templates.map((current) =>
          current.id === editingId ? template : current,
        )
      : [...templates, template];
    if (
      commit(
        nextTemplates,
        editingId
          ? "Compromisso atualizado."
          : "Compromisso cadastrado.",
      )
    ) {
      kindInput.disabled = false;
      dialog.close();
    }
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) {
      kindInput.disabled = false;
      dialog.close();
    }
  });
  dialog.addEventListener("close", () => {
    kindInput.disabled = false;
  });

  renderTemplates();
  updateConditionalFields();
  window.addEventListener(financialDataChangedEvent, refreshTemplates);

  return {
    getTemplates: (direction) =>
      templates.filter((template) => template.direction === direction),
    isAvailable: () => available,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
