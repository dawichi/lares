/**
 * Changes (LARES-043, spec/ui.md Views 5): the vault's Git history, newest first, and one commit with its
 * files and diffs. Every read goes through Rust (desktop) or `lares serve` (web), which hide what the
 * allow-list hides; this page only shows what came back.
 */
import { useEffect, useState } from "react";
import { Badge, Empty, Failed, Loading, PageHeader, Panel } from "../components/ui.tsx";
import { relative, weekday } from "../dates.ts";
import { type ChangedFile, type Commit, type CommitDetail, type FileDiff, type GitLog, invoke } from "../ipc.ts";
import { href } from "../router.ts";

const PAGE = 50;

type Load<T> = { kind: "loading" } | { kind: "failed"; message: string } | { kind: "ready"; value: T };

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The author's own date and time, as stored (spec/ui.md, Typography). */
const day = (commit: Commit) => commit.date.slice(0, 10);
const time = (commit: Commit) => commit.date.slice(11, 16);

function Who(props: { readonly commit: Commit }) {
  return props.commit.agent !== null ? (
    <Badge>agent: {props.commit.agent}</Badge>
  ) : props.commit.subject.startsWith("lares:") ? (
    <Badge>agent</Badge>
  ) : null;
}

function CommitRow(props: { readonly commit: Commit }) {
  const { commit } = props;
  return (
    <li className="flex h-9 items-center gap-3 border-b border-line px-3 last:border-b-0">
      <span className="tabular w-11 shrink-0 font-mono text-xs text-muted">{time(commit)}</span>
      <a href={href({ view: "changes", commit: commit.oid })} className="min-w-0 flex-1 truncate hover:underline">
        {commit.subject}
      </a>
      <span className="hidden shrink-0 text-xs text-muted sm:inline">{commit.author}</span>
      <Who commit={commit} />
      <span className="hidden w-20 shrink-0 text-right font-mono text-xs text-muted md:block">
        {commit.oid.slice(0, 8)}
      </span>
    </li>
  );
}

