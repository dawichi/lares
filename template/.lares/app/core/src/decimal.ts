/**
 * Exact decimal handling for Table Schema `number` fields. Money is never a binary float in
 * core logic: values are kept as normalized decimal strings and compared digit by digit.
 * Supported syntax: optional sign, digits, optional fraction ("-12.50", ".5", "3."). No exponent,
 * NaN or infinity (documented restriction of the Lares subset).
 */
const DECIMAL = /^([+-])?(\d*)(?:\.(\d*))?$/;

export interface Decimal {
  readonly negative: boolean;
  /** Integer digits without leading zeros ("0" for zero). */
  readonly int: string;
  /** Fraction digits without trailing zeros (may be empty). */
  readonly frac: string;
}

export function parseDecimal(text: string): Decimal | null {
  const match = DECIMAL.exec(text);
  if (match === null) return null;
  const intRaw = match[2] ?? "";
  const fracRaw = match[3] ?? "";
  if (intRaw === "" && fracRaw === "") return null;
  const int = intRaw.replace(/^0+(?=\d)/, "") || "0";
  const frac = fracRaw.replace(/0+$/, "");
  const zero = int === "0" && frac === "";
  return { negative: match[1] === "-" && !zero, int, frac };
}

function compareMagnitude(a: Decimal, b: Decimal): number {
  if (a.int.length !== b.int.length) return a.int.length < b.int.length ? -1 : 1;
  if (a.int !== b.int) return a.int < b.int ? -1 : 1;
  const len = Math.max(a.frac.length, b.frac.length);
  const fa = a.frac.padEnd(len, "0");
  const fb = b.frac.padEnd(len, "0");
  return fa === fb ? 0 : fa < fb ? -1 : 1;
}

/** Returns -1, 0 or 1. */
export function compareDecimal(a: Decimal, b: Decimal): number {
  if (a.negative !== b.negative) return a.negative ? -1 : 1;
  const magnitude = compareMagnitude(a, b);
  // `0 - 0` keeps the result +0: a -0 would break Object.is-based equality for equal negative values.
  return a.negative ? 0 - magnitude : magnitude;
}

export function formatDecimal(value: Decimal): string {
  return `${value.negative ? "-" : ""}${value.int}${value.frac === "" ? "" : `.${value.frac}`}`;
}
