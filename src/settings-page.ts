import { isCreditCategoryInUse } from "./domain/credit-cards";
import {
  isCustomTransactionCategoryList,
  setCustomTransactionCategories,
} from "./domain/categories";
import type { CustomTransactionCategory } from "./domain/categories";
import type { ReportingBasis, TransactionDirection } from "./domain/model";
import {
  financialDataChangedEvent,
  notifyFinancialDataChanged,
} from "./financial-data-events";
import { loadBudgets } from "./storage/budget-repository";
import {
  CategoryStorageError,
  loadCustomCategories,
  saveCustomCategories,
} from "./storage/category-repository";
import { loadFixedTemplates } from "./storage/fixed-template-repository";
import { loadTransactionState } from "./storage/transaction-repository";
import { loadCreditLedger } from "./storage/credit-ledger-repository";
import type { KeyValueStorage } from "./storage/transaction-repository";
import type { RemovableKeyValueStorage } from "./storage/user-scoped-storage";
import {
  isReportingBasis,
  loadReportingBasis,
  reportingBasisStorageKey,
  saveReportingBasis,
} from "./storage/reporting-basis-repository";

export type ThemePreference = "light" | "dark" | "system";
export type FontSizePreference = "compact" | "normal" | "large";

export const themePreferenceStorageKey = "organiza.theme.preference.v1";
export const fontSizePreferenceStorageKey = "organiza.font-size.preference.v1";

function requiredElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) {
    throw new Error(`Elemento obrigatório não encontrado: ${selector}`);
  }
  return element;
}

export function resolveThemePreference(
  preference: ThemePreference,
  systemPrefersDark: boolean,
): "light" | "dark" {
  if (preference === "system") {
    return systemPrefersDark ? "dark" : "light";
  }
  return preference;
}

export function isFontSizePreference(
  value: string,
): value is FontSizePreference {
  return value === "compact" || value === "normal" || value === "large";
}

export function loadCategoryCatalog(
  storage: KeyValueStorage,
): CustomTransactionCategory[] {
  const categories = loadCustomCategories(storage);
  setCustomTransactionCategories(categories);
  return categories;
}

function readThemePreference(storage: KeyValueStorage): ThemePreference {
  const saved = storage.getItem(themePreferenceStorageKey);
  return saved === "light" || saved === "dark" || saved === "system"
    ? saved
    : "system";
}

function readFontSizePreference(
  storage: KeyValueStorage,
): FontSizePreference {
  const saved = storage.getItem(fontSizePreferenceStorageKey);
  return isFontSizePreference(saved ?? "") ? saved as FontSizePreference : "normal";
}

function applyFontSizePreference(preference: FontSizePreference): void {
  document.documentElement.dataset.fontSize = preference;
}

function applyTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean,
): void {
  const theme = resolveThemePreference(preference, systemPrefersDark);
  document.documentElement.dataset.theme = theme;
  const themeColor = document.querySelector<HTMLMetaElement>(
    'meta[name="theme-color"]',
  );
  themeColor?.setAttribute(
    "content",
    theme === "dark" ? "#10161D" : "#F4F7FB",
  );
}

function categoryIsInUse(
  categoryId: string,
  storage: KeyValueStorage,
): boolean {
  const creditLedger = loadCreditLedger(storage);
  return (
    loadTransactionState(storage).entries.some(
      (entry) => entry.categoryId === categoryId,
    ) ||
    loadFixedTemplates(storage).some(
      (template) => template.categoryId === categoryId,
    ) ||
    loadBudgets(storage).some((budget) => budget.categoryId === categoryId) ||
    isCreditCategoryInUse(categoryId, creditLedger)
  );
}

