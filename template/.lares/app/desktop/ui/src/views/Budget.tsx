/**
 * Budget (LARES-050, spec/finance-ledger.md "Budget view"): finance-ledger's built-in page, a v1 exception
 * (ADR 0015 amendment). It reads nothing of its own: every figure comes from core over the snapshot the read
 * API and allow-list already served, and nothing vault-specific is coded here.
 */
import {
  type BudgetCategory,
  type BudgetTransaction,
  budget,
  categoryMonth,
  sharedBalances,
  type VaultSnapshot,
} from "@lares/core";
import { useState } from "react";
import { Badge, Empty, PageHeader, Panel, Segmented, SourceRef } from "../components/ui.tsx";

export const LEDGER = "finance-ledger";
const TRANSACTIONS = "areas/finance-ledger/data/transactions.csv";

type AccountType = "all" | "personal" | "business";

/** The month before today's, when it has data; otherwise the latest month with data. */
function defaultMonth(available: readonly string[], today: string): string | undefined {
  const [y, m] = today.slice(0, 7).split("-").map(Number) as [number, number];
  const previous = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  return available.includes(previous) ? previous : available.at(-1);
}

function people(snapshot: VaultSnapshot): { id: string; name: string }[] {
  return (snapshot.datasets.get(`${LEDGER}.people`)?.rows ?? []).map((r) => ({
    id: String(r.values.get("id")?.key ?? ""),
    name: String(r.values.get("name")?.key ?? ""),
  }));
}

function Transactions(props: { readonly rows: readonly BudgetTransaction[] }) {
  if (props.rows.length === 0) return <p className="px-3 py-2 text-muted">No transactions in this month.</p>;
  return (
    <ul data-month-transactions>
      {props.rows.map((t) => (
        <li key={t.id} className="flex h-9 items-center gap-3 border-t border-line px-3">
          <span className="tabular w-24 shrink-0 font-mono text-xs text-muted">{t.date}</span>
          <span className="min-w-0 flex-1 truncate">{t.description}</span>
          {t.exceptional && <Badge tone="warning">exceptional</Badge>}
          <span className="tabular w-24 shrink-0 text-right font-mono">{t.amount}</span>
          <span className="hidden w-48 shrink-0 text-right md:block">
            <SourceRef path={TRANSACTIONS} line={t.line} />
          </span>
        </li>
      ))}
    </ul>
  );
}

function CategoryRow(props: {
  readonly category: BudgetCategory;
  readonly open: string | null;
  readonly onOpen: (month: string | null) => void;
  readonly rows: (month: string) => BudgetTransaction[];
}) {
  const c = props.category;
  return (
    <li className="border-b border-line last:border-b-0" data-category={c.id}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
        <span className="min-w-0 flex-1 font-medium">{c.name}</span>
        <span className="tabular font-mono">
          {c.spent}{" "}
          <span className="text-muted">
            of {c.limit} {c.currency}
          </span>
        </span>
        {c.over && <Badge tone="danger">over the limit</Badge>}
        <span className="tabular w-full text-xs text-muted sm:w-auto">
          averages: 3 months {c.average3} · 6 months {c.average6} · all {c.averageAll}
        </span>
      </div>
      {c.exceptional.length > 0 && (
        <p className="px-3 pb-2 text-sm">
          <Badge tone="warning">exceptional</Badge>{" "}
          {c.exceptional.map((t) => `${t.description} (${t.amount})`).join(", ")}. This month without it:{" "}
          <span className="tabular font-mono">{c.spentWithoutExceptional}</span>
        </p>
      )}
      <div className="flex flex-wrap gap-1.5 px-3 pb-2">
        {c.months.map((m) => (
          <button
            key={m.month}
            type="button"
            aria-pressed={props.open === m.month}
            onClick={() => props.onOpen(props.open === m.month ? null : m.month)}
            className={`transition-quick tabular rounded-control border px-2 py-0.5 font-mono text-xs ${props.open === m.month ? "border-accent text-accent" : "border-line text-muted hover:text-ink"}`}
          >
            {m.month}: {m.spent}
          </button>
        ))}
      </div>
      {props.open !== null && <Transactions rows={props.rows(props.open)} />}
    </li>
  );
}

