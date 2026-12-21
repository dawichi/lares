/**
 * How a Markdown table cell may wrap (markdown.tsx). A short cell, such as a date, a file name or a brief phrase,
 * stays on one line: a date would otherwise break at its hyphens and a path at its slashes when the table is
 * squeezed. A long cell, such as a description, is the one that wraps, and the table scrolls sideways in its
 * wrapper once even that is not enough.
 */

/** The longest visible text, in characters, that a cell keeps on one line. */
export const COMPACT_CELL_MAX = 32;

/** The text a reader sees for a cell: emphasis and code marks are dropped, a link keeps only its words. */
export function visibleCellText(cell: string): string {
  return cell
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1")
    .replace(/[`*_]/g, "")
    .trim();
}

/** True when the cell is short enough to stay on one line. An empty cell counts as short. */
export function isCompactCell(cell: string): boolean {
  return [...visibleCellText(cell)].length <= COMPACT_CELL_MAX;
}
