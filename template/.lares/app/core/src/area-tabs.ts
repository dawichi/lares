/**
 * Area page tabs (LARES-064, ADR 0019). Defaults come from what the area has: Overview (its status note and the
 * views placed without a tab), one tab per tab label named by its views' placements, and Data when the area has
 * datasets or registries under its folder. `tabs:` in the area's status.md frontmatter declares the order and
 * labels; a declared tab with no views stays (it shows an empty state). `view_order:` (v0.4.7) orders the views
 * inside a tab; it never moves, hides or adds a view. `pages:` (v0.5.0) opts a tab into an approved page: a Markdown
 * file under `areas/<area>/pages/` that composes the tab (area-pages.ts). Pure.
 */
import { type DataIssue, issue } from "./issues.ts";
import type { VaultSnapshot } from "./snapshot.ts";
import type { VaultPath } from "./vault-path.ts";
import type { ViewRecord } from "./views.ts";

/** The page file behind a tab (`pages:` in status.md), present only when the file is in the vault. */
export interface AreaTabPage {
  /** The file name as declared (`budget.md`). */
  readonly file: string;
  /** Vault-relative path: `areas/<area>/pages/<file>`. */
  readonly path: VaultPath;
}

export interface AreaTab {
  /** The route segment: the label in lowercase words with dashes (`overview`, `costs`, `data`). */
  readonly slug: string;
  readonly label: string;
  readonly kind: "overview" | "views" | "data";
  readonly views: readonly ViewRecord[];
  /** Data tab: the area's tables. */
  readonly tables: readonly { readonly kind: "registry" | "dataset"; readonly name: string; readonly path: string }[];
  /** Overview or a declared tab with an approved page (v0.5.0). Absent for the data tab and for every legacy tab. */
  readonly page?: AreaTabPage;
}

export const OVERVIEW = "Overview";
export const DATA = "Data";

/** The slug of a label whose letters and digits are all Latin: lowercase ASCII words with dashes (`Costs` is `costs`). */
function latinSlug(label: string): string {
  return label
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** A letter or digit the Latin slug drops: one that stays outside `a-z0-9` once accents are split off. */
const DROPPED_TEXT = /[\p{L}\p{N}]/u;
/** A symbol such as an emoji, which only names a tab when the label has nothing else. */
const SYMBOL = /\p{S}/u;
/** The longest Latin part kept in front of the hash of a non-Latin label. */
const SLUG_PREFIX_MAX = 40;

/**
 * 40 bits of a 64-bit FNV-1a hash over the code points of `text`, as 8 base-36 digits. Pure and the same in every
 * JavaScript runtime: an address must not change between the desktop, the browser and the CLI.
 */
function shortHash(text: string): string {
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  let hash = 0xcbf29ce484222325n;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    // Three bytes per code point: every code point fits in 21 bits.
    for (const byte of [code >> 16, (code >> 8) & 0xff, code & 0xff]) {
      hash = ((hash ^ BigInt(byte)) * prime) & mask;
    }
  }
  return (hash & 0xffffffffffn).toString(36).padStart(8, "0");
}

/**
 * The route segment of a tab label. A label written in Latin letters keeps the address it always had: lowercase
 * ASCII words with dashes, accents dropped (`Costs & Fees` is `costs-fees`, `Café` is `cafe`). A label with any other
 * letter or digit (`Идеи`, `日本`, `Ideas Идеи`, `Straße`), or one made only of symbols such as an emoji, would lose
 * that text, so its address is its Latin part (or `tab`), an underscore and a short hash of the label with letter
 * case and punctuation runs folded (`Идеи` is `tab_` and 8 characters). The underscore never appears in a Latin
 * address, so the two forms cannot meet; labels with no text at all (`---`) are `tab`. Always `[a-z0-9_-]`, at most
 * 49 characters for a new-form address.
 */
export function tabSlug(label: string): string {
  const latin = latinSlug(label);
  // The same steps as the Latin slug, so that exactly the letters and digits it drops are seen here.
  const rest = label
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[a-z0-9]/g, "");
  if (!DROPPED_TEXT.test(rest) && (latin !== "" || !SYMBOL.test(rest))) return latin || "tab";
  const key = label
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\p{S}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  const prefix = latin.slice(0, SLUG_PREFIX_MAX).replace(/-+$/, "") || "tab";
  return `${prefix}_${shortHash(key)}`;
}

