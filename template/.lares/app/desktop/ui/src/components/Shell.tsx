/** The shell: a navigation rail and the main column (spec/ui.md, Layout). */

import CalendarDays from "lucide-react/icons/calendar-days";
import ChartColumn from "lucide-react/icons/chart-column";
import Database from "lucide-react/icons/database";
import FolderOpen from "lucide-react/icons/folder-open";
import History from "lucide-react/icons/history";
import PiggyBank from "lucide-react/icons/piggy-bank";
import TriangleAlert from "lucide-react/icons/triangle-alert";
import type { ReactNode } from "react";
import { href, type Route } from "../router.ts";
import { useVault } from "../vault.tsx";

const ITEMS = [
  { view: "agenda", label: "Agenda", icon: CalendarDays, to: { view: "agenda", mode: "list" } },
  { view: "areas", label: "Areas", icon: FolderOpen, to: { view: "areas" } },
  { view: "views", label: "Views", icon: ChartColumn, to: { view: "views" } },
  { view: "data", label: "Data", icon: Database, to: { view: "data" } },
  // Built-in module page (ADR 0015 amendment): listed only when finance-ledger is installed.
  { view: "budget", label: "Budget", icon: PiggyBank, to: { view: "budget" }, module: "finance-ledger" },
  { view: "issues", label: "Data issues", icon: TriangleAlert, to: { view: "issues" } },
  { view: "changes", label: "Changes", icon: History, to: { view: "changes" } },
] as const satisfies readonly { view: Route["view"]; label: string; icon: unknown; to: Route; module?: string }[];

export function Shell(props: { readonly route: Route; readonly children: ReactNode }) {
  const { state } = useVault();
  const errors = state.kind === "ready" ? state.snapshot.issues.filter((i) => i.severity === "error").length : 0;
  return (
    <div className="flex min-h-screen">
      <nav aria-label="Main" className="w-14 shrink-0 border-r border-line bg-surface py-4 min-[900px]:w-56">
        <p className="mb-4 hidden truncate px-4 text-xs font-semibold tracking-wide text-muted uppercase min-[900px]:block">
          {state.kind === "ready" ? state.name : "Lares"}
        </p>
        <ul className="flex flex-col gap-0.5 px-2">
          {ITEMS.filter(
            (item) => !("module" in item) || (state.kind === "ready" && state.snapshot.modules.has(item.module)),
          ).map((item) => {
            const current = props.route.view === item.view;
            const Icon = item.icon;
            return (
              <li key={item.view}>
                <a
                  href={href(item.to)}
                  aria-current={current ? "page" : undefined}
                  aria-label={item.label}
                  className={`transition-quick flex items-center gap-2.5 rounded-control px-2.5 py-1.5 ${current ? "bg-accent/10 font-medium text-accent" : "text-ink hover:bg-bg"}`}
                >
                  <Icon aria-hidden="true" size={18} strokeWidth={1.75} className="shrink-0" />
                  <span className="hidden min-[900px]:inline">{item.label}</span>
                  {item.view === "issues" && errors > 0 && (
                    <span className="ml-auto hidden rounded-control border border-danger/40 px-1.5 text-xs text-danger min-[900px]:inline">
                      {errors} {errors === 1 ? "error" : "errors"}
                    </span>
                  )}
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
      <main className="min-w-0 flex-1 px-6 py-8 min-[900px]:px-10">
        <div className="mx-auto max-w-[1120px]">{props.children}</div>
      </main>
    </div>
  );
}
