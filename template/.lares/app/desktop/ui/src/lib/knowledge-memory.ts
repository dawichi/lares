/**
 * The last Knowledge search and filters, kept in memory only (never written anywhere), so going back from a note
 * returns to the same list, and so the global search can hand its query to the Knowledge page. Pure
 * (test/dashboard-search.test.ts).
 */
import type { KindFilter } from "./knowledge-model.ts";

export interface KnowledgeSearch {
  readonly query: string;
  readonly kind: KindFilter;
  readonly folder: string;
}

let remembered: KnowledgeSearch = { query: "", kind: "all", folder: "" };
const listeners = new Set<(search: KnowledgeSearch) => void>();

export function knowledgeSearch(): KnowledgeSearch {
  return remembered;
}

/** The Knowledge page keeps its own state here as the reader types. Nobody is told: the page already knows. */
export function rememberKnowledgeSearch(next: KnowledgeSearch): void {
  remembered = next;
}

/**
 * Carries a query from the global search to Knowledge: every kind and every folder, so all results show. A Knowledge
 * page that is already open is told, so it shows the query too.
 */
export function carryKnowledgeSearch(query: string): void {
  remembered = { query, kind: "all", folder: "" };
  for (const listener of listeners) listener(remembered);
}

/** The open Knowledge page listens for a carried query. Returns the function that stops listening. */
export function onKnowledgeCarry(listener: (search: KnowledgeSearch) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
