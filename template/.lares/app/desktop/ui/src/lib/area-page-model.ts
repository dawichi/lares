/**
 * What an approved area page shows (v0.5.0, spec/views.md "Area pages"): the blocks of a tab's page, read from the
 * page file the tab names in `pages:`. Pure, so it is unit-tested (test/area-page-model.test.ts).
 */
import { type AreaTab, composePage, type PageBlock, readPageFile, type VaultPath } from "@lares/core";
import { withoutLeadingTitle } from "./vault-links.ts";

/**
 * The blocks of the tab's page, or `undefined` when the tab has no page the dashboard may show: no `pages:` entry,
 * the Data tab, a file that is not in the files the dashboard read, or one core refuses (`readPageFile`: marked
 * private or restricted, in a hidden folder, frontmatter that is invalid or never closed, or not at
 * `areas/<area>/pages/<file>.md`). The caller then shows the tab as it always did. Fail closed: a refused page's
 * text is never parsed here. The page's frontmatter is never shown, and its leading `# Title` is dropped as the area
 * page owns the title.
 */
export function areaPageBlocks(tab: AreaTab, files: ReadonlyMap<VaultPath, string>): PageBlock[] | undefined {
  const page = tab.page;
  if (page === undefined || tab.kind === "data" || !page.path.endsWith(`/pages/${page.file}`)) return undefined;
  const text = files.get(page.path);
  if (text === undefined) return undefined;
  const read = readPageFile(page.path, text);
  return read.ok ? composePage(withoutLeadingTitle(read.body), tab.views) : undefined;
}

/**
 * The file a tab's Markdown text belongs to, which its relative links are resolved from: the page file when the tab
 * shows a composed page, else the area's `status.md`. The status note shown beside a page keeps `status.md`.
 */
export function pageLinkBase(
  tab: Pick<AreaTab, "page"> | undefined,
  blocks: readonly PageBlock[] | undefined,
  statusPath: string,
): string {
  return blocks !== undefined && tab?.page !== undefined ? tab.page.path : statusPath;
}

/** A dashboard route as the sidebar actions take it: the address without the leading `#/`. */
export function routeParam(address: string): string {
  return address.replace(/^#\/?/, "");
}
