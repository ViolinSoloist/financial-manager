import { describe, expect, it } from "vitest";
import { moneyFromCents, parseBrlMoney } from "./money";

describe("parseBrlMoney", () => {
  it("parses Brazilian currency values into integer cents", () => {
    expect(parseBrlMoney("125,50")).toEqual(moneyFromCents(12_550));
    expect(parseBrlMoney("R$ 1.234,5")).toEqual(moneyFromCents(123_450));
    expect(parseBrlMoney(",05")).toEqual(moneyFromCents(5));
  });

  it("rejects malformed or unsafe values", () => {
    expect(parseBrlMoney("12.34")).toBeNull();
    expect(parseBrlMoney("1.234,567")).toBeNull();
    expect(parseBrlMoney("-10,00")).toBeNull();
    expect(parseBrlMoney("99999999999999999,99")).toBeNull();
  });
});
