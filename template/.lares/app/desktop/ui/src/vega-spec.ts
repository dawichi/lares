/**
 * The page's check of what the compile worker returns (LARES-042): plain JSON shaped like a Vega spec, with
 * no data loading or links, within size limits. Only then are the rows attached to the named data source.
 */
import type { ChartRow } from "@lares/core";

export const DATA_NAME = "lares_rows";
const MAX_NODES = 100_000;
const MAX_DEPTH = 64;
const FORBIDDEN = new Set(["url", "href", "loader", "__proto__", "constructor", "prototype"]);

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** Checks that a value is plain JSON (no functions, symbols, class instances or cycles) without forbidden keys. */
export function checkPlainJson(value: unknown): string | null {
  let nodes = 0;
  const walk = (v: unknown, depth: number, at: string): string | null => {
    if (++nodes > MAX_NODES) return "too large";
    if (depth > MAX_DEPTH) return `${at}: too deep`;
    if (v === null || typeof v === "string" || typeof v === "boolean") return null;
    if (typeof v === "number") return Number.isFinite(v) ? null : `${at}: not a finite number`;
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) {
        const problem = walk(v[i], depth + 1, `${at}/${i}`);
        if (problem !== null) return problem;
      }
      return null;
    }
    if (typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
      for (const key of Object.keys(v)) {
        if (FORBIDDEN.has(key)) return `${at}/${key}: not allowed`;
        const problem = walk((v as Record<string, unknown>)[key], depth + 1, `${at}/${key}`);
        if (problem !== null) return problem;
      }
      return null;
    }
    return `${at}: not plain JSON`;
  };
  return walk(value, 0, "");
}

/** Validates the worker's output and attaches the rows; throws with a reason when it isn't acceptable. */
export function vegaWithRows(value: unknown, rows: readonly ChartRow[]): Record<string, Json> {
  const problem = checkPlainJson(value);
  if (problem !== null) throw new Error(`The compiled chart was refused: ${problem}`);
  const spec = value as Record<string, Json>;
  if (typeof spec !== "object" || spec === null || Array.isArray(spec))
    throw new Error("The compiled chart is not an object");
  if (!Array.isArray(spec["marks"])) throw new Error("The compiled chart has no marks");
  const data = spec["data"];
  if (!Array.isArray(data)) throw new Error("The compiled chart has no data list");
  const source = data.find((d) => typeof d === "object" && d !== null && !Array.isArray(d) && d["name"] === DATA_NAME);
  if (source === undefined || Array.isArray(source) || source === null || typeof source !== "object") {
    throw new Error(`The compiled chart has no "${DATA_NAME}" data source`);
  }
  const values = JSON.parse(JSON.stringify(rows)) as Json[];
  return { ...spec, data: data.map((d) => (d === source ? { ...source, values } : d)) };
}