/** The folder of an area's pages, under the area folder. */
export const PAGES_DIR = "pages";
/** A page file name: one safe segment ending in `.md` (no folders, dots, spaces or leading dash). */
export const PAGE_FILE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}\.md$/;

/** One valid `pages:` entry: the tab label as written, its slug and the file name. */
export interface PageDeclaration {
  readonly key: string;
  readonly slug: string;
  readonly file: string;
}

export interface PagesReading {
  readonly pages: readonly PageDeclaration[];
  /** What the schema cannot see: a reserved, too long or repeated tab, or a file two tabs share (every one is a warning). */
  readonly problems: readonly { readonly key: string; readonly message: string }[];
}

/** The longest tab label: the status schema's limit for `tabs`, `pages`, `view_order` and a view's `placement.tab`. */
export const TAB_LABEL_MAX = 40;

/** Two labels the owner wrote the same way (letter case, spacing and accents apart). */
export function sameLabel(a: string, b: string): boolean {
  const norm = (s: string) => s.normalize("NFKC").trim().toLowerCase();
  return norm(a) === norm(b);
}

/**
 * The `pages` of a status note's frontmatter, leniently: a value that is not a mapping gives nothing, and an entry
 * whose value is not a safe `*.md` file name is skipped (the schema reports it). Data is built in and reserved: it
 * never takes a page. An entry is also skipped, with a warning that names the tabs, when its label is longer than
 * the schema's 40 characters, when it opens the same tab as an earlier entry (`Budget` and `budget`, or labels that
 * share one address) or when it names a file an earlier entry already uses (file names compare in any letter case,
 * as a folder on a case-insensitive disk would).
 */
export function readPages(frontmatter: Readonly<Record<string, unknown>> | undefined): PagesReading {
  const raw = frontmatter?.["pages"];
  const pages: PageDeclaration[] = [];
  const problems: { key: string; message: string }[] = [];
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return { pages, problems };
  const bySlug = new Map<string, PageDeclaration>();
  const byFile = new Map<string, PageDeclaration>();
  for (const [key, file] of Object.entries(raw)) {
    if (key === "" || typeof file !== "string" || !PAGE_FILE.test(file)) continue;
    const slug = tabSlug(key);
    const sameTab = bySlug.get(slug);
    const sameFile = byFile.get(file.toLowerCase());
    if (slug === tabSlug(DATA)) {
      problems.push({ key, message: `Tab "${key}" is built in and cannot take a page: the entry is skipped` });
    } else if ([...key].length > TAB_LABEL_MAX) {
      problems.push({
        key,
        message: `A tab label is at most ${TAB_LABEL_MAX} characters: the entry for a longer one is skipped`,
      });
    } else if (sameTab !== undefined) {
      problems.push({
        key,
        message: sameLabel(key, sameTab.key)
          ? `Tab "${key}" has more than one page: the first one is used`
          : `Tabs "${sameTab.key}" and "${key}" share one address (${slug}): the page of "${sameTab.key}" is used`,
      });
    } else if (sameFile !== undefined) {
      problems.push({
        key,
        message: `Tabs "${sameFile.key}" and "${key}" name the same file, ${file}: it stays with "${sameFile.key}" and the entry for "${key}" is skipped`,
      });
    } else {
      const declaration = { key, slug, file };
      bySlug.set(slug, declaration);
      byFile.set(file.toLowerCase(), declaration);
      pages.push(declaration);
    }
  }
  return { pages, problems };
}

/** The tab label a view sits on: its placement's tab, Overview when it has none. */
function tabOf(v: ViewRecord): string {
  const tab = typeof v.placement === "object" ? v.placement.tab : undefined;
  return tab === undefined || tabSlug(tab) === tabSlug(OVERVIEW) ? OVERVIEW : tab;
}

/** One `view_order` entry as written: the tab label, its slug and the view names in the written order. */
export interface ViewOrderEntry {
  readonly key: string;
  readonly slug: string;
  readonly names: readonly string[];
}

/**
 * The `view_order` of a status note's frontmatter, leniently: a value that is not a mapping gives nothing, a key
 * whose value is not a list is skipped, and anything in a list that is not a non-empty string is dropped (the
 * schema reports those). Keys and names keep their written order, repeats included.
 */
