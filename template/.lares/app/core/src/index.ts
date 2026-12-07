/**
 * Lares core: pure parse, validate and snapshot functions.
 *
 * This package MUST stay runtime-agnostic (ADR 0007): no Bun, Node, DOM or
 * Tauri APIs. I/O is provided by the edges through ports.
 */

export { type CsvParseResult, type CsvRecord, type CsvTable, parseCsv, readCsvTable } from "./csv.ts";
export { type ParsedMarkdown, parseMarkdown } from "./frontmatter.ts";
export { type DataIssue, ISSUE_CODES, type IssueCode, type IssueSeverity, issue } from "./issues.ts";
export { type ParsedTable, parseFirstTable, splitTableLine, type TableRow } from "./registry-table.ts";
export { normalizeText } from "./text.ts";
export {
  type PathResult,
  type PathStyle,
  relativeToVault,
  toVaultPath,
  type VaultPath,
  vaultPath,
} from "./vault-path.ts";

/** Version of the core contract implementation. Bumped with repository releases. */
export const CORE_VERSION = "0.0.0";