export function BudgetPage(props: { readonly snapshot: VaultSnapshot; readonly today: string }) {
  const { snapshot } = props;
  const [type, setType] = useState<AccountType>("all");
  const [holder, setHolder] = useState("");
  const base = budget(snapshot, { month: props.today.slice(0, 7) });
  const [month, setMonth] = useState(() => defaultMonth(base.availableMonths, props.today));
  const [open, setOpen] = useState<{ category: string; month: string } | null>(null);
  const filter = {
    ...(type !== "all" ? { accountType: type } : {}),
    ...(holder !== "" ? { holder } : {}),
  };
  const shared = month === undefined ? [] : sharedBalances(snapshot, month);
  const names = new Map(people(snapshot).map((p) => [p.id, p.name]));
  const accountNames = new Map(
    (snapshot.datasets.get(`${LEDGER}.accounts`)?.rows ?? []).map((r) => [
      String(r.values.get("id")?.key ?? ""),
      String(r.values.get("name")?.key ?? ""),
    ]),
  );

  return (
    <>
      <PageHeader
        title="Budget"
        context={
          month === undefined
            ? "No transactions yet"
            : `Spending by category in ${month}, without transfers between your accounts`
        }
        controls={
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1 text-sm">
              <span className="text-muted">Month</span>
              <select
                value={month ?? ""}
                onChange={(e) => {
                  setMonth(e.target.value);
                  setOpen(null);
                }}
                className="rounded-control border border-line bg-surface px-2 py-1"
              >
                {[...base.availableMonths].reverse().map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1 text-sm">
              <span className="text-muted">Holder</span>
              <select
                value={holder}
                onChange={(e) => setHolder(e.target.value)}
                className="rounded-control border border-line bg-surface px-2 py-1"
              >
                <option value="">Everyone</option>
                {people(snapshot).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <Segmented
              label="Account type"
              value={type}
              onChange={setType}
              options={[
                { value: "all", label: "All" },
                { value: "personal", label: "Personal" },
                { value: "business", label: "Business" },
              ]}
            />
          </div>
        }
      />
      {month === undefined ? (
        <Empty>
          No transactions yet: record them in{" "}
          <code className="font-mono">areas/finance-ledger/data/transactions.csv</code> or import a statement with{" "}
          <code className="font-mono">lares import</code>.
        </Empty>
      ) : (
        (() => {
          const result = budget(snapshot, { month, ...filter });
          return (
            <div className="flex flex-col gap-6">
              {result.categories.length === 0 ? (
                <Empty>
                  No category has a monthly limit: set <code className="font-mono">monthly_limit</code> and{" "}
                  <code className="font-mono">currency</code> in <code className="font-mono">categories.csv</code>.
                </Empty>
              ) : (
                <section aria-labelledby="categories">
                  <h2 id="categories" className="mb-2 text-sm font-semibold">
                    Categories with a monthly limit
                  </h2>
                  <Panel>
                    <ul>
                      {result.categories.map((c) => (
                        <CategoryRow
                          key={c.id}
                          category={c}
                          open={open?.category === c.id ? open.month : null}
                          onOpen={(m) => setOpen(m === null ? null : { category: c.id, month: m })}
                          rows={(m) => categoryMonth(snapshot, c.id, { month: m, ...filter })}
                        />
                      ))}
                    </ul>
                  </Panel>
                </section>
              )}
              {result.jointAccounts.length > 0 && (
                <p role="note" data-joint-note className="text-sm text-muted">
                  Joint accounts shown at full amount, not this holder's share:{" "}
                  {result.jointAccounts.map((id) => accountNames.get(id) ?? id).join(", ")}.
                </p>
              )}
              {result.uncategorized.length > 0 && (
                <p className="text-sm text-muted">
                  Without a category this month:{" "}
                  {result.uncategorized.map((u) => `${u.spent} ${u.currency}`).join(", ")}.
                </p>
              )}
              {shared.length > 0 && (
                <section aria-labelledby="shared">
                  <h2 id="shared" className="mb-2 text-sm font-semibold">
                    Shared balances at the end of {month}
                  </h2>
                  <Panel>
                    <ul>
                      {shared.map((p) => {
                        const closing = p.months.at(-1)?.closing ?? "0.00";
                        const negative = closing.startsWith("-");
                        const [from, to] = negative ? [p.owedTo, p.owedBy] : [p.owedBy, p.owedTo];
                        return (
                          <li key={`${p.owedTo}-${p.owedBy}`} className="flex h-9 items-center gap-3 px-3">
                            <span className="min-w-0 flex-1">
                              {names.get(from) ?? from} owes {names.get(to) ?? to}
                            </span>
                            <span className="tabular font-mono">{closing.replace(/^-/, "")}</span>
                          </li>
                        );
                      })}
                    </ul>
                  </Panel>
                </section>
              )}
            </div>
          );
        })()
      )}
    </>
  );
}
