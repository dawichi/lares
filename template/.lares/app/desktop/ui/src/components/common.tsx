/** Shared page building blocks (spec/ui.md, Layout, Components and States). */
import ArrowLeft from "lucide-react/icons/arrow-left";
import type { ReactNode } from "react";
import { cn } from "../lib/utils.ts";
import { useBack } from "../router.ts";
import { useSettings } from "../settings.tsx";

/**
 * The page header: an optional back arrow (detail pages), the title and one line of context on the left, and the
 * page's actions on the right, always in the same place. `above` holds a breadcrumb where one helps.
 */
export function PageHeader(props: {
  readonly title: ReactNode;
  /** A short subtitle, in the mono font (a date, a count). */
  readonly description?: ReactNode;
  /** A prose lead under the title (an area's summary). */
  readonly lead?: ReactNode;
  /** The page's fixed parent. Back goes to the page the visit came from when that is known, and here otherwise. */
  readonly back?: { readonly href: string; readonly label: string };
  readonly actions?: ReactNode;
  readonly above?: ReactNode;
  readonly meta?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-col gap-3">
      {props.above}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        {/* On wide windows the back arrow sits in the left gutter, so the title lines up with the content. */}
        <div className="relative flex min-w-0 items-start gap-2">
          {props.back !== undefined && <BackLink fallback={props.back} />}
          <div className="min-w-0">
            <h1 className="text-[1.625rem] leading-tight font-semibold text-balance">{props.title}</h1>
            {props.description !== undefined && (
              <p className="mt-1.5 max-w-prose font-mono text-[0.8125rem] text-muted-foreground">{props.description}</p>
            )}
            {props.lead !== undefined && (
              <p className="mt-2 max-w-prose text-[0.9375rem] leading-relaxed text-muted-foreground">{props.lead}</p>
            )}
            {props.meta}
          </div>
        </div>
        {props.actions !== undefined && (
          <div data-page-actions="" className="flex shrink-0 flex-wrap items-center gap-2">
            {props.actions}
          </div>
        )}
      </div>
    </header>
  );
}

/**
 * The back arrow: the address and name of the page this visit came from when the history verifies it, and the
 * page's fixed parent otherwise. The address is always the real target, so a modified click or a copied link
 * works; only a plain click goes back in the history (keeping scroll position and focus).
 */
function BackLink(props: { readonly fallback: { readonly href: string; readonly label: string } }) {
  const back = useBack(props.fallback);
  return (
    <a
      href={back.href}
      aria-label={back.label}
      title={back.label}
      data-page-back=""
      {...(back.onClick !== undefined ? { onClick: back.onClick } : {})}
      className="transition-quick -ml-2 mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground lg:absolute lg:top-0 lg:-left-10 lg:ml-0"
    >
      <ArrowLeft aria-hidden="true" size={18} strokeWidth={1.75} />
    </a>
  );
}

/** A row of view controls under the header (tabs on the left, filters on the right). */
export function Toolbar(props: { readonly children: ReactNode; readonly className?: string }) {
  return (
    <div className={cn("mb-5 flex flex-wrap items-center justify-between gap-3", props.className)}>
      {props.children}
    </div>
  );
}

export interface SegmentOption<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly icon?: ReactNode;
}

/** A segmented control: one pressed choice in a labelled group; arrow keys move within it (A11Y). */
export function Segmented<T extends string>(props: {
  readonly label: string;
  readonly options: readonly SegmentOption<T>[];
  readonly value: T;
  readonly onChange: (value: T) => void;
  readonly size?: "sm" | "default";
}) {
  const index = props.options.findIndex((o) => o.value === props.value);
  return (
    <fieldset
      className="inline-flex h-9 items-center rounded-lg border border-border-faint bg-muted p-0.5 data-[size=sm]:h-8"
      data-size={props.size ?? "default"}
      onKeyDown={(event) => {
        const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
        if (step === 0) return;
        event.preventDefault();
        const next = props.options[(index + step + props.options.length) % props.options.length];
        if (next !== undefined) {
          props.onChange(next.value);
          const buttons = event.currentTarget.querySelectorAll("button");
          (buttons[props.options.indexOf(next)] as HTMLButtonElement | undefined)?.focus();
        }
      }}
    >
      <legend className="sr-only">{props.label}</legend>
      {props.options.map((option) => {
        const selected = option.value === props.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => props.onChange(option.value)}
            className={cn(
              "transition-quick inline-flex h-full items-center gap-1.5 rounded-md px-3 text-[0.8125rem] font-medium [&_svg]:size-4",
              selected
                ? "bg-card text-foreground shadow-xs ring-1 ring-border"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {option.icon}
            {option.label}
          </button>
        );
      })}
    </fieldset>
  );
}

/** `path:line`, the way back to the source file (principle 2). Shown only with the Source references setting. */
export function SourceRef(props: { readonly path: string; readonly line?: number; readonly className?: string }) {
  return (
    <span className={cn("tabular truncate font-mono text-xs text-muted-foreground", props.className)}>
      {reference(props.path, props.line)}
    </span>
  );
}

export function reference(path: string, line?: number): string {
  return `${path}${line !== undefined && line > 1 ? `:${line}` : ""}`;
}

export function useShowReferences(): boolean {
  return useSettings().preferences.source_references === "shown";
}

export function Loading(props: { readonly label?: string }) {
  return (
    <div aria-busy="true" className="flex flex-col gap-3">
      <p className="text-muted-foreground">{props.label ?? "Reading the vault…"}</p>
      <div className="h-24 rounded-xl bg-accent/60" />
    </div>
  );
}

/** An empty state: what would be here and how to add it. Never a blank page. */
export function Empty(props: {
  readonly icon?: ReactNode;
  readonly title?: string;
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-2 rounded-xl border border-dashed border-input bg-card/60 px-6 py-10 text-center text-muted-foreground",
        props.className,
      )}
    >
      {props.icon !== undefined && (
        <span className="mb-1 flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground [&_svg]:size-5">
          {props.icon}
        </span>
      )}
      {props.title !== undefined && <p className="font-medium text-foreground">{props.title}</p>}
      <div className="max-w-md text-[0.8125rem] leading-relaxed">{props.children}</div>
    </div>
  );
}

export function Failed(props: { readonly message: string; readonly what?: string }) {
  return (
    <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 px-5 py-4">
      <p className="font-medium text-destructive">{props.what ?? "The vault couldn't be read."}</p>
      <p className="mt-1 font-mono text-xs break-all text-muted-foreground">{props.message}</p>
      <p className="mt-1 text-muted-foreground">Nothing was changed: the dashboard only reads.</p>
    </div>
  );
}

export function SectionTitle(props: {
  readonly id?: string;
  readonly children: ReactNode;
  readonly aside?: ReactNode;
}) {
  return (
    <div className="mb-2.5 flex items-baseline justify-between gap-3">
      <h2 id={props.id} className="text-sm font-semibold">
        {props.children}
      </h2>
      {props.aside !== undefined && <span className="text-xs text-muted-foreground">{props.aside}</span>}
    </div>
  );
}

export function Code(props: { readonly children: ReactNode }) {
  return <code className="rounded bg-muted px-1 py-px font-mono text-[0.8em]">{props.children}</code>;
}
