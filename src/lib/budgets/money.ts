/** Money is PLN in whole grosze (an integer), never a float. */

export const MAX_GROSZE = 99_999_999_999;

const NBSP = "\u00A0";

const amountPattern =
  /^(\d{1,3}(?:[\u0020\u00A0\u202F]\d{3})+|\d+)(?:[,.](\d{1,2}))?$/u;

/**
 * Reads a Polish amount such as "1 234,56", "1234.5" or "20 zł" and returns
 * grosze, or null when it isn't an amount (negative numbers included).
 */
export function parseMoney(input: string): number | null {
  const text = input.trim().replace(/\s*(?:zł|zl|pln)$/iu, "");
  const match = amountPattern.exec(text);
  if (match === null) {
    return null;
  }
  const whole = match[1].replaceAll(/[\u0020\u00A0\u202F]/gu, "");
  const fraction = (match.at(2) ?? "").padEnd(2, "0");
  if (whole.length > 9) {
    return null;
  }
  const grosze = Number(whole) * 100 + Number(fraction);
  return grosze > MAX_GROSZE ? null : grosze;
}

function groupThousands(digits: string): string {
  return digits.replaceAll(/\B(?=(?:\d{3})+(?!\d))/gu, NBSP);
}

/** "1 234,56 zł", for reading. */
export function formatMoney(grosze: number): string {
  const sign = grosze < 0 ? "−" : "";
  const absolute = Math.abs(grosze);
  const whole = String(Math.floor(absolute / 100));
  const fraction = String(absolute % 100).padStart(2, "0");
  return `${sign}${groupThousands(whole)},${fraction}${NBSP}zł`;
}

/** "1234,56", what an amount field is filled with when editing. */
export function formatMoneyInput(grosze: number): string {
  const whole = String(Math.floor(grosze / 100));
  const fraction = String(grosze % 100).padStart(2, "0");
  return `${whole},${fraction}`;
}
