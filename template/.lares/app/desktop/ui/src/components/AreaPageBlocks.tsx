/**
 * The body of an approved area page (v0.5.0, spec/views.md "Area pages"): the page's Markdown text and the views
 * its `lares-view` fences place, in the order the page reads. Each block carries what an index of the page needs:
 *
 * - `data-page-block="<label>"`: the human label of the block. A view's label is its title; a Markdown section's
 *   is its first heading, else "Notes". Headings inside a section are found by the index on their own.
 * - `data-page-kind="view" | "markdown"`: what the block is (a view's own `<section>` is rendered by `renderView`,
 *   which sets both attributes).
 *
 * Width is the area page's own: in two columns (the default) a normal chart takes half a row and a wide chart, a
 * table, a number or a board takes the row; one column puts every view on its own row.
 */
import type { PageBlock, ViewRecord } from "@lares/core";
import type { ReactNode } from "react";
import { cn } from "../lib/utils.ts";
import { viewSpansRow } from "../lib/vault-model.ts";
import { type LinkResolver, Markdown } from "../markdown.tsx";

export function AreaPageBlocks(props: {
  readonly blocks: readonly PageBlock[];
  readonly links: LinkResolver;
  readonly renderView: (view: ViewRecord) => ReactNode;
}) {
  return (
    <div className="flex flex-col gap-8" data-area-page-blocks="">
      {props.blocks.map((block, i) =>
        block.kind === "text" ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: the blocks come from one static page, never reordered
          <article key={i} data-page-block={block.label} data-page-kind="markdown">
            <Markdown text={block.text} links={props.links} />
          </article>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: the blocks come from one static page, never reordered
          <div key={i} className={cn("grid gap-5", block.columns === 2 && "lg:grid-cols-2")} data-page-views="">
            {block.views.map((v) => (
              <div key={v.name} className={block.columns === 2 && viewSpansRow(v) ? "lg:col-span-2" : ""}>
                {props.renderView(v)}
              </div>
            ))}
          </div>
        ),
      )}
    </div>
  );
}
