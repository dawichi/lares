/** Areas (spec/ui.md, Views 2): each `areas/<name>/status.md` as a page. */
import type { NoteRecord, VaultPath, VaultSnapshot } from "@lares/core";
import { CustomizeButton } from "../components/Customize.tsx";
import { Empty, PageHeader, Panel, SourceRef } from "../components/ui.tsx";
import { Markdown } from "../markdown.tsx";
import { href } from "../router.ts";
import { ViewChart } from "./Views.tsx";

const STATUS = /^areas\/([^/]+)\/status\.md$/;

export function areaNotes(snapshot: VaultSnapshot): { name: string; note: NoteRecord }[] {
  return snapshot.notes
    .flatMap((note) => {
      const name = STATUS.exec(note.path)?.[1];
      return name === undefined ? [] : [{ name, note }];
    })
    .sort((a, b) => (a.name < b.name ? -1 : 1));
}

const show = (value: unknown) =>
  typeof value === "string" ? value : Array.isArray(value) ? value.join(", ") : JSON.stringify(value);

export function AreasPage(props: {
  readonly snapshot: VaultSnapshot;
  readonly files: ReadonlyMap<VaultPath, string>;
  readonly area?: string | undefined;
}) {
  const areas = areaNotes(props.snapshot);
  const selected = props.area === undefined ? undefined : areas.find((a) => a.name === props.area);

  if (props.area !== undefined) {
    if (selected === undefined) {
      return (
        <>
          <PageHeader title={props.area} />
          <Empty>
            No <code className="font-mono">areas/{props.area}/status.md</code> in this vault.{" "}
            <a className="text-accent underline" href={href({ view: "areas" })}>
              All areas
            </a>
          </Empty>
        </>
      );
    }
    const { note } = selected;
    const text = props.files.get(note.path) ?? "";
    const body = text
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .slice(note.bodyStartLine - 1)
      .join("\n");
    const fields = Object.entries(note.frontmatter).filter(([k]) => k !== "type");
    return (
      <>
        <PageHeader
          title={selected.name}
          context={<SourceRef path={note.path} />}
          controls={
            <a className="text-accent underline" href={href({ view: "areas" })}>
              All areas
            </a>
          }
        />
        {fields.length > 0 && (
          <Panel className="mb-6 px-4 py-3">
            <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1">
              {fields.map(([key, value]) => (
                <div key={key} className="contents">
                  <dt className="text-muted">{key}</dt>
                  <dd className="tabular">{show(value)}</dd>
                </div>
              ))}
            </dl>
          </Panel>
        )}
        {body.trim() === "" ? <Empty>This status note has no text yet.</Empty> : <Markdown text={body} />}
        {props.snapshot.views
          .filter((v) => typeof v.placement === "object" && v.placement.area === selected.name)
          .map((v) => (
            <section key={v.name} className="mt-6" aria-label={v.title}>
              <ViewChart view={v} snapshot={props.snapshot} heading />
              <div className="mt-2">
                <CustomizeButton
                  label="Customize this view"
                  snapshot={props.snapshot}
                  target={{ kind: "edit-view", view: v.name }}
                />
              </div>
            </section>
          ))}
        <div className="mt-6">
          <CustomizeButton
            label="Add a view to this area"
            snapshot={props.snapshot}
            target={{ kind: "new-view", placement: { area: selected.name } }}
          />
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Areas" context={`${areas.length} ${areas.length === 1 ? "area" : "areas"}`} />
      {areas.length === 0 ? (
        <Empty>
          No areas yet. An area is a folder <code className="font-mono">areas/&lt;name&gt;/</code> with a{" "}
          <code className="font-mono">status.md</code>; modules create theirs when installed.
        </Empty>
      ) : (
        <Panel>
          <ul>
            {areas.map(({ name, note }) => (
              <li key={name} className="flex h-9 items-center gap-3 border-b border-line px-3 last:border-b-0">
                <a
                  className="min-w-0 flex-1 truncate text-accent hover:underline"
                  href={href({ view: "areas", area: name })}
                >
                  {name}
                </a>
                <span className="tabular text-xs text-muted">
                  {typeof note.frontmatter["updated"] === "string" ? `updated ${note.frontmatter["updated"]}` : ""}
                </span>
                <SourceRef path={note.path} />
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </>
  );
}
