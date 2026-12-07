/** Data issues (spec/ui.md, Views 4): the same list as `lares doctor`'s contract part, grouped by file. */
import type { DataIssue, VaultSnapshot } from "@lares/core";
import { useState } from "react";
import { Badge, Empty, PageHeader, Panel, Segmented } from "../components/ui.tsx";

type Filter = "all" | "error" | "warning";

export function IssuesPage(props: { readonly snapshot: VaultSnapshot }) {
  const [filter, setFilter] = useState<Filter>("all");
  const issues = props.snapshot.issues;
  const errors = issues.filter((i) => i.severity === "error").length;
  const shown = filter === "all" ? issues : issues.filter((i) => i.severity === filter);
  const byFile = new Map<string, DataIssue[]>();
  for (const issue of shown) byFile.set(issue.path, [...(byFile.get(issue.path) ?? []), issue]);
  return (
    <>
      <PageHeader
        title="Data issues"
        context={`${errors} ${errors === 1 ? "error" : "errors"}, ${issues.length - errors} ${issues.length - errors === 1 ? "warning" : "warnings"}`}
        controls={
          <Segmented
            label="Severity"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: "All" },
              { value: "error", label: "Errors" },
              { value: "warning", label: "Warnings" },
            ]}
          />
        }
      />
      {issues.length === 0 ? (
        <Empty>No data issues: every note, registry and dataset matches its schema.</Empty>
      ) : shown.length === 0 ? (
        <Empty>No {filter === "error" ? "errors" : "warnings"}.</Empty>
      ) : (
        <div className="flex flex-col gap-5">
          {[...byFile].map(([path, list]) => (
            <section key={path} aria-labelledby={`file-${path}`}>
              <h2 id={`file-${path}`} className="mb-2 font-mono text-sm">
                {path}
              </h2>
              <Panel>
                <ul>
                  {list.map((issue, i) => (
                    <li
                      // biome-ignore lint/suspicious/noArrayIndexKey: issues have no identity beyond their position
                      key={i}
                      className="flex items-start gap-3 border-b border-line px-3 py-2 last:border-b-0"
                    >
                      <span className="tabular w-12 shrink-0 pt-0.5 text-right font-mono text-xs text-muted">
                        {issue.line ?? ""}
                      </span>
                      <Badge tone={issue.severity === "error" ? "danger" : "warning"}>{issue.severity}</Badge>
                      <span className="min-w-0 flex-1">
                        <span className="font-mono text-xs text-muted">{issue.code}</span>
                        <span className="block">{issue.message}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </Panel>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
