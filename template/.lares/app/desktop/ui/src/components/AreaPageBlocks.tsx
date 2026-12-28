/**
 * The body of an approved area page (v0.5.0, spec/views.md "Area pages"): the page's Markdown text and the views
 * its `lares-view` fences place, in the order the page reads. Each block carries what an index of the page needs:
 *
 * - `data-page-block="<label>"`: the human label of the block. A view's label is its title; a Markdown section's
 *   is its first heading, else "Notes"; a card's is its stat's title. Headings inside a section are found by the
 *   index on their own.
 * - `data-page-kind="view" | "markdown"`: what the block is (a view's own `<section>` is rendered by `renderView`,
 *   which sets both attributes).
 *
 * Width is the area page's own: with no number (`auto`) a normal chart takes half a row and a wide chart, a table, a
 * number or a board takes the row; `2` puts any two views side by side; `1` puts every view on its own row.
 *
 * Layout (v0.6.0): a `lares-columns` block is two columns that sit side by side when their container is wide enough
 * (a container query, so a narrow pane stacks them too) and stack otherwise. The DOM keeps the page's reading order,
 * the first column before the second, so a screen reader and the keyboard read it as written whatever the width. A
 * `lares-card` block is one card, headed by its stat, with its table as a second section: `renderCard` draws it
 * (`StatTableCard`, views/ViewKinds.tsx); without one, the stat and the table are drawn one after the other by
 * `renderView`.
 */
import type { PageBlock, PageLeafBlock, ViewRecord } from "@lares/core";
import type { ReactNode } from "react";
import { cn } from "../lib/utils.ts";
import { viewSpansRow } from "../lib/vault-model.ts";
import { type LinkResolver, Markdown } from "../markdown.tsx";

type RenderView = (view: ViewRecord) => ReactNode;
type RenderCard = (stat: ViewRecord, table: ViewRecord) => ReactNode;

interface Renderers {
  readonly links: LinkResolver;
  readonly renderView: RenderView;
  readonly renderCard: RenderCard | undefined;
}

/** The grid of each column ratio, from the container's `@3xl` width (48rem) up. */
const RATIO_GRID = {
  "1:1": "@3xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]",
  "1:2": "@3xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]",
  "2:1": "@3xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]",
} as const;

/**
 * The views of one `lares-view` block. On the page itself the grid follows the window (`lg`), as it always did; in
 * a column it follows the column's own width (`@xl`, 36rem), so two views never squeeze into a narrow column.
 */
function ViewsBlock(props: {
  readonly block: Extract<PageLeafBlock, { kind: "views" }>;
  readonly inColumn: boolean;
  readonly renderView: RenderView;
}) {
  const { block, inColumn } = props;
  const paired = block.columns !== 1;
  return (
    <div
      className={cn("grid gap-5", paired && (inColumn ? "@xl:grid-cols-2" : "lg:grid-cols-2"))}
      data-page-views=""
      data-page-columns={String(block.columns)}
    >
      {block.views.map((v) => (
        <div
          key={v.name}
          className={cn(
            inColumn && "min-w-0",
            block.columns === "auto" && viewSpansRow(v) && (inColumn ? "@xl:col-span-2" : "lg:col-span-2"),
          )}
        >
          {props.renderView(v)}
        </div>
      ))}
    </div>
  );
}

function Leaf(props: { readonly block: PageLeafBlock; readonly inColumn: boolean; readonly renderers: Renderers }) {
  const { block } = props;
  if (block.kind === "text") {
    return (
      <article data-page-block={block.label} data-page-kind="markdown">
        <Markdown text={block.text} links={props.renderers.links} />
      </article>
    );
  }
  if (block.kind === "views") {
    return <ViewsBlock block={block} inColumn={props.inColumn} renderView={props.renderers.renderView} />;
  }
  if (props.renderers.renderCard !== undefined) return <>{props.renderers.renderCard(block.stat, block.table)}</>;
  // Without a card renderer the two views still show, in the card's order.
  return (
    <div className="flex flex-col gap-5" data-page-card-fallback="">
      <div className="min-w-0">{props.renderers.renderView(block.stat)}</div>
      <div className="min-w-0">{props.renderers.renderView(block.table)}</div>
    </div>
  );
}

function Column(props: {
  readonly blocks: readonly PageLeafBlock[];
  readonly index: 1 | 2;
  readonly renderers: Renderers;
}) {
  return (
    <div className="@container flex min-w-0 flex-col gap-8" data-page-column={props.index}>
      {props.blocks.map((block, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the blocks come from one static page, never reordered
        <Leaf key={i} block={block} inColumn renderers={props.renderers} />
      ))}
    </div>
  );
}

export function AreaPageBlocks(props: {
  readonly blocks: readonly PageBlock[];
  readonly links: LinkResolver;
  readonly renderView: RenderView;
  /** Draws a `lares-card` block as one card (`StatTableCard`). Optional: without it, its two views show one by one. */
  readonly renderCard?: RenderCard;
}) {
  const renderers: Renderers = { links: props.links, renderView: props.renderView, renderCard: props.renderCard };
  return (
    <div className="flex flex-col gap-8" data-area-page-blocks="">
      {props.blocks.map((block, i) =>
        block.kind === "columns" ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: the blocks come from one static page, never reordered
          <div key={i} className="@container" data-page-layout="columns" data-page-ratio={block.ratio}>
            <div className={cn("grid gap-8", RATIO_GRID[block.ratio])}>
              <Column blocks={block.columns[0]} index={1} renderers={renderers} />
              <Column blocks={block.columns[1]} index={2} renderers={renderers} />
            </div>
          </div>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: the blocks come from one static page, never reordered
          <Leaf key={i} block={block} inColumn={false} renderers={renderers} />
        ),
      )}
    </div>
  );
}