function History(props: { readonly today: string }) {
  const [pages, setPages] = useState<Load<GitLog>>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    invoke<GitLog>("vault_git_log", { skip: 0, limit: PAGE })
      .then((value) => setPages({ kind: "ready", value }))
      .catch((error: unknown) => setPages({ kind: "failed", message: message(error) }));
  }, []);
  if (pages.kind === "loading") return <Loading />;
  if (pages.kind === "failed") return <Failed message={pages.message} />;
  const log = pages.value;
  if (!log.repository) {
    return (
      <Empty>
        This vault has no Git history of its own (no <code className="font-mono">.git</code> folder), so there are no
        changes to show. <code className="font-mono">lares doctor</code> reports it.
      </Empty>
    );
  }
  if (log.commits.length === 0) return <Empty>No commits yet: agent turns are committed when they end.</Empty>;
  const days = new Map<string, Commit[]>();
  for (const commit of log.commits) days.set(day(commit), [...(days.get(day(commit)) ?? []), commit]);
  const more = async () => {
    setBusy(true);
    try {
      const next = await invoke<GitLog>("vault_git_log", { skip: log.commits.length, limit: PAGE });
      setPages({ kind: "ready", value: { ...next, commits: [...log.commits, ...next.commits] } });
    } catch (error) {
      setPages({ kind: "failed", message: message(error) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-6">
      {[...days].map(([date, commits]) => (
        <section key={date} aria-labelledby={`day-${date}`}>
          <h2 id={`day-${date}`} className="tabular sticky top-0 z-10 mb-2 bg-bg py-1 text-sm font-semibold">
            {weekday(date)} {date} <span className="font-normal text-muted">· {relative(props.today, date)}</span>
          </h2>
          <Panel>
            <ul>
              {commits.map((commit) => (
                <CommitRow key={commit.oid} commit={commit} />
              ))}
            </ul>
          </Panel>
        </section>
      ))}
      {log.more && (
        <button
          type="button"
          onClick={more}
          disabled={busy}
          aria-busy={busy}
          className="transition-quick self-start rounded-control border border-line bg-surface px-3 py-1 text-sm hover:border-accent"
        >
          {busy ? "Reading the vault…" : `Show ${PAGE} more`}
        </button>
      )}
    </div>
  );
}

function lineClass(line: string): string {
  if (line.startsWith("@@")) return "text-accent";
  if (/^(diff --git|index |--- |\+\+\+ |new file|deleted file|old mode|new mode|Binary files)/.test(line))
    return "text-muted";
  if (line.startsWith("+")) return "bg-ok/10";
  if (line.startsWith("-")) return "bg-danger/10";
  return "";
}

/** One file's patch, read when it is opened. The +/- prefixes stay, so colour is never the only signal. */
function Patch(props: { readonly commit: string; readonly path: string }) {
  const [diff, setDiff] = useState<Load<FileDiff>>({ kind: "loading" });
  useEffect(() => {
    invoke<FileDiff>("vault_git_diff", { commit: props.commit, path: props.path })
      .then((value) => setDiff({ kind: "ready", value }))
      .catch((error: unknown) => setDiff({ kind: "failed", message: message(error) }));
  }, [props.commit, props.path]);
  if (diff.kind === "loading") return <Loading />;
  if (diff.kind === "failed") return <Failed message={diff.message} />;
  const lines = diff.value.patch.replace(/\n$/, "").split("\n");
  return (
    <div data-diff>
      <pre className="overflow-x-auto rounded-control border border-line bg-bg py-2 font-mono text-xs leading-5">
        {lines.map((line, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: patch lines have no identity beyond their position
          <span key={i} className={`block px-3 whitespace-pre ${lineClass(line)}`}>
            {line === "" ? " " : line}
          </span>
        ))}
      </pre>
      {diff.value.truncated && (
        <p className="mt-1 text-xs text-muted">The diff is cut at 1 MB; open the file to see all of it.</p>
      )}
    </div>
  );
}

function FileRow(props: { readonly commit: string; readonly file: ChangedFile }) {
  const { file } = props;
  const [open, setOpen] = useState(false);
  const counts = file.added === null || file.deleted === null ? "binary" : `+${file.added} −${file.deleted}`;
  return (
    <li className="border-b border-line last:border-b-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="transition-quick flex h-9 w-full items-center gap-3 px-3 text-left hover:bg-bg"
      >
        <Badge>{file.status}</Badge>
        <span className="min-w-0 flex-1 truncate font-mono text-xs">{file.path}</span>
        <span className="tabular shrink-0 font-mono text-xs text-muted">{counts}</span>
      </button>
      {open && (
        <div className="px-3 pb-3">
          <Patch commit={props.commit} path={file.path} />
        </div>
      )}
    </li>
  );
}

function CommitPage(props: { readonly oid: string }) {
  const [detail, setDetail] = useState<Load<CommitDetail>>({ kind: "loading" });
  useEffect(() => {
    setDetail({ kind: "loading" });
    invoke<CommitDetail>("vault_git_commit", { commit: props.oid })
      .then((value) => setDetail({ kind: "ready", value }))
      .catch((error: unknown) => setDetail({ kind: "failed", message: message(error) }));
  }, [props.oid]);
  const back = (
    <a href={href({ view: "changes" })} className="text-sm text-accent hover:underline">
      ← Changes
    </a>
  );
  if (detail.kind !== "ready") {
    return (
      <>
        <PageHeader title="Commit" context={<span className="font-mono text-xs">{props.oid}</span>} controls={back} />
        {detail.kind === "loading" ? <Loading /> : <Failed message={detail.message} />}
      </>
    );
  }
  const { commit, files, hidden, omitted } = detail.value;
  const body = detail.value.message.split("\n").slice(1).join("\n").trim();
  return (
    <>
      <PageHeader
        title={commit.subject}
        context={
          <span className="tabular">
            {weekday(day(commit))} {day(commit)} {time(commit)} · {commit.author}
            {commit.agent !== null ? ` · agent: ${commit.agent}` : ""} ·{" "}
            <span className="font-mono text-xs">{commit.oid.slice(0, 12)}</span>
          </span>
        }
        controls={back}
      />
      {body !== "" && (
        <p className="mb-6 rounded-panel border border-line bg-surface px-4 py-3 whitespace-pre-wrap">{body}</p>
      )}
      <section aria-labelledby="files">
        <h2 id="files" className="mb-2 text-sm font-semibold">
          {files.length + omitted} {files.length + omitted === 1 ? "file" : "files"} changed
          {commit.parents.length > 1 ? " (compared with the first parent)" : ""}
        </h2>
        {files.length === 0 ? (
          <Empty>No changed file is in the dashboard allow-list.</Empty>
        ) : (
          <Panel>
            <ul>
              {files.map((file) => (
                <FileRow key={file.path} commit={commit.oid} file={file} />
              ))}
            </ul>
          </Panel>
        )}
        {omitted > 0 && <p className="mt-2 text-sm text-muted">{omitted} more files are not listed.</p>}
        {hidden > 0 && (
          <p className="mt-2 text-sm text-muted">
            {hidden} changed {hidden === 1 ? "file is" : "files are"} outside the dashboard allow-list and not shown (
            <code className="font-mono">dashboard.allow</code> in <code className="font-mono">manifest.yaml</code>).
          </p>
        )}
      </section>
    </>
  );
}

export function ChangesPage(props: { readonly today: string; readonly commit: string | undefined }) {
  if (props.commit !== undefined) return <CommitPage oid={props.commit} />;
  return (
    <>
      <PageHeader title="Changes" context="What changed in the vault, newest first. Agent turns are marked." />
      <History today={props.today} />
    </>
  );
}
