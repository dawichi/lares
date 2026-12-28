/**
 * Changes (LARES-043, spec/ui.md Views 5): the vault's Git history, newest first, and one commit with its
 * files and diffs. Every read goes through Rust (desktop) or `lares serve` (web), which hide what the
 * allow-list hides; this page only shows what came back.
 */

import GitCommitHorizontal from "lucide-react/icons/git-commit-horizontal";
import { useEffect, useState } from "react";
import { Empty, Failed, Loading, PageHeader } from "../components/common.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card } from "../components/ui/card.tsx";
import { relative } from "../dates.ts";
import { type ChangedFile, type Commit, type CommitDetail, type FileDiff, type GitLog, invoke } from "../ipc.ts";
import { useHistoryGeneration } from "../lib/history.ts";
import { href } from "../router.ts";
import { useDates } from "../settings.tsx";

const PAGE = 50;

type Load<T> = { kind: "loading" } | { kind: "failed"; message: string } | { kind: "ready"; value: T };

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The author's own date and time, as stored (spec/ui.md, Typography). */
const day = (commit: Commit) => commit.date.slice(0, 10);
const time = (commit: Commit) => commit.date.slice(11, 16);

function Who(props: { readonly commit: Commit }) {
  return props.commit.agent !== null ? (
    <Badge tone="primary">agent: {props.commit.agent}</Badge>
  ) : props.commit.subject.startsWith("lares:") ? (
    <Badge tone="primary">agent</Badge>
  ) : null;
}

function CommitRow(props: { readonly commit: Commit }) {
  const { commit } = props;
  return (
    <li className="transition-quick grid min-h-(--row) grid-cols-[3rem_minmax(0,1fr)_auto] items-center gap-3 border-b border-border-faint px-4 last:border-b-0 hover:bg-muted/40 md:grid-cols-[3rem_minmax(0,1fr)_auto_auto_5rem]">
      <span className="tabular font-mono text-xs text-muted-foreground">{time(commit)}</span>
      <a
        href={href({ view: "changes", commit: commit.oid })}
        className="min-w-0 truncate hover:text-primary hover:underline"
      >
        {commit.subject}
      </a>
      <span className="hidden text-xs text-muted-foreground md:inline">{commit.author}</span>
      <span className="flex justify-end">
        <Who commit={commit} />
      </span>
      <span className="hidden text-right font-mono text-xs text-muted-foreground md:block">
        {commit.oid.slice(0, 8)}
      </span>
    </li>
  );
}

function History(props: { readonly today: string }) {
  const dates = useDates();
  const [pages, setPages] = useState<Load<GitLog>>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  // Refresh reads the first page again; the list stays on screen meanwhile, and a read that was overtaken is ignored.
  const refreshed = useHistoryGeneration();
  // biome-ignore lint/correctness/useExhaustiveDependencies: a Refresh is the reason to read again, though the read doesn't use its number
  useEffect(() => {
    let current = true;
    invoke<GitLog>("vault_git_log", { skip: 0, limit: PAGE })
      .then((value) => {
        if (current) setPages({ kind: "ready", value });
      })
      .catch((error: unknown) => {
        if (current) setPages({ kind: "failed", message: message(error) });
      });
    return () => {
      current = false;
    };
  }, [refreshed]);
  if (pages.kind === "loading") return <Loading />;
  if (pages.kind === "failed") return <Failed message={pages.message} />;
  const log = pages.value;
  if (!log.repository) {
    return (
      <Empty icon={<GitCommitHorizontal />} title="No history">
        This brain has no Git history of its own (no <code className="font-mono">.git</code> folder), so there are no
        changes to show. <code className="font-mono">lares doctor</code> reports it.
      </Empty>
    );
  }
  if (log.commits.length === 0)
    return (
      <Empty icon={<GitCommitHorizontal />} title="No commits yet">
        Agent turns are committed when they end.
      </Empty>
    );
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
          <h2
            id={`day-${date}`}
            className="tabular sticky top-0 z-[5] -mx-1 mb-2 flex items-baseline gap-2 bg-background/95 px-1 py-1.5 text-sm font-semibold"
          >
            {dates.date(date)} <span className="font-normal text-muted-foreground">{relative(props.today, date)}</span>
          </h2>
          <Card className="overflow-hidden">
            <ul>
              {commits.map((commit) => (
                <CommitRow key={commit.oid} commit={commit} />
              ))}
            </ul>
          </Card>
        </section>
      ))}
      {log.more && (
        <Button variant="outline" onClick={more} disabled={busy} aria-busy={busy} className="self-start">
          {busy ? "Loading…" : `Show ${PAGE} more`}
        </Button>
      )}
    </div>
  );
}

