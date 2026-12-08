/** Data issues (spec/ui.md, Views 4): the same list as `lares doctor`'s contract part, grouped by file. */
import type { DataIssue, VaultSnapshot } from "@lares/core";
import CircleCheck from "lucide-react/icons/circle-check";
import FileText from "lucide-react/icons/file-text";
import { useState } from "react";
import { Empty, PageHeader, Segmented, Toolbar } from "../components/common.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Card } from "../components/ui/card.tsx";

type Filter = "all" | "error" | "warning";

export function IssuesPage(props: { readonly snapshot: VaultSnapshot }) {
  const [filter, setFilter] = useState<Filter>("all");
  const issues = props.snapshot.issues;
  const errors = issues.filter((i) => i.severity === "error").length;
  const warnings = issues.length - errors;
  const shown = filter === "all" ? issues : issues.filter((i) => i.severity === filter);
  const byFile = new Map<string, DataIssue[]>();
  for (const issue of shown) byFile.set(issue.path, [...(byFile.get(issue.path) ?? []), issue]);
  return (
    <>
      <PageHeader
        title="Data issues"
        description={
          issues.length === 0
            ? "Every note, registry and dataset matches its schema."
            : `${errors} ${errors === 1 ? "error" : "errors"} and ${warnings} ${warnings === 1 ? "warning" : "warnings"}, the same list as lares doctor.`
        }
      />
      {issues.length > 0 && (
        <Toolbar>
          <Segmented
            label="Severity"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: `All ${issues.length}` },
              { value: "error", label: `Errors ${errors}` },
              { value: "warning", label: `Warnings ${warnings}` },
            ]}
          />
        </Toolbar>
      )}
      {issues.length === 0 ? (
        <Empty icon={<CircleCheck />} title="No data issues">
          Doctor found nothing to fix. Issues appear here as soon as a file stops matching its schema.
        </Empty>
      ) : shown.length === 0 ? (
        <Empty>No {filter === "error" ? "errors" : "warnings"}.</Empty>
      ) : (
        <div className="flex flex-col gap-5">
          {[...byFile].map(([path, list]) => (
            <section key={path} aria-labelledby={`file-${path}`}>
              <h2 id={`file-${path}`} className="mb-2 flex items-center gap-2 font-mono text-[0.8125rem]">
                <FileText aria-hidden="true" size={15} className="text-muted-foreground" />
                {path}
              </h2>
              <Card className="overflow-hidden">
                <ul>
                  {list.map((issue, i) => (
                    <li
                      // biome-ignore lint/suspicious/noArrayIndexKey: issues have no identity beyond their position
                      key={i}
                      className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-start gap-3 border-b px-4 py-3 last:border-b-0"
                    >
                      <Badge tone={issue.severity === "error" ? "danger" : "warning"}>{issue.severity}</Badge>
                      <span className="min-w-0">
                        <span className="block">{issue.message}</span>
                        <span className="font-mono text-xs text-muted-foreground">{issue.code}</span>
                      </span>
                      <span className="tabular pt-0.5 text-right font-mono text-xs text-muted-foreground">
                        {issue.line !== undefined ? `line ${issue.line}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
