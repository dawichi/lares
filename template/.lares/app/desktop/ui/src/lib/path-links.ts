/**
 * The links of text that comes from one vault file (spec/ui.md, Markdown text): a relative target resolves from that
 * file's own folder, so a link in a registry row means what it means in the registry's own file, whichever page the
 * row is shown on. A link to a page the dashboard shows opens inside it, a link to a local PDF or image the app lists
 * is a document chip (desktop only: the listing is empty in web mode), anything else is its words only. Pure.
 */
import type { LinkResolver } from "../markdown.tsx";
import { resolveLocalDocument } from "./local-documents.ts";
import { type LinkTargets, resolveLink } from "./vault-links.ts";

export function pathLinks(from: string, targets: LinkTargets, documents: ReadonlySet<string>): LinkResolver {
  return Object.assign((target: string) => resolveLink(from, target, targets), {
    document: (target: string) => resolveLocalDocument(from, target, documents),
  });
}
