import type { VaultPath } from "./vault-path.ts";

/**
 * The catalog of data-issue codes. Single source of truth: fixtures, docs and the dashboard
 * refer to these codes. Codes are stable; never rename or reuse one.
 */
export const ISSUE_CODES = {
  "frontmatter.invalid-yaml":
    "Frontmatter is not valid YAML, is never closed, or has a malformed --- edge (the file is then treated as possibly private)",
  "frontmatter.not-mapping": "Frontmatter is valid YAML but not a key/value mapping",
  "file.unreadable":
    "A vault file cannot be read: not UTF-8 text, over the 20 MB limit, or gone or unreadable when read (only that file is skipped)",
  "note.unknown-type": "`type:` names no schema",
  "note.schema-violation": "A typed note fails its JSON Schema",
  "registry.unknown-schema": "`schema:` names no registry schema",
  "registry.missing-core": "A core registry is missing or has lost its type or schema",
  "registry.orphan-row": "A record appears after the registry table ended",
  "registry.archive-ready": "Closed records are ready to archive",
  "registry.duplicate-id": "A registry ID is already in use",
  "registry.no-table": "A registry file has no table",
  "registry.duplicate-column": "Two registry columns have the same header name",
  "registry.missing-column": "A required column is absent (the rows are then not validated)",
  "registry.row-invalid": "A row fails its schema (type, enum, format, pattern)",
  "csv.malformed": "The CSV cannot be parsed (the dataset is then not validated)",
  "csv.ragged-row": "A record has a different field count than the header (only that record is skipped)",
  "csv.duplicate-column": "Two CSV header fields have the same name",
  "dataset.missing-file":
    "A declared dataset's CSV file does not exist, and its descriptor doesn't mark it `lares:optional`",
  "dataset.header-mismatch":
    "The CSV header lacks a required field's column or has an undeclared one (the rows are then not validated)",
  "dataset.missing-column":
    "The CSV header lacks an optional field's column (warning: the field reads as empty in every row)",
  "dataset.type-mismatch": "A value cannot be read as its field type",
  "dataset.constraint-violation": "A value breaks a constraint (required, enum, pattern, min/max, length, unique)",
  "dataset.duplicate-primary-key": "A primary key repeats (reported on the later row)",
  "dataset.foreign-key-violation": "A foreign key references no row in its target dataset",
  "schema.invalid": "A schema or dataset descriptor file is itself invalid",
  "schema.unknown-module":
    "A namespaced schema (`<module>.<name>`) belongs to no installed module (vaults with a manifest only)",
  "schema.reserved-name":
    "A vault schema uses a name reserved by core (spec/contract.md) but is not core's own file (not in upstream.lock)",
  "schema.undeclared-dependency":
    "A foreign key references another module's dataset, but the referencing module's module.yaml does not list that module in `depends`",
  "framework.manifest-missing": "The vault has no .lares/manifest.yaml (warning)",
  "framework.manifest-invalid": "The manifest is not valid YAML or breaks its framework schema",
  "framework.module-invalid":
    "A module.yaml is not valid YAML, breaks its framework schema, or names a different folder",
  "framework.module-mismatch":
    "manifest.yaml and .lares/modules/ disagree: a module listed but not installed, installed but not listed, or a different version",
  "framework.module-incompatible": "A module's `lares` range does not include the vault's Lares version",
  "view.invalid":
    "A dashboard view file is not valid YAML, breaks view.schema.json, or uses a forbidden chart key (url, href, loader, data, datasets)",
  "view.unknown-source": "A dashboard view's source dataset or registry does not exist",
  "view.unknown-field": "A table, stat or board view names a field its source doesn't have",
  "link.invalid":
    "A `lares:links` value is not a space-separated list of `<dataset>:<key>`, or its dataset has no single-field primary key",
  "link.unknown-dataset": "A `lares:links` reference names a dataset that does not exist",
  "link.unknown-row": "A `lares:links` reference names a row its dataset does not have",
  "ledger.transfer-mismatch":
    "finance-ledger: a transfer's pair doesn't point back, has the same sign, or (in one currency) a different amount",
  "ledger.unreconciled":
    "finance-ledger: a statement checkpoint differs from the previous one plus the transactions between them",
  "ledger.period-far":
    "finance-ledger: a transaction's period is more than 12 months from its date, usually a typo (warning)",
  "ledger.holder-shares": "finance-ledger: the holder shares of an account don't add up to 1",
  "ledger.shared-self": "finance-ledger: a shared-balance row has the same person as creditor and debtor",
  "ledger.budget-parent":
    "finance-ledger: a budget's parent is itself, has a parent of its own, or has another currency or kind",
  "ledger.budget-income": "finance-ledger: an income category belongs to a budget; budgets count expenses only",
  "ledger.budget-limit":
    "finance-ledger: a budget has no limit, so it isn't shown, or is `excluded` and has one, which is ignored (warning)",
  "ledger.limit-currency": "finance-ledger: a category has a monthly_limit but no currency",
  "framework.area-order-unknown":
    "`dashboard.area_order` names an area that does not exist (warning: the name is skipped)",
  "framework.area-order-duplicate":
    "`dashboard.area_order` lists an area more than once (warning: the first place wins)",
  "framework.sidebar-unknown-route":
    "`dashboard.sidebar` pins an area, tab, view or route that does not exist, or Budget without finance-ledger (warning: the entry is skipped)",
  "framework.sidebar-duplicate":
    "`dashboard.sidebar` lists a page, area or route more than once, or two groups share one page address (warning: the first place wins; the second group only opens and closes)",
  "framework.view-order-unknown-tab":
    "`view_order` in an area's status.md names a tab the area page does not have (warning: its list is skipped)",
  "framework.view-order-unknown-view":
    "`view_order` in an area's status.md names a view that does not exist (warning: the name is skipped)",
  "framework.view-order-misplaced-view":
    "`view_order` in an area's status.md names a view placed on another tab, area or page (warning: the name is skipped)",
  "framework.view-order-duplicate":
    "`view_order` in an area's status.md lists a tab or a view more than once (warning: the first place wins)",
  "framework.page-invalid":
    "`pages` in an area's status.md names a reserved tab (Data), a label over 40 characters, or a tab, address or file used by an earlier entry (warning: the entry is skipped)",
  "framework.page-missing":
    "`pages` in an area's status.md names a file that is not in the vault (warning: the tab shows its views as usual)",
  "framework.page-withheld":
    "`pages` in an area's status.md names a page the dashboard does not show: it is marked private or restricted, is in a hidden folder, or its frontmatter cannot be read (warning: the tab shows its views as usual; nothing of the page is read or reported)",
  "framework.page-block-invalid":
    "A `lares-view` block in an area page cannot be used as written: never closed, bad columns, a bad or surplus name, or no name (warning: that part is skipped)",
  "framework.page-view-unknown":
    "A `lares-view` block in an area page names a view that does not exist (warning: the name is skipped)",
  "framework.page-view-misplaced":
    "A `lares-view` block in an area page names a view placed on another tab, area or page (warning: the name is skipped)",
  "framework.page-view-duplicate":
    "A `lares-view` block in an area page places the same view more than once (warning: the first place wins)",
  "status.untyped":
    "An area's status.md has no frontmatter or no `type:` (warning: the area is listed, but its status is not read)",
  "status.accumulated-history":
    "An area's status.md reads like a log: many dated entries, with a long page or struck-through and superseded lines (warning, a hint: keep the current state there and move dated entries to history.md; nothing is moved automatically)",
  "framework.module-provides-missing": "A module lists a type, registry or dataset in `provides` that is not installed",
} as const;

export type IssueCode = keyof typeof ISSUE_CODES;

export type IssueSeverity = "error" | "warning";

export interface DataIssue {
  readonly code: IssueCode;
  readonly severity: IssueSeverity;
  /** File the issue is about, vault-relative. */
  readonly path: VaultPath;
  /** 1-based line in the file (for a CSV record, the line where it starts). */
  readonly line?: number;
  /** Column, field or property the issue is about, when there is one. */
  readonly field?: string;
  /** Human-readable explanation. Never contains secret values from the vault beyond the offending cell. */
  readonly message: string;
}

export function issue(
  code: IssueCode,
  path: VaultPath,
  message: string,
  location: { line?: number | undefined; field?: string | undefined } = {},
  severity: IssueSeverity = "error",
): DataIssue {
  return {
    code,
    severity,
    path,
    message,
    ...(location.line !== undefined ? { line: location.line } : {}),
    ...(location.field !== undefined ? { field: location.field } : {}),
  };
}
