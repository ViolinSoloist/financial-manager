import { describe, expect, it } from "vitest";
import {
  categoryName,
  isCustomTransactionCategoryList,
  setCustomTransactionCategories,
  transactionCategories,
} from "./categories";

describe("custom transaction categories", () => {
  it("validates unique labels per direction and preserves built-in categories", () => {
    const categories = [
      {
        id: "custom-family",
        direction: "expense",
        label: "Família",
      },
      {
        id: "custom-side-income",
        direction: "income",
        label: "Família",
      },
    ] as const;

    expect(isCustomTransactionCategoryList(categories)).toBe(true);
    expect(
      isCustomTransactionCategoryList([
        ...categories,
        { id: "custom-other", direction: "expense", label: "FAMILIA" },
      ]),
    ).toBe(false);
    expect(
      isCustomTransactionCategoryList([
        { id: "custom-subscriptions", direction: "expense", label: "Assinaturas" },
      ]),
    ).toBe(false);

    setCustomTransactionCategories(categories);
    expect(transactionCategories.expense.at(-1)).toEqual({
      id: "custom-family",
      label: "Família",
    });
    expect(categoryName("custom-side-income")).toBe("Família");
    expect(
      transactionCategories.expense.some(
        (category) => category.id === "subscriptions",
      ),
    ).toBe(true);

    setCustomTransactionCategories([]);
  });
});
