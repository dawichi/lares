/**
 * A safe Markdown subset rendered to React elements (spec/ui.md, Markdown text): headings, paragraphs, lists
 * (with task boxes), tables, block quotes, code, emphasis, strike and links. Raw HTML is never rendered: everything
 * is text content, so nothing in a note can run or load anything. A link to another vault page opens inside the dashboard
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
import { type Inline, type InlineOptions, parseInline } from "./lib/markdown-inline.ts";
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

function InlineLink(props: { readonly text: string; readonly target: string; readonly children: ReactNode }) {
  const resolve = useContext(Links);
  const external = externalLink(props.target);
  if (external !== null) {
    // The chip always shows the real destination; the author's words stay in front of it.
    const own = props.text !== props.target && props.text !== external.label;
    return (
      <>
        {own && <span>{props.children} </span>}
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
        {own && <span>{props.children} </span>}
        <LocalDocumentChip path={document} />
      </>
    );
  }
  return to === null ? (
    <span>{props.children}</span>
  ) : (
    <a href={to} className="font-medium text-primary underline-offset-4 hover:underline">
      {props.children}
    </a>
  );
}

function renderNode(node: Inline, k: string): ReactNode {
  switch (node.kind) {
    case "text":
      return node.text;
    case "code":
      return (
        // Styled by `.md-code` in styles.css (an accent colour and a tinted background, both themes), and by nothing
        // else: a fenced block is a <pre> with its own classes, and a chip never holds a <code>.
        <code key={k} className="md-code">
          {node.text}
        </code>
      );
    case "strong":
      return <strong key={k}>{renderInline(node.children, k)}</strong>;
    case "em":
      return <em key={k}>{renderInline(node.children, k)}</em>;
    case "del":
      return (
        <del key={k} className="text-muted-foreground">
          {renderInline(node.children, k)}
        </del>
      );
    case "link":
      return (
        <InlineLink key={k} text={node.text} target={node.target}>
          {renderInline(node.children, k)}
        </InlineLink>
      );
    case "url":
      return (
        <InlineLink key={k} text={node.url} target={node.url}>
          {node.url}
        </InlineLink>
      );
  }
}

function renderInline(nodes: readonly Inline[], key: string): ReactNode[] {
  return nodes.map((node, n) => renderNode(node, `${key}-${n}`));
}

/**
 * Inline: `code`, **strong**, *em* / _em_, ~~strike~~, [text](target), <https://…> and bare https://… URLs, nested
 * as lib/markdown-inline.ts reads them. With `links: false` (inside a button or a link) no link is drawn.
 */
export function inline(text: string, key = "", options?: InlineOptions): ReactNode[] {
  return renderInline(parseInline(text, options), key);
}

const NO_LINKS: LinkResolver = () => null;

/**
 * Inline Markdown as a run of text, for a value outside a Markdown page: a registry's cell in a table or a sheet.
 * `links` resolve relative to the file the text comes from; with `plain` no link is drawn, for a cell that sits
 * inside a button.
 */
export function InlineText(props: { readonly text: string; readonly links?: LinkResolver; readonly plain?: boolean }) {
  return (
    <Links.Provider value={props.links ?? NO_LINKS}>
      {inline(props.text, "t", props.plain === true ? { links: false } : undefined)}
    </Links.Provider>
  );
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

/** Whether a quotation holds a table or code, at any depth: blocks that are not prose. */
function holdsWide(blocks: readonly Block[]): boolean {
  return blocks.some((b) => b.kind === "table" || b.kind === "pre" || (b.kind === "quote" && holdsWide(b.blocks)));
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
      const items = block.items.map((item, j) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static text, never reordered
        <ListItem key={j} text={item} k={`${key}-${j}`} />
      ));
      return block.ordered ? (
        // `start` is the number the list is typed with: a list that begins at 3 shows 3.
        <ol key={key} start={block.start} className={cn(PROSE, "flex list-decimal flex-col gap-1 pl-5")}>
          {items}
        </ol>
      ) : (
        <ul key={key} className={cn(PROSE, "flex list-disc flex-col gap-1 pl-5")}>
          {items}
        </ul>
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
    case "quote":
      return (
        // A quotation keeps the reading measure; one that holds a table or code takes the room they need, and its
        // own paragraphs and lists keep the measure.
        <blockquote
          key={key}
          className={cn(
            holdsWide(block.blocks) ? "max-w-full" : PROSE,
            "flex min-w-0 flex-col gap-2 border-l-2 pl-4 text-muted-foreground",
          )}
        >
          {block.blocks.map((inner, j) => renderBlock(inner, `${key}-${j}`))}
        </blockquote>
      );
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
