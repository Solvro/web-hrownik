import { describe, expect, it } from "vitest";

import { formatMoney, formatMoneyInput, parseMoney } from "@/lib/budgets/money";

describe("parseMoney", () => {
  it.each([
    ["0", 0],
    ["5", 500],
    ["1234", 123_400],
    ["1 234,56", 123_456],
    ["1\u00A0234,56", 123_456],
    ["1234.56", 123_456],
    ["1234,5", 123_450],
    ["  20 zł ", 2000],
    ["20 PLN", 2000],
    ["0,07", 7],
    ["999 999 999,99", 99_999_999_999],
  ])("reads %j as %i grosze", (input, expected) => {
    expect(parseMoney(input)).toBe(expected);
  });

  it.each([
    "",
    "abc",
    "-5",
    "1,234,56",
    "1,234",
    "12 34",
    "1 2345,00",
    "1.000,00",
    "5,",
    ",5",
    "1e3",
    "1 000 000 000,00",
    "0x10",
  ])("rejects %j", (input) => {
    expect(parseMoney(input)).toBeNull();
  });

  it("never goes through floats", () => {
    // 0.1 + 0.2 style traps: 1,15 * 100 is 114.99999999999999 as a float.
    expect(parseMoney("1,15")).toBe(115);
    expect(parseMoney("4,35")).toBe(435);
    expect(parseMoney("8,2")).toBe(820);
  });
});

describe("formatMoney", () => {
  it.each([
    [0, "0,00\u00A0zł"],
    [7, "0,07\u00A0zł"],
    [123_456, "1\u00A0234,56\u00A0zł"],
    [100_000_000, "1\u00A0000\u00A0000,00\u00A0zł"],
    [-250, "−2,50\u00A0zł"],
  ])("shows %i as %j", (grosze, text) => {
    expect(formatMoney(grosze)).toBe(text);
  });

  it("round-trips through the amount field", () => {
    for (const grosze of [1, 99, 100, 123_456, 99_999_999_999]) {
      expect(parseMoney(formatMoneyInput(grosze))).toBe(grosze);
      expect(parseMoney(formatMoney(grosze))).toBe(grosze);
    }
  });
});
