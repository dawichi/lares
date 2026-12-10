/**
 * A safe Markdown subset rendered to React elements (spec/ui.md, Markdown text): headings, paragraphs, lists
 * (with task boxes), tables, code, emphasis and links. Raw HTML is never rendered: everything is text content, so
 * nothing in a note can run or load anything. A link to another vault page opens inside the dashboard
 * (lib/vault-links.ts). An https link (written as a link, as `<https://…>` or bare) is a chip that opens the
 * system browser (components/LinkChip.tsx, ADR 0020). Any other link is shown as its text only, never with its
 * raw target.
 */
import { externalLink, splitTableLine } from "@lares/core";
import Check from "lucide-react/icons/check";
import { createContext, type ReactNode, useContext } from "react";
import { LinkChip } from "./components/LinkChip.tsx";
import { cn } from "./lib/utils.ts";

/** Resolves a link target to a dashboard address, or null for plain text. */
export type LinkResolver = (target: string) => string | null;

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

type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "paragraph"; text: string }
  | { kind: "table"; rows: string[][] }
  | { kind: "pre"; text: string };

const LIST = /^\s*([-*+]|\d+[.)])\s+/;

export function parseBlocks(markdown: string): Block[] {
  const blocks: Block[] = [];
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < lines.length; ) {
    const line = lines[i] ?? "";
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (line.trim() === "") {
      i++;
    } else if (heading !== null) {
      blocks.push({ kind: "heading", level: heading[1]?.length ?? 1, text: heading[2] ?? "" });
      i++;
    } else if (line.startsWith("```")) {
      const body: string[] = [];
      for (i++; i < lines.length && !(lines[i] ?? "").startsWith("```"); i++) body.push(lines[i] ?? "");
      blocks.push({ kind: "pre", text: body.join("\n") });
      i++;
    } else if (line.trimStart().startsWith("|")) {
      const body: string[] = [];
      for (; i < lines.length && (lines[i] ?? "").trimStart().startsWith("|"); i++) body.push(lines[i] ?? "");
      const rows = body.map(splitTableLine);
      const separator = rows[1]?.every((c) => /^\s*:?-{2,}:?\s*$/.test(c)) === true;
      blocks.push(
        separator ? { kind: "table", rows: [rows[0] ?? [], ...rows.slice(2)] } : { kind: "pre", text: body.join("\n") },
      );
    } else if (LIST.test(line)) {
      const ordered = /^\s*\d/.test(line);
      const items: string[] = [];
      for (; i < lines.length && LIST.test(lines[i] ?? ""); i++) items.push((lines[i] ?? "").replace(LIST, ""));
      blocks.push({ kind: "list", ordered, items });
    } else {
      const body: string[] = [];
      for (
        ;
        i < lines.length &&
        (lines[i] ?? "").trim() !== "" &&
        !/^(#{1,6}\s|```|\s*\||\s*([-*+]|\d+[.)])\s)/.test(lines[i] ?? "");
        i++
      ) {
        body.push(lines[i] ?? "");
      }
      blocks.push({ kind: "paragraph", text: body.join(" ") });
    }
  }
  return blocks;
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

function renderBlock(block: Block, key: string): ReactNode {
  switch (block.kind) {
    case "heading": {
      // The page owns the h1; note headings start at h2 (A11Y: one h1 per page).
      const level = Math.min(6, block.level + 1);
      const Tag = `h${level}` as "h2";
      return (
        <Tag
          key={key}
          className={level === 2 ? "mt-4 text-lg font-semibold tracking-tight" : "mt-2 text-[0.9375rem] font-semibold"}
        >
          {inline(block.text, key)}
        </Tag>
      );
    }
    case "list": {
      const Tag = block.ordered ? "ol" : "ul";
      return (
        <Tag key={key} className={cn("flex flex-col gap-1 pl-5", block.ordered ? "list-decimal" : "list-disc")}>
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
        <div key={key} className="overflow-x-auto rounded-lg border">
          <table className="w-full border-collapse text-sm">
            <thead className="bg-muted/50">
              <tr>
                {(head ?? []).map((cell, j) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: static text, never reordered
                  <th key={j} scope="col" className="px-3 py-2 text-left text-xs font-medium text-muted-foreground">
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
                    <td key={j} className="px-3 py-2 align-top">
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
        <pre key={key} className="overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs">
          {block.text}
        </pre>
      );
    case "paragraph":
      return <p key={key}>{inline(block.text, key)}</p>;
  }
}

export function Markdown(props: { readonly text: string; readonly links?: LinkResolver }) {
  return (
    <Links.Provider value={props.links ?? (() => null)}>
      <div className="flex max-w-[72ch] flex-col gap-3 leading-relaxed">
        {parseBlocks(props.text).map((block, i) => renderBlock(block, `b${i}`))}
      </div>
    </Links.Provider>
  );
}
