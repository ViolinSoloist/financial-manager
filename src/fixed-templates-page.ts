import { categoryName, transactionCategories } from "./domain/categories";
import { formatDueCountdown } from "./domain/dates";
import {
  monthlyEquivalentCents,
  recurrenceLabel,
  resolveTemplateCycle,
} from "./domain/fixed-template-schedule";
import {
  financialDataChangedEvent,
  notifyFinancialDataChanged,
} from "./financial-data-events";
import { formatMoney, moneyFromCents, parseBrlMoney } from "./domain/money";
import type {
  FinancialEntry,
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
import {
  loadTransactionState,
  saveTransactions,
  TransactionStorageError,
} from "./storage/transaction-repository";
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

function createChevronRightSvg(): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M9 18l6-6-6-6");
  svg.append(path);
  return svg;
}

function createCheckSvg(): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M5 12.5l4.2 4.2L19 7");
  svg.append(path);
  return svg;
}

function setupStickyColumns(
  first: HTMLElement,
  second: HTMLElement,
): () => void {
  const scrollContainer =
    first.closest<HTMLElement>(".scroll-content") ??
    document.querySelector<HTMLElement>(".scroll-content");
  const edgeGap = 20;

  function update(): void {
    const viewportHeight = scrollContainer?.clientHeight || window.innerHeight;
    const firstHeight = first.offsetHeight;
    const secondHeight = second.offsetHeight;

    if (firstHeight === 0 || secondHeight === 0 || viewportHeight === 0) {
      first.classList.remove("is-sticky-column");
      second.classList.remove("is-sticky-column");
      first.style.removeProperty("--sticky-column-top");
      second.style.removeProperty("--sticky-column-top");
      return;
    }

    const tolerance = 2;
    let shorter: HTMLElement | null = null;
    let taller: HTMLElement | null = null;

    if (firstHeight < secondHeight - tolerance) {
      shorter = first;
      taller = second;
    } else if (secondHeight < firstHeight - tolerance) {
      shorter = second;
      taller = first;
    }

    if (!shorter || !taller) {
      first.classList.remove("is-sticky-column");
      second.classList.remove("is-sticky-column");
      first.style.removeProperty("--sticky-column-top");
      second.style.removeProperty("--sticky-column-top");
      return;
    }

    taller.classList.remove("is-sticky-column");
    taller.style.removeProperty("--sticky-column-top");

    const shorterHeight = shorter.offsetHeight;
    const topOffset =
      shorterHeight + edgeGap * 2 <= viewportHeight
        ? edgeGap
        : viewportHeight - shorterHeight - edgeGap;

    shorter.style.setProperty(
      "--sticky-column-top",
      `${Math.round(topOffset)}px`,
    );
    shorter.classList.add("is-sticky-column");
  }

  if (typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver(update);
    observer.observe(first);
    observer.observe(second);
    if (scrollContainer) {
      observer.observe(scrollContainer);
    }
  }
  window.addEventListener("resize", update);
  update();
  return update;
}

