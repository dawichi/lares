/**
 * Links for text read from a row of a registry (spec/ui.md, Markdown text): resolved from the registry file's own
 * folder, with the vault's pages and the local documents the app lists. The resolver for a file is made once per
 * vault read.
 */
import { useMemo } from "react";
import { pathLinks } from "../lib/path-links.ts";
import { linkTargets } from "../lib/vault-model.ts";
import type { LinkResolver } from "../markdown.tsx";
import { useVault } from "../vault.tsx";

const NO_DOCUMENTS: ReadonlySet<string> = new Set();

export function useRowLinks(): (path: string) => LinkResolver {
  const { state } = useVault();
  const snapshot = state.kind === "ready" ? state.snapshot : null;
  const documents = state.kind === "ready" ? state.documents : NO_DOCUMENTS;
  return useMemo(() => {
    const targets = snapshot === null ? null : linkTargets(snapshot);
    const made = new Map<string, LinkResolver>();
    return (path: string) => {
      const known = made.get(path);
      if (known !== undefined) return known;
      const links =
        targets === null ? Object.assign(() => null, { document: () => null }) : pathLinks(path, targets, documents);
      made.set(path, links);
      return links;
    };
  }, [snapshot, documents]);
}