export function readViewOrder(frontmatter: Readonly<Record<string, unknown>> | undefined): ViewOrderEntry[] {
  const raw = frontmatter?.["view_order"];
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return [];
  const entries: ViewOrderEntry[] = [];
  for (const [key, value] of Object.entries(raw)) {
    if (key === "" || !Array.isArray(value)) continue;
    const names = (value as unknown[]).filter((n): n is string => typeof n === "string" && n !== "");
    entries.push({ key, slug: tabSlug(key), names });
  }
  return entries;
}

/**
 * The order that takes effect: per tab slug (Overview included, any letter case), the exact view names, each
 * once. A tab written twice (`Costs` and `costs`) counts at its first place.
 */
function effectiveViewOrder(entries: readonly ViewOrderEntry[]): Map<string, string[]> {
  const order = new Map<string, string[]>();
  for (const entry of entries) {
    if (!order.has(entry.slug)) order.set(entry.slug, [...new Set(entry.names)]);
  }
  return order;
}

/**
 * The view order an area declares in its status.md, by tab slug. A UI tells an explicitly ordered Overview with
 * `.has("overview")`. Empty when the area has no `view_order`.
 */
export function areaViewOrder(snapshot: VaultSnapshot, area: string): ReadonlyMap<string, readonly string[]> {
  const status = snapshot.notes.find((n) => n.path === `areas/${area}/status.md`);
  return effectiveViewOrder(readViewOrder(status?.frontmatter));
}

/**
 * The views of one tab: those named by `names` first, in that order, then the rest in their given order. A name
 * that is not among the views (unknown, or on another tab) or repeated is skipped: no view is dropped or doubled.
 */
function orderedViews(views: readonly ViewRecord[], names: readonly string[] | undefined): ViewRecord[] {
  if (names === undefined || names.length === 0 || views.length < 2) return [...views];
  const byName = new Map(views.map((v) => [v.name, v]));
  const first = new Set<ViewRecord>();
  const listed: ViewRecord[] = [];
  for (const name of names) {
    const view = byName.get(name);
    if (view !== undefined && !first.has(view)) {
      first.add(view);
      listed.push(view);
    }
  }
  return [...listed, ...views.filter((v) => !first.has(v))];
}

/** The vault's paths as a set, once per snapshot: `areaTabs` runs often (every page, menu and check). */
const FILE_SETS = new WeakMap<VaultSnapshot, ReadonlySet<string>>();
function filesOf(snapshot: VaultSnapshot): ReadonlySet<string> {
  let set = FILE_SETS.get(snapshot);
  if (set === undefined) {
    set = new Set<string>(snapshot.files);
    FILE_SETS.set(snapshot, set);
  }
  return set;
}

