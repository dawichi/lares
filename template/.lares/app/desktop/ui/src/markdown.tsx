/**
 * A safe Markdown subset rendered to React elements (spec/ui.md, Markdown text): headings, paragraphs, lists
 * (with task boxes), tables, code, emphasis and links. Raw HTML is never rendered: everything is text content, so
 * nothing in a note can run or load anything. A link to another vault page opens inside the dashboard
 * (lib/vault-links.ts). An https link (written as a link, as `<https://…>` or bare) is a chip that opens the
 * system browser (components/LinkChip.tsx, ADR 0020). In the desktop app, a link to a local PDF or
 * image file is a chip that opens it with the system's viewer (components/LocalDocumentChip.tsx). Any other link
 * is shown as its text only, never with its raw target.
 */
import { externalLink } from "@lares/core";
import Check from "lucide-react/icons/check";
import { createContext, type ReactNode, useContext } from "react";
import { LinkChip } from "./components/LinkChip.tsx";
import { LocalDocumentChip } from "./components/LocalDocumentChip.tsx";
import { documentFileName } from "./lib/local-documents.ts";
import { type Block, parseBlocks } from "./lib/markdown-blocks.ts";
import { isCompactCell } from "./lib/markdown-table.ts";
import { cn } from "./lib/utils.ts";

/**
 * Resolves a link target to a dashboard address, or null for plain text. `document` resolves a target to the vault
 * path of a local document the page links to, relative to the page's own file. It finds none in web mode, where the
 * dashboard lists no documents.
 */
export interface LinkResolver {
  (target: string): string | null;
  readonly document?: (target: string) => string | null;
}

const Links = createContext<LinkResolver>(() => null);

function InlineLink(props: { readonly text: string; readonly target: string; readonly k: string }) {
  const resolve = useContext(Links);
  const external = externalLink(props.target);
  if (external !== null) {
    // The chip always shows the real destination; the author's words stay in front of it.
    const own = props.text !== props.target && props.text !== external.label;
    return (
      <>
        {own && <span>{inline(props.text, props.k)} </span>}
        <LinkChip link={external} />
      </>
    );
  }
  const to = resolve(props.target);
  const document = to === null ? (resolve.document?.(props.target) ?? null) : null;
  if (document !== null) {
    const own = props.text !== props.target && props.text !== documentFileName(document);
    return (
      <>
        {own && <span>{inline(props.text, props.k)} </span>}
        <LocalDocumentChip path={document} />
      </>
    );
  }
  return to === null ? (
    <span>{inline(props.text, props.k)}</span>
  ) : (
    <a href={to} className="font-medium text-primary underline-offset-4 hover:underline">
      {inline(props.text, props.k)}
    </a>
  );
}

