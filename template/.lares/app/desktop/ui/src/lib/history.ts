/**
 * A file's recent history for the agenda item sheet, through the Changes view's Git reads (LARES-043): the same
 * allow-listed, fixed-argument calls, so nothing the allow-list hides is ever named. Scans the latest commits of
 * HEAD and keeps the ones that changed the file. Cached for the session.
 */
import { type Commit, type CommitDetail, type GitLog, invoke } from "../ipc.ts";

export interface FileHistory {
  readonly repository: boolean;
  readonly commits: readonly Commit[];
  /** How many of the latest commits were looked at. */
  readonly scanned: number;
}

const cache = new Map<string, Promise<FileHistory>>();

export function fileHistory(path: string, max = 5, scan = 40): Promise<FileHistory> {
  const key = `${path}\n${max}\n${scan}`;
  let found = cache.get(key);
  if (found === undefined) {
    found = read(path, max, scan);
    cache.set(key, found);
    found.catch(() => cache.delete(key));
  }
  return found;
}

async function read(path: string, max: number, scan: number): Promise<FileHistory> {
  const log = await invoke<GitLog>("vault_git_log", { skip: 0, limit: scan });
  if (!log.repository) return { repository: false, commits: [], scanned: 0 };
  const hits: Commit[] = [];
  for (let i = 0; i < log.commits.length && hits.length < max; i += 5) {
    const batch = log.commits.slice(i, i + 5);
    const details = await Promise.all(batch.map((c) => invoke<CommitDetail>("vault_git_commit", { commit: c.oid })));
    for (const d of details) if (d.files.some((f) => f.path === path)) hits.push(d.commit);
  }
  return { repository: true, commits: hits.slice(0, max), scanned: log.commits.length };
}