export function areaTabs(snapshot: VaultSnapshot, area: string): AreaTab[] {
  const views = snapshot.views
    .filter((v) => typeof v.placement === "object" && v.placement.area === area)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const prefix = `areas/${area}/`;
  const tables = [
    ...snapshot.registries
      .filter((r) => r.path.startsWith(prefix))
      .map((r) => ({ kind: "registry" as const, name: r.schema, path: r.path })),
    ...[...snapshot.datasets.values()]
      .filter((d) => d.path.startsWith(prefix))
      .map((d) => ({ kind: "dataset" as const, name: d.name, path: d.path })),
  ].sort((a, b) => (a.name < b.name ? -1 : 1));

  const status = snapshot.notes.find((n) => n.path === `${prefix}status.md`);
  const declared = Array.isArray(status?.frontmatter["tabs"])
    ? (status.frontmatter["tabs"] as unknown[]).filter((t): t is string => typeof t === "string")
    : [];
  const viewOrder = effectiveViewOrder(readViewOrder(status?.frontmatter));
  const labels: string[] = [];
  const add = (label: string) => {
    if (!labels.some((l) => tabSlug(l) === tabSlug(label))) labels.push(label);
  };
  for (const label of declared) add(label);
  add(OVERVIEW);
  for (const v of views) add(tabOf(v));
  // A tab that only has a page (text-only) exists as declared by `pages:`, after the tabs the views name.
  const pages = readPages(status?.frontmatter).pages;
  for (const p of pages) add(p.key);
  if (tables.length > 0) add(DATA);
  // Undeclared built-ins keep their usual places: Overview first, Data last.
  const ordered = labels;
  if (!declared.some((l) => tabSlug(l) === tabSlug(OVERVIEW))) {
    ordered.splice(
      ordered.findIndex((l) => tabSlug(l) === tabSlug(OVERVIEW)),
      1,
    );
    ordered.unshift(OVERVIEW);
  }
  if (tables.length > 0 && !declared.some((l) => tabSlug(l) === tabSlug(DATA))) {
    ordered.splice(
      ordered.findIndex((l) => tabSlug(l) === tabSlug(DATA)),
      1,
    );
    ordered.push(DATA);
  }
  const present = pages.length > 0 ? filesOf(snapshot) : new Set<string>();
  return ordered
    .filter((label) => tabSlug(label) !== tabSlug(DATA) || tables.length > 0)
    .map((label) => {
      const slug = tabSlug(label);
      const kind = slug === tabSlug(OVERVIEW) ? "overview" : slug === tabSlug(DATA) ? "data" : "views";
      const declaration = pages.find((p) => p.slug === slug);
      const path = declaration === undefined ? undefined : (`${prefix}${PAGES_DIR}/${declaration.file}` as VaultPath);
      return {
        slug,
        label,
        kind,
        ...(declaration !== undefined && path !== undefined && present.has(path)
          ? { page: { file: declaration.file, path } }
          : {}),
        views: orderedViews(
          views.filter((v) => tabSlug(tabOf(v)) === slug),
          viewOrder.get(slug),
        ),
        tables: kind === "data" ? tables : [],
      };
    });
}

const STATUS = /^areas\/([^/]+)\/status\.md$/;
const VIEW_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Warnings for `view_order` in the status notes, once the views are read (every one is a warning: the order that
 * can be applied is applied, the rest is skipped): a tab the area does not have, a tab written twice, a view
 * named twice in a tab, a name that is no view, and a view that is not on that tab of that area. A name that is
 * not a view-name slug is the schema's to report. Only areas that write `view_order` are looked at.
 */
export function viewOrderIssues(snapshot: VaultSnapshot): DataIssue[] {
  const issues: DataIssue[] = [];
  let byName: ReadonlyMap<string, ViewRecord> | undefined;
  for (const note of snapshot.notes) {
    const area = STATUS.exec(note.path)?.[1];
    if (area === undefined) continue;
    const entries = readViewOrder(note.frontmatter);
    if (entries.length === 0) continue;
    byName ??= new Map(snapshot.views.map((v) => [v.name, v]));
    const tabs = new Set(areaTabs(snapshot, area).map((t) => t.slug));
    const seenTabs = new Set<string>();
    const warn = (code: Parameters<typeof issue>[0], key: string, message: string) =>
      issues.push(issue(code, note.path as VaultPath, message, { field: `view_order.${key}` }, "warning"));
    for (const { key, slug, names } of entries) {
      if (seenTabs.has(slug)) {
        warn("framework.view-order-duplicate", key, `Tab "${key}" is listed more than once: the first list is used`);
        continue;
      }
      seenTabs.add(slug);
      if (!tabs.has(slug)) {
        warn("framework.view-order-unknown-tab", key, `Area "${area}" has no tab "${key}": its list is skipped`);
        continue;
      }
      const seenNames = new Set<string>();
      for (const name of names) {
        if (seenNames.has(name)) {
          warn("framework.view-order-duplicate", key, `View "${name}" is listed more than once under "${key}"`);
          continue;
        }
        seenNames.add(name);
        const view = byName.get(name);
        if (view === undefined) {
          if (VIEW_NAME.test(name)) {
            warn(
              "framework.view-order-unknown-view",
              key,
              `"${name}" matches no view (.lares/views/${name}.view.yaml)`,
            );
          }
        } else if (
          typeof view.placement !== "object" ||
          view.placement.area !== area ||
          tabSlug(tabOf(view)) !== slug
        ) {
          warn(
            "framework.view-order-misplaced-view",
            key,
            `View "${name}" is not placed on tab "${key}" of area "${area}": it is skipped`,
          );
        }
      }
    }
  }
  return issues;
}
