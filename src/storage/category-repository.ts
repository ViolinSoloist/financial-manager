import { isCustomTransactionCategoryList } from "../domain/categories";
import type { CustomTransactionCategory } from "../domain/categories";
import type { KeyValueStorage } from "./transaction-repository";

export const categoryStorageKey = "organiza.categories.v1";

export interface WritableCategoryStorage extends KeyValueStorage {
  removeItem(key: string): void;
}

interface StoredCategories {
  readonly schemaVersion: 1;
  readonly categories: readonly CustomTransactionCategory[];
}

export class CategoryStorageError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CategoryStorageError";
  }
}

export function loadCustomCategories(
  storage: KeyValueStorage,
): CustomTransactionCategory[] {
  let serialized: string | null;
  try {
    serialized = storage.getItem(categoryStorageKey);
  } catch (cause) {
    throw new CategoryStorageError(
      "Não foi possível acessar as categorias personalizadas salvas.",
      { cause },
    );
  }
  if (serialized === null) {
    return [];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch (cause) {
    throw new CategoryStorageError(
      "Os dados das categorias estão inválidos e foram preservados.",
      { cause },
    );
  }
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    Array.isArray(parsed) ||
    !("schemaVersion" in parsed) ||
    parsed.schemaVersion !== 1 ||
    !("categories" in parsed) ||
    !isCustomTransactionCategoryList(parsed.categories)
  ) {
    throw new CategoryStorageError(
      "O formato das categorias personalizadas não é compatível. Os dados foram preservados.",
    );
  }

  return parsed.categories.map((category) => ({ ...category }));
}

export function saveCustomCategories(
  categories: readonly CustomTransactionCategory[],
  storage: WritableCategoryStorage,
): void {
  if (!isCustomTransactionCategoryList(categories)) {
    throw new CategoryStorageError(
      "Não foi possível salvar: revise os nomes e tipos das categorias.",
    );
  }

  const document: StoredCategories = {
    schemaVersion: 1,
    categories,
  };
  try {
    if (categories.length === 0) {
      storage.removeItem(categoryStorageKey);
    } else {
      storage.setItem(categoryStorageKey, JSON.stringify(document));
    }
  } catch (cause) {
    throw new CategoryStorageError(
      "Não foi possível salvar as categorias neste navegador. Confira o espaço disponível e tente novamente.",
      { cause },
    );
  }
}