/** A bare URL ends before whitespace or brackets; trailing sentence punctuation is not part of it. */
const BARE_URL_END = /[.,;:!?'"]+$/;

/** Inline: `code`, **strong**, *em* / _em_, [text](target), <https://…> and bare https://… URLs. */
export function inline(text: string, key = ""): ReactNode[] {
  const out: ReactNode[] = [];
  const pattern =
    /`([^`]+)`|\*\*([^*]+)\*\*|<(https:\/\/[^\s<>]+)>|(https:\/\/[^\s<>()[\]`]+)|\*([^*]+)\*|_([^_]+)_|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  let n = 0;
  for (let m = pattern.exec(text); m !== null; m = pattern.exec(text)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${n++}`;
    if (m[1] !== undefined)
      out.push(
        <code key={k} className="rounded bg-muted px-1 py-px font-mono text-[0.8em]">
          {m[1]}
        </code>,
      );
    else if (m[2] !== undefined) out.push(<strong key={k}>{m[2]}</strong>);
    else if (m[3] !== undefined) out.push(<InlineLink key={k} k={k} text={m[3]} target={m[3]} />);
    else if (m[4] !== undefined) {
      const url = m[4].replace(BARE_URL_END, "");
      out.push(<InlineLink key={k} k={k} text={url} target={url} />);
      last = m.index + url.length;
      continue;
    } else if (m[5] !== undefined || m[6] !== undefined) out.push(<em key={k}>{m[5] ?? m[6]}</em>);
    else if (m[7] !== undefined && m[8] !== undefined) out.push(<InlineLink key={k} k={k} text={m[7]} target={m[8]} />);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function ListItem(props: { readonly text: string; readonly k: string }) {
  const task = /^\[([ xX])\]\s+(.*)$/.exec(props.text);
  if (task === null) return <li>{inline(props.text, props.k)}</li>;
  const done = task[1] !== " ";
  return (
    <li className="flex list-none items-start gap-2 -ml-5">
      <span
        role="img"
        aria-label={done ? "done" : "not done"}
        className={cn(
          "mt-1 flex size-3.5 shrink-0 items-center justify-center rounded-sm border",
          done ? "border-primary bg-primary text-primary-foreground" : "border-input",
        )}
      >
        {done && <Check aria-hidden="true" size={10} strokeWidth={3} />}
      </span>
      <span className={done ? "text-muted-foreground line-through" : ""}>{inline(task[2] ?? "", props.k)}</span>
    </li>
  );
}

/**
 * Prose keeps one reading measure (72 characters of the note's own text size, `--md-measure`, registered in
 * styles.css so a larger heading doesn't widen it), and a word longer than the line breaks instead of widening the
 * page. Tables and code are not prose: they take the room they need, up to the width available.
 */
const PROSE = "max-w-(--md-measure) wrap-anywhere";

/** A short cell (a date, a file name) stays on one line; a long one (a description) is the one that wraps. */
function cellClass(base: string, cell: string): string {
  return cn(base, isCompactCell(cell) ? "whitespace-nowrap" : "min-w-[18ch] wrap-break-word");
}

const HEAD_CELL = "px-3 py-2 text-left text-xs font-medium text-muted-foreground";
const BODY_CELL = "px-3 py-2 align-top";

function renderBlock(block: Block, key: string): ReactNode {
  switch (block.kind) {
    case "heading": {
      // The page owns the h1; note headings start at h2 (A11Y: one h1 per page).
      const level = Math.min(6, block.level + 1);
      const Tag = `h${level}` as "h2";
      return (
        <Tag
          key={key}
          className={cn(
            PROSE,
            level === 2 ? "mt-4 text-lg font-semibold tracking-tight" : "mt-2 text-[0.9375rem] font-semibold",
          )}
        >
          {inline(block.text, key)}
        </Tag>
      );
    }
    case "list": {
      const Tag = block.ordered ? "ol" : "ul";
      return (
        <Tag key={key} className={cn(PROSE, "flex flex-col gap-1 pl-5", block.ordered ? "list-decimal" : "list-disc")}>
          {block.items.map((item, j) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static text, never reordered
            <ListItem key={j} text={item} k={`${key}-${j}`} />
          ))}
        </Tag>
      );
    }
    case "table": {
      const [head, ...rows] = block.rows;
      return (
        // A table is as wide as its content, between the prose measure and the room it has; beyond that it scrolls.
        <div
          key={key}
          className="min-w-[min(var(--md-measure),100%)] w-fit max-w-full self-start overflow-x-auto rounded-lg border"
        >
          <table className="w-full border-collapse text-sm">
            <thead className="bg-muted/50">
              <tr>
                {(head ?? []).map((cell, j) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: static text, never reordered
                  <th key={j} scope="col" className={cellClass(HEAD_CELL, cell)}>
                    {inline(cell.trim(), `${key}-h${j}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: static text, never reordered
                <tr key={r} className="border-t">
                  {row.map((cell, j) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: static text, never reordered
                    <td key={j} className={cellClass(BODY_CELL, cell)}>
                      {inline(cell.trim(), `${key}-${r}-${j}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case "pre":
      return (
        <pre key={key} className="max-w-full overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs">
          {block.text}
        </pre>
      );
    case "paragraph":
      return (
        <p key={key} className={PROSE}>
          {inline(block.text, key)}
        </p>
      );
  }
}

export function Markdown(props: { readonly text: string; readonly links?: LinkResolver }) {
  return (
    <Links.Provider value={props.links ?? (() => null)}>
      <div
        className="flex w-full min-w-0 max-w-full flex-col gap-3 leading-relaxed [--md-measure:72ch]"
        data-markdown=""
      >
        {parseBlocks(props.text).map((block, i) => renderBlock(block, `b${i}`))}
      </div>
    </Links.Provider>
  );
}