function localToday(): LocalDate {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function localNowTime(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

function isLocalTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function formatDateAndTime(date: LocalDate, time?: string): string {
  return time ? `${formatDate(date)} às ${time}` : formatDate(date);
}

function isLocalDate(value: string): value is LocalDate {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

function directionForKind(kind: TemplateKind): TransactionDirection {
  return kind === "fixed-income" || kind === "one-time-income"
    ? "income"
    : "expense";
}

function isOneTimeTemplate(template: FixedEntryTemplate): boolean {
  return (
    template.kind === "one-time-expense" || template.kind === "one-time-income"
  );
}

function isAutoGeneratedTemplate(template: FixedEntryTemplate): boolean {
  return (
    template.kind === "subscription" ||
    (template.kind === "fixed-income" && template.autoGenerate)
  );
}

function occurrenceIdFor(templateId: string, occurrenceDate: LocalDate): string {
  return `fixed:${templateId}:${occurrenceDate}`;
}

function formatDate(date: LocalDate): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short" }).format(
    new Date(year, month - 1, day),
  );
}

function formatIncomeCountdown(dueOn: LocalDate, today: LocalDate): string {
  return formatDueCountdown(dueOn, today)
    .replace("Vence hoje", "Previsto para hoje")
    .replace("Vence em ", "Previsto em ")
    .replace("Atrasada há ", "Atrasado há ");
}

function formatNextCycleLabel(
  nextOn: LocalDate,
  direction: TransactionDirection,
  today: LocalDate,
): string {
  const countdown = formatDueCountdown(nextOn, today);
  if (direction === "income") {
    return countdown
      .replace("Vence hoje", "Próximo hoje")
      .replace("Vence em ", "Próximo em ");
  }
  return countdown
    .replace("Vence hoje", "Próxima hoje")
    .replace("Vence em ", "Próxima em ");
}

function kindLabel(template: FixedEntryTemplate): string {
  switch (template.kind) {
    case "subscription":
      return `Assinatura · ${recurrenceLabel(template.schedule)} · dia ${template.cycleDay}`;
    case "bill": {
      const anchorDay = Number(template.createdOn.slice(8, 10));
      const usesMonthDay =
        template.schedule.frequency === "monthly" ||
        template.schedule.frequency === "semiannual" ||
        template.schedule.frequency === "annual" ||
        (template.schedule.frequency === "custom" &&
          template.schedule.unit === "months");
      const dayPart = usesMonthDay ? ` · dia ${anchorDay}` : "";
      return template.expiresOn
        ? `Conta · ${recurrenceLabel(template.schedule)}${dayPart} · válida até ${formatDate(template.expiresOn)}`
        : `Conta · ${recurrenceLabel(template.schedule)}${dayPart} · validade não informada · edite para informar`;
    }
    case "fixed-income":
      return `Ganho fixo · ${recurrenceLabel(template.schedule)} · dia ${template.cycleDay} · ${
        template.autoGenerate ? "automático" : "manual"
      }`;
    case "one-time-expense":
      return `Pagamento único · ${formatDate(template.dueOn)}`;
    case "one-time-income":
      return `Recebimento único · ${formatDate(template.dueOn)}`;
  }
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

function findMatchingEntries(
  entries: readonly FinancialEntry[],
  template: FixedEntryTemplate,
  occurrenceDate: LocalDate,
): FinancialEntry[] {
  const occurrenceId = occurrenceIdFor(template.id, occurrenceDate);
  if (isOneTimeTemplate(template)) {
    return entries.filter(
      (entry) =>
        entry.id === occurrenceId || entry.fixedTemplateId === template.id,
    );
  }
  return entries.filter(
    (entry) =>
      entry.id === occurrenceId ||
      (entry.fixedTemplateId === template.id && entry.date === occurrenceDate),
  );
}

export function initializeFixedTemplatesPage(
  storage: KeyValueStorage = window.localStorage,
): FixedTemplateCatalog {
  const dialog = requiredElement<HTMLDialogElement>("#fixed-template-dialog");
  const form = requiredElement<HTMLFormElement>("#fixed-template-form");
  const dialogEyebrow = requiredElement<HTMLElement>(
    "#fixed-template-dialog-eyebrow",
  );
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
  const deleteConfirm = requiredElement<HTMLElement>(
    "#fixed-template-delete-confirm",
  );
  const deleteConfirmText = requiredElement<HTMLElement>(
    "#fixed-template-delete-confirm-text",
  );
  const deleteCancelButton = requiredElement<HTMLButtonElement>(
    "#fixed-template-delete-cancel",
  );
  const deleteConfirmButton = requiredElement<HTMLButtonElement>(
    "#fixed-template-delete-confirm-btn",
  );
  const deleteTriggerButton = requiredElement<HTMLButtonElement>(
    "#fixed-template-delete-trigger",
  );
  const submitButton = requiredElement<HTMLButtonElement>(
    "#fixed-template-submit",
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
  const expectedIncome = requiredElement<HTMLElement>(
    "#expected-fixed-income",
  );
  const expectedExpense = requiredElement<HTMLElement>(
    "#expected-fixed-expense",
  );
  const expectedProfit = requiredElement<HTMLElement>(
    "#expected-fixed-profit",
  );
  const expenseGroup = requiredElement<HTMLElement>(
    "#bills .fixed-template-group.expense-group",
  );
  const incomeGroup = requiredElement<HTMLElement>(
    "#bills .fixed-template-group.income-group",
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

  function syncCategoryOptions(selectedId = categoryInput.value): void {
    const options = transactionCategories.expense.map((category) => {
      const option = document.createElement("option");
      option.value = category.id;
      option.textContent = category.label;
      return option;
    });
    if (
      selectedId &&
      !transactionCategories.expense.some(
        (category) => category.id === selectedId,
      )
    ) {
      const unavailable = document.createElement("option");
      unavailable.value = selectedId;
      unavailable.textContent =
        categoryName(selectedId) ?? "Categoria indisponível";
      options.push(unavailable);
    }
    categoryInput.replaceChildren(...options);
    categoryInput.value = selectedId;
  }
  syncCategoryOptions();

  let templates: FixedEntryTemplate[] = [];
  let transactionEntries: FinancialEntry[] = [];
  let available = true;
  let transactionsAvailable = true;
  let fixedStorageMessage: string | null = null;
  let transactionStorageMessage: string | null = null;
  let editingId: string | null = null;

  interface ActiveSettleContext {
    readonly template: FixedEntryTemplate;
    readonly occurrenceDate: LocalDate;
    readonly trigger: HTMLButtonElement;
  }

  let activeSettle: ActiveSettleContext | null = null;
  let settlePositionFrame: number | null = null;

  const settleBackdrop = document.createElement("div");
  settleBackdrop.className = "fixed-settle-backdrop";
  settleBackdrop.hidden = true;

  const settlePopover = document.createElement("div");
  settlePopover.className = "fixed-settle-popover";
  settlePopover.setAttribute("role", "dialog");
  settlePopover.setAttribute("aria-modal", "false");
  settlePopover.setAttribute("aria-labelledby", "fixed-settle-title");
  settlePopover.hidden = true;

  const settleHeader = document.createElement("div");
  settleHeader.className = "fixed-settle-header";
  const settleTitle = document.createElement("h3");
  settleTitle.id = "fixed-settle-title";
  settleTitle.className = "fixed-settle-title";
  const settleSubtitle = document.createElement("p");
  settleSubtitle.className = "fixed-settle-subtitle";
  settleHeader.append(settleTitle, settleSubtitle);

  const settleNowButton = document.createElement("button");
  settleNowButton.type = "button";
  settleNowButton.className = "fixed-settle-now";
  const settleNowLabel = document.createElement("strong");
  const settleNowMeta = document.createElement("span");
  settleNowButton.append(settleNowLabel, settleNowMeta);

  const settleDivider = document.createElement("div");
  settleDivider.className = "fixed-settle-divider";
  settleDivider.textContent = "ou escolha data e/ou horário";

  const settleForm = document.createElement("form");
  settleForm.className = "fixed-settle-form";
  settleForm.noValidate = true;

  const settleFields = document.createElement("div");
  settleFields.className = "fixed-settle-fields";

  const settleDateField = document.createElement("label");
  settleDateField.className = "fixed-settle-field";
  const settleDateLabel = document.createElement("span");
  settleDateLabel.textContent = "Data";
  const settleDateInput = document.createElement("input");
  settleDateInput.type = "date";
  settleDateInput.required = true;
  settleDateField.append(settleDateLabel, settleDateInput);

  const settleTimeField = document.createElement("label");
  settleTimeField.className = "fixed-settle-field";
  const settleTimeLabel = document.createElement("span");
  settleTimeLabel.textContent = "Horário (opcional)";
  const settleTimeInput = document.createElement("input");
  settleTimeInput.type = "time";
  settleTimeField.append(settleTimeLabel, settleTimeInput);

  settleFields.append(settleDateField, settleTimeField);

  const settleError = document.createElement("p");
  settleError.className = "fixed-settle-error";
  settleError.setAttribute("role", "alert");
  settleError.hidden = true;

  const settleActions = document.createElement("div");
  settleActions.className = "fixed-settle-actions";
  const settleCancelButton = document.createElement("button");
  settleCancelButton.type = "button";
  settleCancelButton.className = "fixed-settle-cancel";
  settleCancelButton.textContent = "Cancelar";
  const settleConfirmButton = document.createElement("button");
  settleConfirmButton.type = "submit";
  settleConfirmButton.className = "fixed-settle-confirm";
  settleConfirmButton.textContent = "Confirmar";
  settleActions.append(settleCancelButton, settleConfirmButton);

  settleForm.append(settleFields, settleError, settleActions);
  settlePopover.append(settleHeader, settleNowButton, settleDivider, settleForm);
  document.body.append(settleBackdrop, settlePopover);

  function syncSettleTimeLimit(): void {
    const today = localToday();
    settleDateInput.max = today;
    if (settleDateInput.value === today) {
      settleTimeInput.max = localNowTime();
    } else {
      settleTimeInput.removeAttribute("max");
    }
  }

  function clearSettleError(): void {
    settleError.textContent = "";
    settleError.hidden = true;
  }

  function setSettleError(message: string): void {
    settleError.textContent = message;
    settleError.hidden = false;
  }

  function positionSettlePopover(): void {
    if (!activeSettle || settlePopover.hidden) {
      return;
    }

    if (window.innerWidth <= 639) {
      settlePopover.style.removeProperty("top");
      settlePopover.style.removeProperty("left");
      return;
    }

    const triggerRect = activeSettle.trigger.getBoundingClientRect();
    const scrollContainer =
      activeSettle.trigger.closest<HTMLElement>(".scroll-content");
    if (scrollContainer) {
      const containerRect = scrollContainer.getBoundingClientRect();
      if (
        triggerRect.bottom < containerRect.top ||
        triggerRect.top > containerRect.bottom
      ) {
        closeSettlePopover(false);
        return;
      }
    }

    const margin = 12;
    const gap = 8;
    const popoverRect = settlePopover.getBoundingClientRect();
    const popoverWidth = popoverRect.width || 310;
    const popoverHeight = popoverRect.height || 270;

    let left = triggerRect.left + triggerRect.width / 2 - popoverWidth / 2;
    left = Math.max(
      margin,
      Math.min(left, window.innerWidth - popoverWidth - margin),
    );

    const spaceBelow = window.innerHeight - triggerRect.bottom - gap - margin;
    const spaceAbove = triggerRect.top - gap - margin;
    let top: number;
    if (spaceBelow >= popoverHeight || spaceBelow >= spaceAbove) {
      top = Math.min(
        triggerRect.bottom + gap,
        Math.max(margin, window.innerHeight - popoverHeight - margin),
      );
    } else {
      top = Math.max(margin, triggerRect.top - gap - popoverHeight);
    }

    settlePopover.style.top = `${Math.round(top)}px`;
    settlePopover.style.left = `${Math.round(left)}px`;
  }

  function scheduleSettlePosition(): void {
    if (settlePositionFrame !== null) {
      return;
    }
    settlePositionFrame = window.requestAnimationFrame(() => {
      settlePositionFrame = null;
      positionSettlePopover();
    });
  }

  function closeSettlePopover(restoreFocus: boolean): void {
    if (!activeSettle) {
      return;
    }
    const previousTrigger = activeSettle.trigger;
    activeSettle = null;
    previousTrigger.setAttribute("aria-expanded", "false");
    previousTrigger.closest(".fixed-template-card")?.classList.remove("is-popover-open");
    settlePopover.hidden = true;
    settleBackdrop.hidden = true;
    clearSettleError();
    if (restoreFocus && previousTrigger.isConnected) {
      previousTrigger.focus({ preventScroll: true });
    }
  }

  function openSettlePopover(
    template: FixedEntryTemplate,
    occurrenceDate: LocalDate,
    trigger: HTMLButtonElement,
  ): void {
    if (
      activeSettle &&
      activeSettle.template.id === template.id &&
      activeSettle.occurrenceDate === occurrenceDate
    ) {
      closeSettlePopover(true);
      return;
    }

    closeSettlePopover(false);
    const today = localToday();
    const nowTime = localNowTime();
    const isIncome = template.direction === "income";

    activeSettle = { template, occurrenceDate, trigger };
    trigger.setAttribute("aria-expanded", "true");
    trigger.closest(".fixed-template-card")?.classList.add("is-popover-open");

    settleTitle.textContent = isIncome
      ? "Confirmar recebimento"
      : "Confirmar pagamento";
    settleSubtitle.textContent = `${template.name} · ${formatMoney(template.amountCents)}`;
    settleNowLabel.textContent = isIncome
      ? "Recebi agora"
      : "Paguei agora";
    settleNowMeta.textContent = `Hoje (${formatDate(today)}) às ${nowTime}`;
    settleConfirmButton.textContent = isIncome
      ? "Marcar recebido"
      : "Marcar pago";

    settleDateInput.value = today;
    settleTimeInput.value = "";
    syncSettleTimeLimit();
    clearSettleError();

    settleBackdrop.hidden = false;
    settlePopover.hidden = false;
    positionSettlePopover();
    settleNowButton.focus({ preventScroll: true });
  }

  const listeners = new Set<() => void>();

  const updateStickyColumns = setupStickyColumns(expenseGroup, incomeGroup);

  let closeTimer: number | null = null;
  let onCloseAnimationEnd: ((event: AnimationEvent) => void) | null = null;
  let heightAnimation: Animation | null = null;

  function cancelPendingClose(): void {
    if (closeTimer !== null) {
      window.clearTimeout(closeTimer);
      closeTimer = null;
    }
    if (onCloseAnimationEnd) {
      dialog.removeEventListener("animationend", onCloseAnimationEnd);
      onCloseAnimationEnd = null;
    }
    dialog.classList.remove("is-closing");
  }

  function cancelHeightAnimation(): void {
    if (heightAnimation) {
      const active = heightAnimation;
      heightAnimation = null;
      active.cancel();
    }
    dialog.classList.remove("is-resizing");
  }

  function animateDialogResize<T>(applyChanges: () => T): T {
    if (
      !dialog.open ||
      dialog.classList.contains("is-closing") ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      cancelHeightAnimation();
      return applyChanges();
    }

    const startHeight = dialog.offsetHeight;
    cancelHeightAnimation();
    const result = applyChanges();
    const endHeight = dialog.offsetHeight;

    if (Math.abs(startHeight - endHeight) >= 1) {
      dialog.classList.add("is-resizing");
      const animation = dialog.animate(
        [{ height: `${startHeight}px` }, { height: `${endHeight}px` }],
        {
          duration: 280,
          easing: "cubic-bezier(0.2, 0.75, 0.25, 1)",
        },
      );
      heightAnimation = animation;

      const cleanup = (): void => {
        if (heightAnimation === animation) {
          heightAnimation = null;
          dialog.classList.remove("is-resizing");
        }
      };
      animation.addEventListener("finish", cleanup);
      animation.addEventListener("cancel", cleanup);
    }

    return result;
  }

  function closeDialog(): void {
    if (!dialog.open || dialog.classList.contains("is-closing")) {
      return;
    }
    cancelHeightAnimation();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      dialog.close();
      return;
    }
    dialog.classList.add("is-closing");

    const finish = (): void => {
      if (dialog.open) {
        dialog.close();
      }
      cancelPendingClose();
    };

    onCloseAnimationEnd = (event: AnimationEvent) => {
      if (
        event.target === dialog &&
        event.animationName === "budget-dialog-close"
      ) {
        finish();
      }
    };
    dialog.addEventListener("animationend", onCloseAnimationEnd);
    closeTimer = window.setTimeout(finish, 260);
  }

  function syncStorageErrorBanner(): void {
    const message = fixedStorageMessage ?? transactionStorageMessage;
    if (message) {
      storageError.textContent = message;
      storageError.hidden = false;
    } else {
      storageError.textContent = "";
      storageError.hidden = true;
    }
  }

  function setStorageError(error: unknown, blockStorage: boolean): void {
    if (error instanceof FixedTemplateStorageError) {
      fixedStorageMessage = error.message;
    } else if (error instanceof DOMException) {
      fixedStorageMessage =
        "O navegador não permitiu acessar os modelos fixos salvos. Confira as permissões de armazenamento.";
    } else {
      throw error;
    }

    syncStorageErrorBanner();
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

  function setTransactionStorageError(error: unknown): void {
    transactionsAvailable = false;
    if (error instanceof TransactionStorageError) {
      transactionStorageMessage = error.message;
    } else if (error instanceof DOMException) {
      transactionStorageMessage =
        "O navegador não permitiu atualizar os lançamentos de Transações.";
    } else {
      throw error;
    }
    syncStorageErrorBanner();
  }

  function clearStorageError(): void {
    available = true;
    fixedStorageMessage = null;
    addButton.disabled = false;
    syncStorageErrorBanner();
  }

  function loadTransactionSnapshot(): void {
    try {
      const state = loadTransactionState(storage);
      transactionEntries = state.entries;
      transactionsAvailable = true;
      transactionStorageMessage = null;
      syncStorageErrorBanner();
    } catch (error) {
      setTransactionStorageError(error);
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

  function resetDeleteConfirmation(): void {
    deleteConfirm.hidden = true;
    deleteTriggerButton.disabled = false;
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
        "A assinatura é lançada automaticamente como paga na data do ciclo e pode ser desmarcada aqui em Mensalidades.";
    } else if (kind === "bill") {
      formNote.textContent =
        "A conta não é lançada sozinha. Marque-a como paga aqui em Mensalidades quando pagar.";
    } else if (kind === "fixed-income") {
      formNote.textContent = autoGenerateInput.checked
        ? "Os ganhos são lançados automaticamente como recebidos em cada ciclo e podem ser desmarcados aqui em Mensalidades."
        : "Com a opção desmarcada, marque o ganho como recebido aqui em Mensalidades quando entrar.";
    } else if (kind === "one-time-expense") {
      formNote.textContent =
        "Este pagamento fica pendente em Mensalidades até você marcá-lo como pago.";
    } else {
      formNote.textContent =
        "Este recebimento fica pendente em Mensalidades até você marcá-lo como recebido.";
    }
  }

  function unsettleTemplateOccurrence(
    template: FixedEntryTemplate,
    occurrenceDate: LocalDate,
  ): void {
    if (!transactionsAvailable) {
      return;
    }

    let freshEntries: FinancialEntry[];
    let freshSuppressions: string[];
    try {
      const state = loadTransactionState(storage);
      freshEntries = state.entries;
      freshSuppressions = state.suppressedAutomaticOccurrenceIds;
      transactionsAvailable = true;
      transactionStorageMessage = null;
      syncStorageErrorBanner();
    } catch (error) {
      setTransactionStorageError(error);
      renderTemplates();
      return;
    }

    const today = localToday();
    const occurrenceId = occurrenceIdFor(template.id, occurrenceDate);
    const matched = findMatchingEntries(freshEntries, template, occurrenceDate);
    const matchedIds = new Set(matched.map((entry) => entry.id));
    const remainingEntries = freshEntries.filter(
      (entry) => !matchedIds.has(entry.id),
    );
    const autoTemplate = isAutoGeneratedTemplate(template);
    const suppressionSet = new Set(freshSuppressions);
    if (autoTemplate && occurrenceDate <= today) {
      suppressionSet.add(occurrenceId);
      for (const entry of matched) {
        if (entry.autoGenerated) {
          suppressionSet.add(entry.id);
        }
      }
    }
    const nextSuppressions = [...suppressionSet];

    try {
      saveTransactions(remainingEntries, storage, nextSuppressions);
    } catch (error) {
      setTransactionStorageError(error);
      renderTemplates();
      return;
    }

    transactionEntries = remainingEntries;
    feedback.textContent = `“${template.name}” voltou para pendente e foi removido de Transações.`;
    feedback.hidden = false;
    renderTemplates();
    notifyFinancialDataChanged();
  }

  function settleTemplateOccurrence(
    template: FixedEntryTemplate,
    occurrenceDate: LocalDate,
    settledDate: LocalDate,
    settledTime?: string,
  ): boolean {
    if (!transactionsAvailable) {
      return false;
    }

    let freshEntries: FinancialEntry[];
    let freshSuppressions: string[];
    try {
      const state = loadTransactionState(storage);
      freshEntries = state.entries;
      freshSuppressions = state.suppressedAutomaticOccurrenceIds;
      transactionsAvailable = true;
      transactionStorageMessage = null;
      syncStorageErrorBanner();
    } catch (error) {
      setTransactionStorageError(error);
      renderTemplates();
      return false;
    }

    const today = localToday();
    const occurrenceId = occurrenceIdFor(template.id, occurrenceDate);
    const matched = findMatchingEntries(freshEntries, template, occurrenceDate);
    const matchedIds = new Set(matched.map((entry) => entry.id));
    const remainingEntries = freshEntries.filter(
      (entry) => !matchedIds.has(entry.id),
    );
    const autoTemplate = isAutoGeneratedTemplate(template);
    const isIncome = template.direction === "income";

    const createdEntry: FinancialEntry = {
      id: occurrenceId,
      description: template.name,
      amountCents: template.amountCents,
      direction: template.direction,
      classification: "fixed",
      categoryId: template.categoryId,
      date: settledDate,
      ...(settledTime ? { time: settledTime } : {}),
      status: "settled",
      fixedTemplateId: template.id,
      ...(autoTemplate ? { autoGenerated: true } : {}),
    };
    const nextEntries = [...remainingEntries, createdEntry];
    const nextSuppressions = freshSuppressions.filter(
      (id) => id !== occurrenceId,
    );

    try {
      saveTransactions(nextEntries, storage, nextSuppressions);
    } catch (error) {
      setTransactionStorageError(error);
      renderTemplates();
      return false;
    }

    transactionEntries = nextEntries;
    const actionLabel = isIncome ? "recebido" : "pago";
    const whenText = formatDateAndTime(settledDate, settledTime);
    feedback.textContent =
      occurrenceDate > today
        ? `“${template.name}” marcado como ${actionLabel} antecipadamente (${whenText}) e adicionado em Transações.`
        : `“${template.name}” marcado como ${actionLabel} (${whenText}) e adicionado em Transações.`;
    feedback.hidden = false;
    renderTemplates();
    notifyFinancialDataChanged();
    return true;
  }

  function renderTemplate(
    template: FixedEntryTemplate,
    today: LocalDate,
  ): HTMLElement {
    const cycle = resolveTemplateCycle(template, today);
    const activeDate = cycle.activeOccurrenceDate;
    const matchedEntries = activeDate
      ? findMatchingEntries(transactionEntries, template, activeDate)
      : [];
    const settledEntry =
      matchedEntries.find((entry) => entry.status === "settled") ?? null;
    const isSettled = settledEntry !== null;
    const isIncome = template.direction === "income";
    const isOverdue =
      !isSettled && activeDate !== null && activeDate < today;
    const isDueToday =
      !isSettled && activeDate !== null && activeDate === today;

    const card = document.createElement("div");
    card.className = `fixed-template-card ${template.kind} ${template.direction}`;
    card.classList.toggle("is-settled", isSettled);
    card.classList.toggle("is-overdue", isOverdue);
    card.classList.toggle("is-expired", cycle.expired && !isSettled && activeDate === null);

    const editSurface = document.createElement("button");
    editSurface.type = "button";
    editSurface.className = "fixed-template-edit-surface";
    editSurface.setAttribute(
      "aria-label",
      `Editar ${template.name}: ${formatMoney(template.amountCents)}`,
    );
    editSurface.addEventListener("click", () => openForm(template));

    const details = document.createElement("div");
    details.className = "fixed-template-copy";
    const title = document.createElement("span");
    title.className = "fixed-template-title";
    title.textContent = template.name;

    const subtitle = document.createElement("span");
    subtitle.className = `fixed-template-type ${template.direction}`;
    subtitle.textContent = kindLabel(template);

    const meta = document.createElement("div");
    meta.className = "fixed-template-meta";

    const statusBadge = document.createElement("span");
    statusBadge.className = "fixed-template-status";
    if (activeDate === null) {
      statusBadge.classList.add("is-expired");
      statusBadge.textContent = "Encerrada";
    } else if (isSettled) {
      statusBadge.classList.add("is-settled");
      statusBadge.textContent = isIncome ? "Recebido" : "Pago";
    } else {
      statusBadge.classList.add("is-pending");
      if (isOverdue) {
        statusBadge.classList.add("is-overdue");
      }
      statusBadge.textContent = "Pendente";
    }
    meta.append(statusBadge);

    if (activeDate !== null) {
      const countdown = document.createElement("span");
      countdown.className = "fixed-template-countdown";
      
      if (isSettled && settledEntry) {
        const whenText = formatDateAndTime(
          settledEntry.date,
          settledEntry.time,
        );
        if (isOneTimeTemplate(template)) {
          countdown.textContent = `${isIncome ? "Recebido" : "Pago"} em ${whenText}`;
        } else if (activeDate > today) {
          const nextSuffix = cycle.nextOccurrenceDate
            ? ` · ${formatNextCycleLabel(cycle.nextOccurrenceDate, template.direction, today).toLocaleLowerCase("pt-BR")}`
            : "";
          countdown.textContent = `Antecipado em ${whenText}${nextSuffix}`;
        } else if (cycle.nextOccurrenceDate) {
          const nextLabel = formatNextCycleLabel(
            cycle.nextOccurrenceDate,
            template.direction,
            today,
          ).toLocaleLowerCase("pt-BR");
          countdown.textContent = settledEntry.time || settledEntry.date !== activeDate
            ? `${isIncome ? "Recebido" : "Pago"} em ${whenText} · ${nextLabel}`
            : `${formatNextCycleLabel(cycle.nextOccurrenceDate, template.direction, today)} (${formatDate(cycle.nextOccurrenceDate)})`;
        } else {
          countdown.textContent = cycle.expired
            ? `${isIncome ? "Recebido" : "Pago"} em ${whenText} · encerrada`
            : `${isIncome ? "Recebido" : "Pago"} em ${whenText}`;
        }
      } else {
        countdown.classList.toggle("is-overdue", isOverdue);
        countdown.classList.toggle("is-today", isDueToday);
        countdown.textContent = isIncome
          ? formatIncomeCountdown(activeDate, today)
          : formatDueCountdown(activeDate, today);
      }
      meta.append(countdown);
    } else if (cycle.expired) {
      const countdown = document.createElement("span");
      countdown.className = "fixed-template-countdown";
      countdown.textContent = "Validade encerrada";
      meta.append(countdown);
    }

    details.append(title, subtitle, meta);

    const trailing = document.createElement("div");
    trailing.className = "fixed-template-trailing";
    const amount = document.createElement("strong");
    amount.className = "fixed-template-amount";
    amount.textContent = formatMoney(template.amountCents);
    const editHint = document.createElement("span");
    editHint.className = "fixed-template-edit-hint";
    editHint.setAttribute("aria-hidden", "true");
    editHint.textContent = "Editar";
    editHint.append(createChevronRightSvg());
    trailing.append(amount, editHint);

    card.append(editSurface, details);

    if (activeDate !== null) {
      const toggleButton = document.createElement("button");
      toggleButton.type = "button";
      toggleButton.className = `fixed-template-toggle ${template.direction}`;
      toggleButton.classList.toggle("is-settled", isSettled);
      toggleButton.disabled = !transactionsAvailable;
      toggleButton.setAttribute("aria-pressed", String(isSettled));
      if (!isSettled) {
        toggleButton.setAttribute("aria-haspopup", "dialog");
        toggleButton.setAttribute("aria-expanded", "false");
      }
      const stateWord = isIncome ? "recebido" : "pago";
      toggleButton.setAttribute(
        "aria-label",
        isSettled
          ? `Desmarcar ${template.name} como ${stateWord}`
          : `Marcar ${template.name} como ${stateWord}`,
      );
      toggleButton.title = isSettled
        ? `Clique para voltar para pendente e remover de Transações`
        : `Clique para marcar como ${stateWord} agora ou escolher data e horário`;

      const checkBox = document.createElement("span");
      checkBox.className = "fixed-template-toggle-check";
      checkBox.setAttribute("aria-hidden", "true");
      if (isSettled) {
        checkBox.append(createCheckSvg());
      }

      const toggleLabel = document.createElement("span");
      toggleLabel.className = "fixed-template-toggle-label";
      toggleLabel.textContent = isSettled
        ? isIncome
          ? "Recebido"
          : "Pago"
        : isIncome
          ? "Marcar recebido"
          : "Marcar pago";

      toggleButton.append(checkBox, toggleLabel);
      toggleButton.addEventListener("click", (event) => {
        event.stopPropagation();
        if (isSettled) {
          unsettleTemplateOccurrence(template, activeDate);
        } else {
          openSettlePopover(template, activeDate, toggleButton);
        }
      });
      card.append(toggleButton);
    }

    card.append(trailing);
    return card;
  }

  function renderTemplates(): void {
    if (!available) {
      return;
    }

    const today = localToday();
    for (const section of sections) {
      const sectionTemplates = templates
        .filter((template) => section.kinds.includes(template.kind))
        .sort((first, second) =>
          first.name.localeCompare(second.name, "pt-BR"),
        );
      section.list.replaceChildren(
        ...sectionTemplates.map((template) => renderTemplate(template, today)),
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
    updateStickyColumns();
  }

  function refreshTemplates(): void {
    closeSettlePopover(false);
    loadTransactionSnapshot();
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
      if (dialog.open && error instanceof FixedTemplateStorageError) {
        animateDialogResize(() => setFormError(error.message));
      }
      setStorageError(error, error instanceof DOMException);
      return false;
    }

    templates = nextTemplates;
    clearStorageError();
    feedback.textContent = successMessage;
    feedback.hidden = false;
    closeSettlePopover(false);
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

    closeSettlePopover(false);
    form.reset();
    clearFormError();
    resetDeleteConfirmation();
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
    syncCategoryOptions(
      template?.categoryId ?? categoryInput.options[0]?.value ?? "",
    );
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

    dialogEyebrow.textContent = template
      ? "Editar compromisso"
      : "Novo compromisso";
    dialogTitle.textContent = template
      ? "Editar compromisso fixo"
      : "Cadastrar compromisso";
    submitButton.textContent = template
      ? "Salvar alterações"
      : "Salvar compromisso";
    deleteTriggerButton.hidden = editingId === null;

    cancelPendingClose();
    cancelHeightAnimation();
    updateConditionalFields();

    if (!dialog.open) {
      dialog.showModal();
    }
    nameInput.focus({ preventScroll: true });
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
      ) &&
      !templates.some(
        (template) =>
          template.id === editingId && template.categoryId === categoryId,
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

  loadTransactionSnapshot();
  try {
    templates = loadFixedTemplates(storage);
  } catch (error) {
    setStorageError(error, true);
  }

  addButton.addEventListener("click", () => openForm());
  for (const button of closeButtons) {
    button.addEventListener("click", () => closeDialog());
  }
  kindInput.addEventListener("change", () => {
    animateDialogResize(() => {
      clearFormError();
      updateConditionalFields();
    });
  });
  frequencyInput.addEventListener("change", () => {
    animateDialogResize(() => {
      clearFormError();
      updateConditionalFields();
    });
  });
  autoGenerateInput.addEventListener("change", () => {
    animateDialogResize(() => {
      clearFormError();
      updateConditionalFields();
    });
  });
  form.addEventListener("input", () => {
    if (!formError.hidden || !deleteConfirm.hidden) {
      animateDialogResize(() => {
        clearFormError();
        resetDeleteConfirmation();
      });
    }
  });

  deleteTriggerButton.addEventListener("click", () => {
    if (!editingId) {
      return;
    }
    const current = templates.find((template) => template.id === editingId);
    if (!current) {
      return;
    }
    animateDialogResize(() => {
      clearFormError();
      deleteConfirmText.textContent = `Remover “${current.name}” dos compromissos fixos? Lançamentos já registrados serão mantidos.`;
      deleteConfirm.hidden = false;
      deleteTriggerButton.disabled = true;
    });
    deleteCancelButton.focus({ preventScroll: true });
  });

  deleteCancelButton.addEventListener("click", () => {
    animateDialogResize(resetDeleteConfirmation);
    deleteTriggerButton.focus({ preventScroll: true });
  });

  deleteConfirmButton.addEventListener("click", () => {
    if (!editingId || dialog.classList.contains("is-closing")) {
      return;
    }
    const targetId = editingId;
    if (
      commit(
        templates.filter((current) => current.id !== targetId),
        "Compromisso removido. Lançamentos já registrados foram mantidos.",
      )
    ) {
      closeDialog();
    }
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (dialog.classList.contains("is-closing")) {
      return;
    }
    const template = animateDialogResize(() => {
      resetDeleteConfirmation();
      clearFormError();
      return readTemplate();
    });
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
        editingId ? "Compromisso atualizado." : "Compromisso cadastrado.",
      )
    ) {
      closeDialog();
    }
  });

  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) {
      closeDialog();
    }
  });
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeDialog();
  });
  dialog.addEventListener("close", () => {
    cancelPendingClose();
    cancelHeightAnimation();
    resetDeleteConfirmation();
    kindInput.disabled = false;
  });

  settleNowButton.addEventListener("click", () => {
    if (!activeSettle) {
      return;
    }
    const { template, occurrenceDate } = activeSettle;
    if (
      settleTemplateOccurrence(
        template,
        occurrenceDate,
        localToday(),
        localNowTime(),
      )
    ) {
      closeSettlePopover(false);
    }
  });

  settleDateInput.addEventListener("input", () => {
    clearSettleError();
    syncSettleTimeLimit();
  });
  settleDateInput.addEventListener("change", () => {
    clearSettleError();
    syncSettleTimeLimit();
  });
  settleTimeInput.addEventListener("input", clearSettleError);

  settleCancelButton.addEventListener("click", () => closeSettlePopover(true));
  settleBackdrop.addEventListener("click", () => closeSettlePopover(true));

  settleForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!activeSettle) {
      return;
    }
    clearSettleError();
    syncSettleTimeLimit();

    const today = localToday();
    const dateValue = settleDateInput.value;
    const timeValue = settleTimeInput.value.trim();

    if (!isLocalDate(dateValue)) {
      setSettleError("Informe uma data válida.");
      return;
    }
    if (dateValue > today) {
      setSettleError("Não é possível registrar em uma data futura.");
      return;
    }
    if (timeValue !== "") {
      if (!isLocalTime(timeValue)) {
        setSettleError("Informe um horário válido (HH:MM) ou deixe em branco.");
        return;
      }
      if (dateValue === today && timeValue > localNowTime()) {
        setSettleError("Não é possível registrar em um horário futuro.");
        return;
      }
    }

    const { template, occurrenceDate } = activeSettle;
    if (
      settleTemplateOccurrence(
        template,
        occurrenceDate,
        dateValue,
        timeValue || undefined,
      )
    ) {
      closeSettlePopover(false);
    }
  });

  document.addEventListener("pointerdown", (event) => {
    if (!activeSettle || settlePopover.hidden) {
      return;
    }
    const target = event.target as Node | null;
    if (
      target &&
      (settlePopover.contains(target) || activeSettle.trigger.contains(target))
    ) {
      return;
    }
    closeSettlePopover(false);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && activeSettle) {
      event.preventDefault();
      closeSettlePopover(true);
    }
  });

  window.addEventListener("resize", scheduleSettlePosition, { passive: true });
  document
    .querySelector<HTMLElement>(".scroll-content")
    ?.addEventListener("scroll", scheduleSettlePosition, { passive: true });

  renderTemplates();
  updateConditionalFields();

  window.addEventListener(financialDataChangedEvent, refreshTemplates);
  window.addEventListener("focus", refreshTemplates);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      refreshTemplates();
    }
  });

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