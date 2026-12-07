/**
 * A safe Markdown subset rendered to React elements (spec/ui.md, Components): headings, paragraphs, lists,
 * emphasis, inline code, and links shown as text with their target. Raw HTML is never rendered: everything
 * is text content, so nothing in a note can run or load anything.
 */
import type { ReactNode } from "react";

/** Inline: `code`, **strong**, *em* / _em_, [text](target). */
export function inline(text: string, key = ""): ReactNode[] {
  const out: ReactNode[] = [];
  const pattern = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*|_([^_]+)_|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  let n = 0;
  for (let m = pattern.exec(text); m !== null; m = pattern.exec(text)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${n++}`;
    if (m[1] !== undefined)
      out.push(
        <code key={k} className="rounded bg-bg px-1 font-mono text-xs">
          {m[1]}
        </code>,
      );
    else if (m[2] !== undefined) out.push(<strong key={k}>{m[2]}</strong>);
    else if (m[3] !== undefined || m[4] !== undefined) out.push(<em key={k}>{m[3] ?? m[4]}</em>);
    else if (m[5] !== undefined) {
      out.push(
        <span key={k}>
          <span className="text-accent">{m[5]}</span> <span className="font-mono text-xs text-muted">({m[6]})</span>
        </span>,
      );
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "paragraph"; text: string }
  | { kind: "pre"; text: string };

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
      blocks.push({ kind: "pre", text: body.join("\n") });
    } else if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d/.test(line);
      const items: string[] = [];
      for (; i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i] ?? ""); i++) {
        items.push((lines[i] ?? "").replace(/^\s*([-*+]|\d+[.)])\s+/, ""));
      }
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

function renderBlock(block: Block, key: string): ReactNode {
  switch (block.kind) {
    case "heading": {
      // The page owns the h1; note headings start at h2 (A11Y: one h1 per page).
      const level = Math.min(6, block.level + 1);
      const Tag = `h${level}` as "h2";
      return (
        <Tag key={key} className={level === 2 ? "mt-2 text-xl font-semibold" : "mt-1 text-base font-semibold"}>
          {inline(block.text, key)}
        </Tag>
      );
    }
    case "list": {
      const Tag = block.ordered ? "ol" : "ul";
      return (
        <Tag key={key} className={`pl-5 ${block.ordered ? "list-decimal" : "list-disc"}`}>
          {block.items.map((item, j) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static text, never reordered
            <li key={j}>{inline(item, `${key}-${j}`)}</li>
          ))}
        </Tag>
      );
    }
    case "pre":
      return (
        <pre key={key} className="overflow-x-auto rounded-control bg-bg p-3 font-mono text-xs">
          {block.text}
        </pre>
      );
    case "paragraph":
      return <p key={key}>{inline(block.text, key)}</p>;
  }
}

export function Markdown(props: { readonly text: string }) {
  return (
    <div className="flex flex-col gap-3 leading-relaxed">
      {parseBlocks(props.text).map((block, i) => renderBlock(block, `b${i}`))}
    </div>
  );
}
