/** Shared building blocks (spec/ui.md, Components and States). */
import type { ReactNode } from "react";

export function PageHeader(props: {
  readonly title: string;
  readonly context?: ReactNode;
  readonly controls?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl leading-tight font-semibold">{props.title}</h1>
        {props.context !== undefined && <p className="mt-1 text-muted">{props.context}</p>}
      </div>
      {props.controls}
    </header>
  );
}

export interface SegmentOption<T extends string> {
  readonly value: T;
  readonly label: string;
}

/** A segmented control: one pressed choice in a labelled group; arrow keys move within it (A11Y). */
export function Segmented<T extends string>(props: {
  readonly label: string;
  readonly options: readonly SegmentOption<T>[];
  readonly value: T;
  readonly onChange: (value: T) => void;
}) {
  const index = props.options.findIndex((o) => o.value === props.value);
  return (
    <fieldset
      className="inline-flex rounded-control border border-line bg-surface p-0.5"
      onKeyDown={(event) => {
        const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
        if (step === 0) return;
        event.preventDefault();
        const next = props.options[(index + step + props.options.length) % props.options.length];
        if (next !== undefined) props.onChange(next.value);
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
            className={`transition-quick rounded-[4px] px-3 py-1 text-xs ${selected ? "bg-accent text-surface" : "text-muted hover:text-ink"}`}
          >
            {option.label}
          </button>
        );
      })}
    </fieldset>
  );
}

export type Tone = "neutral" | "ok" | "warning" | "danger";

const TONES: Record<Tone, string> = {
  neutral: "text-muted border-line",
  ok: "text-ok border-ok/40",
  warning: "text-warning border-warning/40",
  danger: "text-danger border-danger/40",
};

export function Badge(props: { readonly tone?: Tone; readonly children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center rounded-control border px-1.5 text-xs leading-5 ${TONES[props.tone ?? "neutral"]}`}
    >
      {props.children}
    </span>
  );
}

/** `path:line`, the way back to the source file (principle 2). */
export function SourceRef(props: { readonly path: string; readonly line?: number }) {
  return (
    <span className="tabular truncate font-mono text-xs text-muted">
      {props.path}
      {props.line !== undefined && props.line > 1 ? `:${props.line}` : ""}
    </span>
  );
}

export function Loading() {
  return (
    <p aria-busy="true" className="text-muted">
      Reading the vault…
    </p>
  );
}

export function Empty(props: { readonly children: ReactNode }) {
  return <p className="rounded-panel border border-dashed border-line px-4 py-6 text-muted">{props.children}</p>;
}

export function Failed(props: { readonly message: string }) {
  return (
    <div role="alert" className="rounded-panel border border-danger/40 px-4 py-3">
      <p className="font-medium text-danger">The vault couldn't be read.</p>
      <p className="mt-1 font-mono text-xs text-muted">{props.message}</p>
      <p className="mt-1 text-muted">Nothing was changed: the dashboard only reads.</p>
    </div>
  );
}

export function Panel(props: { readonly children: ReactNode; readonly className?: string }) {
  return <div className={`rounded-panel border border-line bg-surface ${props.className ?? ""}`}>{props.children}</div>;
}