export function initializeSettingsPage(
  storage: RemovableKeyValueStorage,
  themeStorage: KeyValueStorage = window.localStorage,
): void {
  const themeSelect =
    requiredElement<HTMLSelectElement>("#theme-preference");
  const themeError =
    requiredElement<HTMLElement>("#theme-preference-error");
  const fontSizeSelect =
    requiredElement<HTMLSelectElement>("#font-size-preference");
  const fontSizeError =
    requiredElement<HTMLElement>("#font-size-preference-error");
  const reportingBasisSelect =
    requiredElement<HTMLSelectElement>("#reporting-basis");
  const reportingBasisError =
    requiredElement<HTMLElement>("#reporting-basis-error");
  const form =
    requiredElement<HTMLFormElement>("#custom-category-form");
  const directionSelect =
    requiredElement<HTMLSelectElement>("#custom-category-direction");
  const nameInput =
    requiredElement<HTMLInputElement>("#custom-category-name");
  const submitButton =
    requiredElement<HTMLButtonElement>("#custom-category-submit");
  const cancelButton =
    requiredElement<HTMLButtonElement>("#custom-category-cancel");
  const categoryError =
    requiredElement<HTMLElement>("#custom-category-error");
  const categoryFeedback =
    requiredElement<HTMLElement>("#custom-category-feedback");
  const categoryList =
    requiredElement<HTMLElement>("#custom-category-list");
  const categoryEmpty =
    requiredElement<HTMLElement>("#custom-category-empty");

  const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");
  let themePreference: ThemePreference = "system";
  try {
    themePreference = readThemePreference(themeStorage);
  } catch (cause) {
    themeError.textContent =
      cause instanceof Error
        ? cause.message
        : "Não foi possível ler a preferência de tema.";
    themeError.hidden = false;
  }
  themeSelect.value = themePreference;
  applyTheme(themePreference, systemTheme.matches);

  let fontSizePreference: FontSizePreference = "normal";
  try {
    fontSizePreference = readFontSizePreference(themeStorage);
  } catch (cause) {
    fontSizeError.textContent =
      cause instanceof Error
        ? cause.message
        : "Não foi possível ler o tamanho do tipo de letra.";
    fontSizeError.hidden = false;
  }
  fontSizeSelect.value = fontSizePreference;
  applyFontSizePreference(fontSizePreference);

  fontSizeSelect.addEventListener("change", () => {
    const selected = fontSizeSelect.value;
    if (!isFontSizePreference(selected)) {
      throw new Error("O tamanho do tipo de letra selecionado é inválido.");
    }
    fontSizePreference = selected;
    applyFontSizePreference(fontSizePreference);
    try {
      themeStorage.setItem(fontSizePreferenceStorageKey, fontSizePreference);
      fontSizeError.hidden = true;
    } catch (cause) {
      fontSizeError.textContent =
        cause instanceof Error
          ? cause.message
          : "O tamanho foi aplicado, mas não pôde ser salvo neste dispositivo.";
      fontSizeError.hidden = false;
    }
  });

  themeSelect.addEventListener("change", () => {
    const selected = themeSelect.value;
    if (selected !== "light" && selected !== "dark" && selected !== "system") {
      throw new Error("A preferência de tema selecionada é inválida.");
    }
    themePreference = selected;
    applyTheme(themePreference, systemTheme.matches);
    try {
      themeStorage.setItem(themePreferenceStorageKey, themePreference);
      themeError.hidden = true;
    } catch (cause) {
      themeError.textContent =
        cause instanceof Error
          ? cause.message
          : "O tema foi aplicado, mas não pôde ser salvo neste dispositivo.";
      themeError.hidden = false;
    }
  });

  systemTheme.addEventListener("change", () => {
    if (themePreference === "system") {
      applyTheme(themePreference, systemTheme.matches);
    }
  });

  let reportingBasis: ReportingBasis = "cash";

  function refreshReportingBasis(): void {
    try {
      reportingBasis = loadReportingBasis(storage);
      reportingBasisSelect.value = reportingBasis;
      reportingBasisSelect.disabled = false;
      reportingBasisError.hidden = true;
      reportingBasisError.textContent = "";
    } catch (cause) {
      reportingBasisSelect.disabled = true;
      reportingBasisError.textContent =
        cause instanceof Error
          ? cause.message
          : "Não foi possível carregar a base dos relatórios.";
      reportingBasisError.hidden = false;
    }
  }

  reportingBasisSelect.addEventListener("change", () => {
    const selected = reportingBasisSelect.value;
    if (!isReportingBasis(selected)) {
      reportingBasisError.textContent =
        "A base de relatórios selecionada não é válida.";
      reportingBasisError.hidden = false;
      reportingBasisSelect.value = reportingBasis;
      return;
    }
    try {
      saveReportingBasis(selected, storage);
      reportingBasis = selected;
      reportingBasisError.hidden = true;
      reportingBasisError.textContent = "";
      notifyFinancialDataChanged();
    } catch (cause) {
      reportingBasisSelect.value = reportingBasis;
      reportingBasisError.textContent =
        cause instanceof Error
          ? cause.message
          : "Não foi possível salvar a base dos relatórios.";
      reportingBasisError.hidden = false;
    }
  });

  refreshReportingBasis();

  let categories: CustomTransactionCategory[] = [];
  let editingId: string | null = null;
  let categoryCatalogAvailable = false;

  function updateCategoryControls(): void {
    directionSelect.disabled = !categoryCatalogAvailable || editingId !== null;
    nameInput.disabled = !categoryCatalogAvailable;
    submitButton.disabled = !categoryCatalogAvailable;
    cancelButton.disabled = !categoryCatalogAvailable;
  }

  function clearCategoryMessages(): void {
    categoryError.hidden = true;
    categoryError.textContent = "";
    categoryFeedback.hidden = true;
    categoryFeedback.textContent = "";
  }

  function showCategoryError(message: string): void {
    categoryFeedback.hidden = true;
    categoryError.textContent = message;
    categoryError.hidden = false;
  }

  function resetEditor(): void {
    editingId = null;
    form.reset();
    submitButton.textContent = "Adicionar categoria";
    cancelButton.hidden = true;
    updateCategoryControls();
  }

  function renderCategories(): void {
    const sections: HTMLElement[] = [];
    for (const [direction, label] of [
      ["expense", "Saídas"],
      ["income", "Entradas"],
    ] as const) {
      const items = categories
        .filter((category) => category.direction === direction)
        .sort((first, second) => first.label.localeCompare(second.label, "pt-BR"));
      if (items.length === 0) {
        continue;
      }

      const group = document.createElement("section");
      group.className = "custom-category-group";
      const heading = document.createElement("h3");
      heading.textContent = label;
      group.append(heading);

      for (const category of items) {
        const row = document.createElement("div");
        row.className = "custom-category-item";
        const name = document.createElement("strong");
        name.textContent = category.label;
        const actions = document.createElement("div");
        actions.className = "custom-category-actions";

        const edit = document.createElement("button");
        edit.type = "button";
        edit.className = "entry-action";
        edit.textContent = "Editar";
        edit.disabled = !categoryCatalogAvailable;
        edit.setAttribute("aria-label", `Editar categoria ${category.label}`);
        edit.addEventListener("click", () => {
          clearCategoryMessages();
          editingId = category.id;
          directionSelect.value = category.direction;
          directionSelect.disabled = true;
          nameInput.value = category.label;
          submitButton.textContent = "Salvar alterações";
          cancelButton.hidden = false;
          nameInput.focus();
        });

        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "entry-action remove-action";
        remove.textContent = "Remover";
        remove.disabled = !categoryCatalogAvailable;
        remove.setAttribute(
          "aria-label",
          `Remover categoria ${category.label}`,
        );
        remove.addEventListener("click", () => {
          clearCategoryMessages();
          try {
            if (categoryIsInUse(category.id, storage)) {
              showCategoryError(
                `“${category.label}” ainda é usada em lançamentos, compromissos, orçamentos ou compras no cartão. Altere esses registros antes de remover a categoria.`,
              );
              return;
            }
            persistCategories(
              categories.filter((item) => item.id !== category.id),
              `Categoria “${category.label}” removida.`,
            );
          } catch (cause) {
            showCategoryError(
              cause instanceof Error
                ? cause.message
                : "Não foi possível verificar o uso da categoria. Nenhum dado foi removido.",
            );
          }
        });

        actions.append(edit, remove);
        row.append(name, actions);
        group.append(row);
      }
      sections.push(group);
    }

    categoryList.replaceChildren(...sections);
    categoryEmpty.hidden = sections.length > 0;
  }

  function persistCategories(
    next: readonly CustomTransactionCategory[],
    message: string,
  ): void {
    try {
      saveCustomCategories(next, storage);
      setCustomTransactionCategories(next);
      categories = next.map((category) => ({ ...category }));
      categoryCatalogAvailable = true;
      clearCategoryMessages();
      categoryFeedback.textContent = message;
      categoryFeedback.hidden = false;
      renderCategories();
      resetEditor();
      notifyFinancialDataChanged();
    } catch (cause) {
      showCategoryError(
        cause instanceof CategoryStorageError
          ? cause.message
          : cause instanceof Error
            ? cause.message
            : "Não foi possível salvar as categorias.",
      );
    }
  }

  function refreshCategories(): void {
    try {
      categories = loadCategoryCatalog(storage);
      categoryCatalogAvailable = true;
      renderCategories();
      updateCategoryControls();
      categoryError.hidden = true;
    } catch (cause) {
      categoryCatalogAvailable = false;
      renderCategories();
      updateCategoryControls();
      showCategoryError(
        cause instanceof Error
          ? cause.message
          : "Não foi possível carregar as categorias personalizadas.",
      );
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    clearCategoryMessages();
    if (!categoryCatalogAvailable) {
      showCategoryError(
        "As categorias atuais não foram carregadas. Nenhuma alteração foi feita.",
      );
      return;
    }
    const label = nameInput.value.trim();
    if (!label) {
      showCategoryError("Informe o nome da categoria.");
      return;
    }
    if (label.length > 40) {
      showCategoryError("O nome pode ter no máximo 40 caracteres.");
      return;
    }

    const directionValue = directionSelect.value;
    if (directionValue !== "income" && directionValue !== "expense") {
      showCategoryError("Selecione se a categoria é uma entrada ou uma saída.");
      return;
    }
    const direction: TransactionDirection = directionValue;
    const next = editingId
      ? categories.map((category) =>
          category.id === editingId ? { ...category, label } : category,
        )
      : [
          ...categories,
          {
            id: `custom-${crypto.randomUUID()}`,
            direction,
            label,
          },
        ];
    if (!isCustomTransactionCategoryList(next)) {
      showCategoryError(
        "Já existe uma categoria com esse nome para este tipo de movimento.",
      );
      return;
    }
    persistCategories(
      next,
      editingId
        ? `Categoria “${label}” atualizada.`
        : `Categoria “${label}” adicionada.`,
    );
  });

  cancelButton.addEventListener("click", () => {
    clearCategoryMessages();
    resetEditor();
  });

  window.addEventListener(financialDataChangedEvent, refreshCategories);
  window.addEventListener(financialDataChangedEvent, refreshReportingBasis);
  window.addEventListener("storage", (event) => {
    if (
      event.key === reportingBasisStorageKey ||
      event.key?.endsWith(`:${reportingBasisStorageKey}`)
    ) {
      refreshReportingBasis();
    }
  });
  refreshCategories();
  updateCategoryControls();
}