function lineClass(line: string): string {
  if (line.startsWith("@@")) return "text-primary";
  if (/^(diff --git|index |--- |\+\+\+ |new file|deleted file|old mode|new mode|Binary files)/.test(line))
    return "text-muted-foreground";
  if (line.startsWith("+")) return "bg-success/10";
  if (line.startsWith("-")) return "bg-destructive/10";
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
      <pre className="overflow-x-auto rounded-lg border bg-muted/40 py-2 font-mono text-xs leading-5">
        {lines.map((line, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: patch lines have no identity beyond their position
          <span key={i} className={`block px-3 whitespace-pre ${lineClass(line)}`}>
            {line === "" ? " " : line}
          </span>
        ))}
      </pre>
      {diff.value.truncated && (
        <p className="mt-1 text-xs text-muted-foreground">The diff is cut at 1 MB; open the file to see all of it.</p>
      )}
    </div>
  );
}

function FileRow(props: { readonly commit: string; readonly file: ChangedFile }) {
  const { file } = props;
  const [open, setOpen] = useState(false);
  const counts = file.added === null || file.deleted === null ? "binary" : `+${file.added} −${file.deleted}`;
  return (
    <li className="border-b border-border-faint last:border-b-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="transition-quick flex min-h-(--row) w-full items-center gap-3 px-4 text-left hover:bg-muted/40"
      >
        <Badge
          tone={file.status === "added" ? "success" : file.status === "deleted" ? "danger" : "neutral"}
          className="w-16 justify-center"
        >
          {file.status}
        </Badge>
        <span className="min-w-0 flex-1 truncate font-mono text-xs">{file.path}</span>
        <span className="tabular shrink-0 font-mono text-xs text-muted-foreground">{counts}</span>
      </button>
      {open && (
        <div className="px-4 pb-4">
          <Patch commit={props.commit} path={file.path} />
        </div>
      )}
    </li>
  );
}

function CommitPage(props: { readonly oid: string }) {
  const dates = useDates();
  const [detail, setDetail] = useState<Load<CommitDetail>>({ kind: "loading" });
  useEffect(() => {
    setDetail({ kind: "loading" });
    invoke<CommitDetail>("vault_git_commit", { commit: props.oid })
      .then((value) => setDetail({ kind: "ready", value }))
      .catch((error: unknown) => setDetail({ kind: "failed", message: message(error) }));
  }, [props.oid]);
  const back = { href: href({ view: "changes" }), label: "Back to Changes" };
  if (detail.kind !== "ready") {
    return (
      <>
        <PageHeader title="Commit" description={<span className="font-mono text-xs">{props.oid}</span>} back={back} />
        {detail.kind === "loading" ? <Loading /> : <Failed message={detail.message} />}
      </>
    );
  }
  const { commit, files, hidden, omitted } = detail.value;
  const body = detail.value.message.split("\n").slice(1).join("\n").trim();
  return (
    <>
      <PageHeader
        back={back}
        title={commit.subject}
        description={
          <span className="tabular flex flex-wrap items-center gap-x-2 gap-y-1">
            {dates.date(day(commit))} {time(commit)} · {commit.author}
            <Who commit={commit} />
            <span className="font-mono text-xs">{commit.oid.slice(0, 12)}</span>
          </span>
        }
      />
      {body !== "" && <Card className="mb-6 px-5 py-4 whitespace-pre-wrap">{body}</Card>}
      <section aria-labelledby="files">
        <h2 id="files" className="mb-2 text-sm font-semibold">
          {files.length + omitted} {files.length + omitted === 1 ? "file" : "files"} changed
          {commit.parents.length > 1 ? " (compared with the first parent)" : ""}
        </h2>
        {files.length === 0 ? (
          <Empty>No changed file is in the dashboard allow-list.</Empty>
        ) : (
          <Card className="overflow-hidden">
            <ul>
              {files.map((file) => (
                <FileRow key={file.path} commit={commit.oid} file={file} />
              ))}
            </ul>
          </Card>
        )}
        {omitted > 0 && <p className="mt-2 text-sm text-muted-foreground">{omitted} more files are not listed.</p>}
        {hidden > 0 && (
          <p className="mt-2 text-sm text-muted-foreground">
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
      <PageHeader title="Changes" description="What changed in your brain, newest first. Agent turns are marked." />
      <History today={props.today} />
    </>
  );
}
