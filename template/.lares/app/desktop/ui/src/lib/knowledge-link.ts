/**
 * Where a Knowledge hit opens and what to call it: shared by the Knowledge page and the global search, so a result
 * reads and links the same in both. A record is named by its title column when it has one. Pure
 * (test/dashboard-search.test.ts).
 */
import type { VaultSnapshot } from "@lares/core";
import { href } from "../router.ts";
import { folderOf, type Hit } from "./knowledge-model.ts";
import { humanize } from "./vault-links.ts";

export interface HitLink {
  readonly to: string;
  readonly title: string;
  readonly context: string;
}

export function folderLabel(folder: string): string {
  return folder === "" ? "Top of the brain" : folder.split("/").join(" / ");
}

export function hitDescriber(snapshot: VaultSnapshot): (hit: Hit) => HitLink {
  const datasets = [...snapshot.datasets.values()];
  const schema = (path: string) => snapshot.registries.find((r) => r.path === path)?.schema;
  return (hit) => {
    if (hit.kind === "note") {
      return { to: href({ view: "note", path: hit.path }), title: hit.title, context: folderLabel(folderOf(hit.path)) };
    }
    if (hit.kind === "registry") {
      const name = schema(hit.path) ?? "";
      return {
        to: href({
          view: "data",
          kind: "registry",
          name,
          line: hit.line,
          tablePath: snapshot.registries.filter((r) => r.schema === name).length > 1 ? hit.path : undefined,
        }),
        title: hit.title,
        context: `${humanize(name)} record`,
      };
    }
    const dataset = datasets.find((d) => d.path === hit.path);
    const values = dataset?.rows?.find((r) => r.line === hit.line)?.values;
    const name = dataset?.name ?? hit.title;
    const label = humanize(name.replaceAll(".", " "));
    // A row the schema rejects is not in the table: it is explained in Data issues.
    if (values === undefined) {
      return { to: href({ view: "issues" }), title: label, context: `${label} row with a data issue` };
    }
    return {
      to: href({ view: "data", kind: "dataset", name, line: hit.line }),
      title: values.get("title")?.key ?? values.get("name")?.key ?? label,
      context: `${label} row`,
    };
  };
}
