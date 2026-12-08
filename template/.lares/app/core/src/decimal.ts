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

/** The value times 10^places, as a BigInt (exact: `places` must cover the fraction). */
function scaled(value: Decimal, places: number): bigint {
  const digits = BigInt(`${value.int}${value.frac.padEnd(places, "0")}`);
  return value.negative ? -digits : digits;
}

function fromScaled(n: bigint, places: number): Decimal {
  const negative = n < 0n;
  const digits = (negative ? -n : n).toString().padStart(places + 1, "0");
  const int = digits.slice(0, digits.length - places).replace(/^0+(?=\d)/, "") || "0";
  const frac = digits.slice(digits.length - places).replace(/0+$/, "");
  return { negative: negative && !(int === "0" && frac === ""), int, frac };
}

export const ZERO: Decimal = { negative: false, int: "0", frac: "" };

/** Exact sum of decimals. */
export function sumDecimals(values: readonly Decimal[]): Decimal {
  const places = Math.max(0, ...values.map((v) => v.frac.length));
  return fromScaled(
    values.reduce((acc, v) => acc + scaled(v, places), 0n),
    places,
  );
}

export function negateDecimal(value: Decimal): Decimal {
  return value.int === "0" && value.frac === "" ? value : { ...value, negative: !value.negative };
}

/** `value / count`, rounded half away from zero to `places` decimals. */
export function divideDecimal(value: Decimal, count: number, places = 2): Decimal {
  if (!Number.isInteger(count) || count <= 0) throw new Error("divideDecimal: count must be a positive integer");
  const extra = Math.max(value.frac.length, places) + 1;
  const n = scaled(value, extra) / BigInt(count);
  const step = 10n ** BigInt(extra - places);
  const rounded = (n < 0n ? n - step / 2n : n + step / 2n) / step;
  return fromScaled(rounded, places);
}

/** A decimal with at least `places` fraction digits, for display ("12.5" → "12.50"). */
export function formatFixed(value: Decimal, places = 2): string {
  const frac = value.frac.padEnd(places, "0");
  return `${value.negative ? "-" : ""}${value.int}${frac === "" ? "" : `.${frac}`}`;
}
