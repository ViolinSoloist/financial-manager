import {
  BudgetStorageError,
} from "./storage/budget-repository";
import {
  DemoDataStorageError,
  addDemoData,
  removeDemoData,
} from "./demo-data";
import { FixedTemplateStorageError } from "./storage/fixed-template-repository";
import { InvestmentStorageError } from "./storage/investment-repository";
import { TransactionStorageError } from "./storage/transaction-repository";
import type { LocalDate } from "./domain/model";
import type { RemovableKeyValueStorage } from "./storage/user-scoped-storage";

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

function countLabel(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function initializeDemoDataPage(
  storage: RemovableKeyValueStorage = window.localStorage,
): void {
  const panel = requiredElement<HTMLElement>("#demo-data-panel");
  if (!import.meta.env.DEV) {
    panel.hidden = true;
    return;
  }

  panel.hidden = false;
  const addButton =
    requiredElement<HTMLButtonElement>("#demo-data-add");
  const removeButton =
    requiredElement<HTMLButtonElement>("#demo-data-remove");
  const status = requiredElement<HTMLElement>("#demo-data-status");
  const error = requiredElement<HTMLElement>("#demo-data-error");

  function displayError(cause: unknown): void {
    if (
      cause instanceof DemoDataStorageError ||
      cause instanceof BudgetStorageError ||
      cause instanceof FixedTemplateStorageError ||
      cause instanceof InvestmentStorageError ||
      cause instanceof TransactionStorageError
    ) {
      error.textContent = cause.message;
    } else if (cause instanceof DOMException) {
      error.textContent =
        "O navegador não permitiu acessar o armazenamento local.";
    } else {
      throw cause;
    }
    error.hidden = false;
    status.hidden = true;
  }

  addButton.addEventListener("click", () => {
    error.hidden = true;
    status.hidden = true;
    try {
      const result = addDemoData(storage, localToday());
      status.textContent = [
        "Exemplos adicionados sem substituir registros existentes:",
        countLabel(result.transactions, "lançamento", "lançamentos"),
        countLabel(result.commitments, "compromisso", "compromissos"),
        countLabel(result.budgets, "orçamento", "orçamentos"),
        countLabel(result.assets, "valor financeiro", "valores financeiros"),
      ].join(" · ");
      if (result.skippedBudgets > 0) {
        status.textContent += ` ${countLabel(result.skippedBudgets, "orçamento ignorado por já existir uma categoria neste mês.", "orçamentos ignorados porque já existe uma categoria neste mês.")}`;
      }
      status.hidden = false;
      window.setTimeout(() => window.location.reload(), 1_000);
    } catch (cause) {
      displayError(cause);
    }
  });

  removeButton.addEventListener("click", () => {
    if (
      !window.confirm(
        "Remover somente os registros de exemplo adicionados pelo Organiza? Os demais dados serão mantidos.",
      )
    ) {
      return;
    }
    error.hidden = true;
    status.hidden = true;
    try {
      const result = removeDemoData(storage);
      status.textContent = [
        "Removidos apenas os registros identificados como exemplos:",
        countLabel(result.transactions, "lançamento", "lançamentos"),
        countLabel(result.commitments, "compromisso", "compromissos"),
        countLabel(result.budgets, "orçamento", "orçamentos"),
        countLabel(result.assets, "valor financeiro", "valores financeiros"),
      ].join(" · ");
      status.hidden = false;
      window.setTimeout(() => window.location.reload(), 1_000);
    } catch (cause) {
      displayError(cause);
    }
  });
}
