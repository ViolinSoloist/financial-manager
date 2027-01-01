import { categoryName, transactionCategories } from "./domain/categories";
import { formatMoney, parseBrlMoney } from "./domain/money";
import {
  archiveCreditCard,
  assertPurchaseCanChange,
  createInstallmentSnapshots,
  createInvoicePayment,
  creditCardRemovalAction,
  isCreditCard,
  isCreditPurchase,
  isPurchaseLockedByPaidInvoice,
  reactivateCreditCard,
  removeInvoicePayment,
  summarizeCreditInvoice,
  summarizeOpenInstallments,
} from "./domain/credit-cards";
import type { CreditCard, CreditPurchase, LocalDate } from "./domain/model";
import {
  financialDataChangedEvent,
  notifyFinancialDataChanged,
} from "./financial-data-events";
import {
  CreditLedgerStorageError,
  creditLedgerStorageKey,
  loadCreditLedger,
  saveCreditLedger,
} from "./storage/credit-ledger-repository";
import type { CreditLedgerData } from "./storage/credit-ledger-repository";
import { categoryStorageKey } from "./storage/category-repository";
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

function formatDate(date: LocalDate): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
    .format(new Date(Date.UTC(year!, month! - 1, day!)))
    .replace(/\./g, "");
}

function formatMonth(month: string): string {
  const [year, monthNumber] = month.split("-").map(Number);
  const formatted = new Intl.DateTimeFormat("pt-BR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year!, monthNumber! - 1, 1)));
  return formatted.replace(/\s+de\s+(\d{4})$/, ", $1");
}

function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function makeButton(
  label: string,
  className: string,
  onClick: () => void,
  ariaLabel?: string,
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = label;
  if (ariaLabel) {
    button.setAttribute("aria-label", ariaLabel);
  }
  button.addEventListener("click", onClick);
  return button;
}

function messageForError(cause: unknown): string {
  return cause instanceof Error
    ? cause.message
    : "Não foi possível concluir a alteração.";
}

export function initializeCreditCardsPage(
  storage: KeyValueStorage = window.localStorage,
): void {
  const errorMessage = requiredElement<HTMLElement>("#credit-data-error");
  const feedback = requiredElement<HTMLElement>("#credit-data-feedback");
  const cardForm = requiredElement<HTMLFormElement>("#credit-card-form");
  const cardFields = requiredElement<HTMLFieldSetElement>(
    "#credit-card-fields",
  );
  const cardName = requiredElement<HTMLInputElement>("#credit-card-name");
  const cardClosingDay =
    requiredElement<HTMLInputElement>("#credit-card-closing-day");
  const cardDueDay =
    requiredElement<HTMLInputElement>("#credit-card-due-day");
  const cardLimit = requiredElement<HTMLInputElement>("#credit-card-limit");
  const cardSubmit =
    requiredElement<HTMLButtonElement>("#credit-card-submit");
  const cardCancel =
    requiredElement<HTMLButtonElement>("#credit-card-cancel");
  const cardList = requiredElement<HTMLElement>("#credit-card-list");
  const cardEmpty = requiredElement<HTMLElement>("#credit-card-empty");

  const purchaseForm =
    requiredElement<HTMLFormElement>("#credit-purchase-form");
  const purchaseFields = requiredElement<HTMLFieldSetElement>(
    "#credit-purchase-fields",
  );
  const purchaseCard =
    requiredElement<HTMLSelectElement>("#credit-purchase-card");
  const purchaseDescription =
    requiredElement<HTMLInputElement>("#credit-purchase-description");
  const purchaseAmount =
    requiredElement<HTMLInputElement>("#credit-purchase-amount");
  const purchaseCategory =
    requiredElement<HTMLSelectElement>("#credit-purchase-category");
  const purchaseDate =
    requiredElement<HTMLInputElement>("#credit-purchase-date");
  const purchaseCount =
    requiredElement<HTMLInputElement>("#credit-purchase-installments");
  const purchaseSubmit =
    requiredElement<HTMLButtonElement>("#credit-purchase-submit");
  const purchaseList = requiredElement<HTMLElement>(
    "#credit-purchase-list",
  );
  const purchaseEmpty = requiredElement<HTMLElement>(
    "#credit-purchase-empty",
  );
  const invoiceList = requiredElement<HTMLElement>("#credit-invoice-list");
  const invoiceEmpty =
    requiredElement<HTMLElement>("#credit-invoice-empty");

  let ledger: CreditLedgerData = {
    cards: [],
    purchases: [],
    installments: [],
    payments: [],
  };
  let ledgerAvailable = true;
  let editingCardId: string | null = null;

  function clearMessages(): void {
    errorMessage.hidden = true;
    errorMessage.textContent = "";
    feedback.hidden = true;
    feedback.textContent = "";
  }

  function showError(cause: unknown): void {
    feedback.hidden = true;
    errorMessage.textContent = messageForError(cause);
    errorMessage.hidden = false;
  }

  function updateAvailability(): void {
    cardFields.disabled = !ledgerAvailable;
    purchaseFields.disabled = !ledgerAvailable;
    purchaseSubmit.disabled =
      !ledgerAvailable ||
      !ledger.cards.some((card) => card.archivedAt === undefined);
  }

  function resetCardEditor(): void {
    editingCardId = null;
    cardForm.reset();
    cardClosingDay.value = "1";
    cardDueDay.value = "1";
    cardSubmit.textContent = "Adicionar cartão";
    cardCancel.hidden = true;
  }

  function persist(next: CreditLedgerData, message: string): void {
    saveCreditLedger(next, storage);
    ledger = next;
    ledgerAvailable = true;
    errorMessage.hidden = true;
    feedback.textContent = message;
    feedback.hidden = false;
    notifyFinancialDataChanged();
  }

  function activeCards(): CreditCard[] {
    return ledger.cards.filter((card) => card.archivedAt === undefined);
  }

  function renderPurchaseOptions(): void {
    const selectedCardId = purchaseCard.value;
    purchaseCard.replaceChildren(
      ...activeCards().map((card) => {
        const option = document.createElement("option");
        option.value = card.id;
        option.textContent = card.name;
        return option;
      }),
    );
    if (activeCards().some((card) => card.id === selectedCardId)) {
      purchaseCard.value = selectedCardId;
    }
    purchaseFields.disabled = !ledgerAvailable || activeCards().length === 0;
    purchaseSubmit.disabled = !ledgerAvailable || activeCards().length === 0;
  }

  function renderCategoryOptions(): void {
    const selectedCategoryId = purchaseCategory.value;
    purchaseCategory.replaceChildren(
      ...transactionCategories.expense.map((category) => {
        const option = document.createElement("option");
        option.value = category.id;
        option.textContent = category.label;
        return option;
      }),
    );
    if (
      transactionCategories.expense.some(
        (category) => category.id === selectedCategoryId,
      )
    ) {
      purchaseCategory.value = selectedCategoryId;
    }
  }

  function beginCardEdit(card: CreditCard): void {
    clearMessages();
    editingCardId = card.id;
    cardName.value = card.name;
    cardClosingDay.value = String(card.closingDay);
    cardDueDay.value = String(card.dueDay);
    cardLimit.value =
      card.limitCents === undefined
        ? ""
        : (card.limitCents / 100).toFixed(2).replace(".", ",");
    cardSubmit.textContent = "Salvar cartão";
    cardCancel.hidden = false;
    cardName.focus();
  }

  function renderCards(): void {
    cardList.replaceChildren(
      ...ledger.cards.map((card) => {
        const article = document.createElement("article");
        article.className = "credit-card-item";

        const copy = document.createElement("div");
        copy.className = "credit-card-copy";
        const heading = document.createElement("h3");
        heading.textContent = card.name;
        const detail = document.createElement("p");
        const limit =
          card.limitCents === undefined
            ? "Limite não informado"
            : `Limite ${formatMoney(card.limitCents)}`;
        detail.textContent = `Fecha dia ${card.closingDay} · vence dia ${card.dueDay} · ${limit}`;
        const state = document.createElement("span");
        state.className = card.archivedAt
          ? "credit-card-status is-archived"
          : "credit-card-status";
        state.textContent = card.archivedAt ? "Arquivado" : "Ativo";
        copy.append(heading, detail, state);

        const actions = document.createElement("div");
        actions.className = "credit-card-actions";
        if (card.archivedAt === undefined) {
          actions.append(
            makeButton(
              "Editar",
              "entry-action",
              () => beginCardEdit(card),
              `Editar cartão ${card.name}`,
            ),
            makeButton(
              "Remover",
              "entry-action remove-action",
              () => removeCard(card),
              `Remover cartão ${card.name}`,
            ),
          );
        } else {
          actions.append(
            makeButton(
              "Reativar",
              "entry-action",
              () => reactivateCard(card),
              `Reativar cartão ${card.name}`,
            ),
          );
          if (
            creditCardRemovalAction(
              card.id,
              ledger.purchases,
              ledger.payments,
              ledger.installments,
            ) === "hard-delete"
          ) {
            actions.append(
              makeButton(
                "Excluir definitivamente",
                "entry-action remove-action",
                () => removeCard(card),
                `Excluir cartão ${card.name}`,
              ),
            );
          }
        }
        article.append(copy, actions);
        return article;
      }),
    );
    cardEmpty.hidden = ledger.cards.length > 0;
    renderPurchaseOptions();
  }

  function removeCard(card: CreditCard): void {
    clearMessages();
    try {
      const action = creditCardRemovalAction(
        card.id,
        ledger.purchases,
        ledger.payments,
        ledger.installments,
      );
      if (action === "hard-delete") {
        if (
          !window.confirm(
            `Este cartão não possui compras nem pagamentos de fatura. Excluir ${card.name} definitivamente?`,
          )
        ) {
          return;
        }
        persist(
          { ...ledger, cards: ledger.cards.filter((item) => item.id !== card.id) },
          `Cartão “${card.name}” excluído.`,
        );
        return;
      }

      const open = summarizeOpenInstallments(
        card.id,
        ledger.installments,
        ledger.payments,
      );
      const nextCard = archiveCreditCard(card, new Date().toISOString());
      const notice =
        open.count > 0
          ? `Cartão arquivado. ${open.count} parcelas continuam em aberto até a fatura de ${formatMonth(open.finalStatementMonth!)}.`
          : "Cartão arquivado. Não há parcelas em aberto; o histórico foi preservado.";
      persist(
        {
          ...ledger,
          cards: ledger.cards.map((item) =>
            item.id === card.id ? nextCard : item,
          ),
        },
        notice,
      );
    } catch (cause) {
      showError(cause);
    }
  }

  function reactivateCard(card: CreditCard): void {
    clearMessages();
    try {
      const nextCard = reactivateCreditCard(card);
      persist(
        {
          ...ledger,
          cards: ledger.cards.map((item) =>
            item.id === card.id ? nextCard : item,
          ),
        },
        `Cartão “${card.name}” reativado.`,
      );
    } catch (cause) {
      showError(cause);
    }
  }

  function renderInvoices(): void {
    const invoices = new Map<string, { cardId: string; month: string }>();
    for (const installment of ledger.installments) {
      invoices.set(
        JSON.stringify([installment.cardId, installment.statementMonth]),
        {
          cardId: installment.cardId,
          month: installment.statementMonth,
        },
      );
    }
    const sorted = [...invoices.values()].sort(
      (first, second) =>
        second.month.localeCompare(first.month) ||
        first.cardId.localeCompare(second.cardId),
    );
    invoiceList.replaceChildren(
      ...sorted.map(({ cardId, month }) => {
        const card = ledger.cards.find((item) => item.id === cardId);
        if (!card) {
          throw new RangeError(
            "Uma fatura não possui o cartão associado. Nenhum dado foi alterado.",
          );
        }
        const invoice = summarizeCreditInvoice(
          card,
          month,
          ledger.installments,
          ledger.payments,
        );
        const article = document.createElement("article");
        article.className = "credit-invoice-item";
        const copy = document.createElement("div");
        copy.className = "credit-invoice-copy";
        const heading = document.createElement("h3");
        heading.textContent = `${card.name} · ${formatMonth(month)}`;
        const detail = document.createElement("p");
        detail.textContent = `Vencimento ${formatDate(invoice.dueDate)} · ${formatMoney(invoice.totalAmountCents)}`;
        const status = document.createElement("span");
        status.className =
          invoice.status === "paid"
            ? "credit-invoice-status is-paid"
            : "credit-invoice-status";
        status.textContent = invoice.status === "paid" ? "Paga" : "Pendente";
        if (invoice.payment) {
          const paidDate = document.createElement("small");
          paidDate.textContent = `Paga em ${formatDate(invoice.payment.paidDate)}`;
          copy.append(heading, detail, status, paidDate);
        } else {
          copy.append(heading, detail, status);
        }
        const actions = document.createElement("div");
        actions.className = "credit-invoice-actions";
        if (invoice.payment) {
          actions.append(
            makeButton(
              "Desfazer pagamento",
              "entry-action",
              () => undoInvoicePayment(cardId, month),
              `Desfazer pagamento da fatura de ${formatMonth(month)}`,
            ),
          );
        } else {
          actions.append(
            makeButton(
              "Pagar fatura completa",
              "add-transaction",
              () => payInvoice(cardId, month),
              `Pagar fatura de ${formatMonth(month)} integralmente`,
            ),
          );
        }
        article.append(copy, actions);
        return article;
      }),
    );
    invoiceEmpty.hidden = sorted.length > 0;
  }

  function payInvoice(cardId: string, month: string): void {
    clearMessages();
    try {
      const payment = createInvoicePayment(
        cardId,
        month,
        localToday(),
        ledger.installments,
        ledger.payments,
      );
      if (ledger.payments.some((item) => item.id === payment.id)) {
        feedback.textContent = `A fatura de ${formatMonth(month)} já está paga.`;
        feedback.hidden = false;
        return;
      }
      persist(
        { ...ledger, payments: [...ledger.payments, payment] },
        `Fatura de ${formatMonth(month)} paga integralmente por ${formatMoney(payment.amountCents)}.`,
      );
    } catch (cause) {
      showError(cause);
    }
  }

  function undoInvoicePayment(cardId: string, month: string): void {
    clearMessages();
    if (
      !window.confirm(
        `Desfazer o pagamento da fatura de ${formatMonth(month)}? Ela voltará ao status pendente.`,
      )
    ) {
      return;
    }
    try {
      persist(
        {
          ...ledger,
          payments: removeInvoicePayment(ledger.payments, cardId, month),
        },
        `Pagamento da fatura de ${formatMonth(month)} desfeito.`,
      );
    } catch (cause) {
      showError(cause);
    }
  }

  function renderPurchases(): void {
    const sorted = [...ledger.purchases].sort((first, second) =>
      second.purchaseDate.localeCompare(first.purchaseDate),
    );
    purchaseList.replaceChildren(
      ...sorted.map((purchase) => {
        const card = ledger.cards.find(
          (item) => item.id === purchase.cardId,
        );
        const locked = isPurchaseLockedByPaidInvoice(
          purchase.id,
          ledger.installments,
          ledger.payments,
        );
        const article = document.createElement("article");
        article.className = "credit-purchase-item";
        const copy = document.createElement("div");
        copy.className = "credit-purchase-copy";
        const heading = document.createElement("h3");
        heading.textContent = purchase.description;
        const details = document.createElement("p");
        details.textContent = `${card?.name ?? "Cartão indisponível"} · ${formatDate(purchase.purchaseDate)} · ${categoryName(purchase.categoryId) ?? "Outras saídas"}`;
        const terms = document.createElement("small");
        terms.textContent = `${purchase.installmentCount} ${purchase.installmentCount === 1 ? "parcela" : "parcelas"} · ${formatMoney(purchase.totalAmountCents)}`;
        copy.append(heading, details, terms);
        const actions = document.createElement("div");
        actions.className = "credit-purchase-actions";
        const remove = makeButton(
          "Remover compra",
          "entry-action remove-action",
          () => removePurchase(purchase),
          `Remover compra ${purchase.description}`,
        );
        remove.disabled = locked;
        if (locked) {
          remove.title = "A compra pertence a uma fatura paga.";
        }
        actions.append(remove);
        article.append(copy, actions);
        return article;
      }),
    );
    purchaseEmpty.hidden = sorted.length > 0;
  }

  function removePurchase(purchase: CreditPurchase): void {
    clearMessages();
    try {
      assertPurchaseCanChange(
        purchase.id,
        ledger.installments,
        ledger.payments,
      );
      if (
        !window.confirm(
          `Remover “${purchase.description}” e suas parcelas ainda não pagas?`,
        )
      ) {
        return;
      }
      persist(
        {
          ...ledger,
          purchases: ledger.purchases.filter(
            (item) => item.id !== purchase.id,
          ),
          installments: ledger.installments.filter(
            (item) => item.purchaseId !== purchase.id,
          ),
        },
        `Compra “${purchase.description}” removida.`,
      );
    } catch (cause) {
      showError(cause);
    }
  }

  function render(): void {
    renderCategoryOptions();
    renderCards();
    renderInvoices();
    renderPurchases();
    updateAvailability();
  }

  function refresh(): void {
    try {
      ledger = loadCreditLedger(storage);
      ledgerAvailable = true;
      errorMessage.hidden = true;
      render();
    } catch (cause) {
      if (
        cause instanceof CreditLedgerStorageError ||
        cause instanceof RangeError
      ) {
        ledgerAvailable = false;
        showError(cause);
        updateAvailability();
        return;
      }
      throw cause;
    }
  }

  cardForm.addEventListener("submit", (event) => {
    event.preventDefault();
    clearMessages();
    const name = cardName.value.trim();
    const closingDay = cardClosingDay.valueAsNumber;
    const dueDay = cardDueDay.valueAsNumber;
    const limitCents =
      cardLimit.value.trim() === "" ? null : parseBrlMoney(cardLimit.value);
    if (!name) {
      showError(new Error("Informe o nome do cartão."));
      return;
    }
    if (
      !Number.isInteger(closingDay) ||
      closingDay < 1 ||
      closingDay > 31 ||
      !Number.isInteger(dueDay) ||
      dueDay < 1 ||
      dueDay > 31
    ) {
      showError(new Error("Informe dias de fechamento e vencimento entre 1 e 31."));
      return;
    }
    if (cardLimit.value.trim() !== "" && limitCents === null) {
      showError(new Error("Informe um limite válido em reais ou deixe o campo vazio."));
      return;
    }

    try {
      const existing = editingCardId
        ? ledger.cards.find((item) => item.id === editingCardId)
        : undefined;
      if (editingCardId && !existing) {
        throw new Error("O cartão que está sendo editado não foi encontrado.");
      }
      let nextCard: CreditCard = {
        ...(existing ?? { id: `card-${crypto.randomUUID()}` }),
        name,
        closingDay,
        dueDay,
        ...(limitCents === null ? {} : { limitCents }),
      };
      if (limitCents === null) {
        const { limitCents: _limit, ...withoutLimit } = nextCard;
        nextCard = withoutLimit;
      }
      if (!isCreditCard(nextCard)) {
        throw new Error("Os dados do cartão são inválidos.");
      }
      persist(
        {
          ...ledger,
          cards: existing
            ? ledger.cards.map((item) =>
                item.id === existing.id ? nextCard : item,
              )
            : [...ledger.cards, nextCard],
        },
        existing
          ? `Cartão “${name}” atualizado. As parcelas já registradas mantêm as faturas originais.`
          : `Cartão “${name}” adicionado.`,
      );
      resetCardEditor();
    } catch (cause) {
      showError(cause);
    }
  });

  cardCancel.addEventListener("click", () => {
    clearMessages();
    resetCardEditor();
  });

  purchaseForm.addEventListener("submit", (event) => {
    event.preventDefault();
    clearMessages();
    const selectedCard = ledger.cards.find(
      (card) =>
        card.id === purchaseCard.value && card.archivedAt === undefined,
    );
    const description = purchaseDescription.value.trim();
    const amountCents = parseBrlMoney(purchaseAmount.value);
    const purchaseDateValue = purchaseDate.value;
    const installmentCount = purchaseCount.valueAsNumber;
    if (!selectedCard) {
      showError(new Error("Selecione um cartão ativo."));
      return;
    }
    if (!description || amountCents === null || amountCents <= 0) {
      showError(new Error("Informe uma descrição e um valor maior que zero."));
      return;
    }
    if (!isValidDate(purchaseDateValue) || purchaseDateValue > localToday()) {
      showError(new Error("A data da compra deve ser válida e não futura."));
      return;
    }
    if (!Number.isSafeInteger(installmentCount) || installmentCount < 1) {
      showError(new Error("Informe uma quantidade de parcelas igual ou maior que 1."));
      return;
    }
    const nextPurchase: CreditPurchase = {
      id: `purchase-${crypto.randomUUID()}`,
      cardId: selectedCard.id,
      description,
      totalAmountCents: amountCents,
      categoryId: purchaseCategory.value,
      purchaseDate: purchaseDateValue,
      installmentCount,
    };
    try {
      if (!isCreditPurchase(nextPurchase)) {
        throw new Error("Os dados da compra parcelada são inválidos.");
      }
      const installments = createInstallmentSnapshots(
        selectedCard,
        nextPurchase,
      );
      persist(
        {
          ...ledger,
          purchases: [...ledger.purchases, nextPurchase],
          installments: [...ledger.installments, ...installments],
        },
        `Compra registrada em ${installmentCount} ${installmentCount === 1 ? "parcela" : "parcelas"}.`,
      );
      purchaseForm.reset();
      purchaseDate.value = localToday();
      purchaseCount.value = "1";
      renderPurchaseOptions();
      renderCategoryOptions();
    } catch (cause) {
      showError(cause);
    }
  });

  window.addEventListener(financialDataChangedEvent, refresh);
  window.addEventListener("storage", (event) => {
    const storageKey = event.key;
    if (
      storageKey === creditLedgerStorageKey ||
      storageKey?.endsWith(`:${creditLedgerStorageKey}`) ||
      storageKey === categoryStorageKey ||
      storageKey?.endsWith(`:${categoryStorageKey}`)
    ) {
      refresh();
    }
  });

  purchaseDate.max = localToday();
  purchaseDate.value = localToday();
  purchaseCount.value = "1";
  cardClosingDay.value = "1";
  cardDueDay.value = "1";
  refresh();
}
