//! Fixed-argument Git reads for the Changes view (LARES-043, `docs/architecture/dashboard.md`).
//!
//! - Git runs with no shell and a cleared environment. `GIT_DIR` is the vault's own `.git` folder, a real
//!   folder (not a symlink or a `gitdir:` file), so a repository around the vault is never read. System and
//!   global config are off.
//! - Nothing the repository's config or attributes ask for can run a program: `--no-ext-diff`,
//!   `--no-textconv`, `--no-show-signature`, `core.fsmonitor=false`, no pager.
//! - Pathspecs are literal, replace refs are ignored and output is always UTF-8 (`i18n.logOutputEncoding`).
//! - A commit id is a full lowercase hex id (40 or 64 characters) of a commit in `HEAD`'s history.
//! - Changed paths pass the allow-list rules by name, because history paths may no longer exist on disk.
//!   A hidden path is only counted, never named, and its diff is refused. Renames are not detected, so each
//!   side of a rename is judged on its own.
//! - Merge commits are compared with their first parent. Every call has a timeout and an output cap.
//! - Commit messages and author names are shown as written.
//!
//! `cli/src/serve/vault-git.ts` is the TS port for `lares serve`; the shared conformance suite
//! (`fixtures/conformance/vault-git.json`) runs against both.

use crate::{AccessError, Vault, segments};
use std::fs;
use std::io::{self, Read};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

/// The most commits one log page may ask for.
pub const LOG_MAX: u64 = 200;
/// The most files one commit lists; the rest are counted as omitted.
pub const FILES_MAX: usize = 1000;
/// The cap for one file's patch; a longer patch is cut and marked truncated.
pub const DIFF_MAX_BYTES: u64 = 1024 * 1024;
const OUTPUT_MAX: u64 = 16 * 1024 * 1024;
const STDERR_MAX: u64 = 64 * 1024;
const TIMEOUT: Duration = Duration::from_secs(20);
#[cfg(windows)]
const NULL_DEVICE: &str = "NUL";
#[cfg(not(windows))]
const NULL_DEVICE: &str = "/dev/null";

const LOG_FORMAT: &str = "--format=%H%x00%P%x00%an%x00%aI%x00%(trailers:key=Lares-Agent,valueonly,unfold,separator=%x2C)%x00%s";
const DETAIL_FORMAT: &str = "--format=%H%x00%P%x00%an%x00%aI%x00%(trailers:key=Lares-Agent,valueonly,unfold,separator=%x2C)%x00%s%x00%B";
const LOG_FLAGS: [&str; 5] = [
    "--no-show-signature",
    "--no-notes",
    "--no-decorate",
    "--no-color",
    "-z",
];
const TREE_FLAGS: [&str; 6] = [
    "-r",
    "-z",
    "--no-renames",
    "--no-ext-diff",
    "--no-textconv",
    "--no-commit-id",
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Commit {
    pub oid: String,
    pub parents: Vec<String>,
    pub author: String,
    /// Author date, strict ISO 8601 with the author's offset (`+00:00`, never `Z`).
    pub date: String,
    /// The `Lares-Agent` trailer of an agent turn commit (ADR 0017).
    pub agent: Option<String>,
    pub subject: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Log {
    /// False when the vault has no `.git` folder of its own (then `commits` is empty).
    pub repository: bool,
    pub commits: Vec<Commit>,
    /// More commits follow this page.
    pub more: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FileStatus {
    Added,
    Modified,
    Deleted,
    TypeChanged,
}

impl FileStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Added => "added",
            Self::Modified => "modified",
            Self::Deleted => "deleted",
            Self::TypeChanged => "type-changed",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChangedFile {
    pub path: String,
    pub status: FileStatus,
    /// Added and deleted lines; `None` for a binary file.
    pub added: Option<u64>,
    pub deleted: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommitDetail {
    pub commit: Commit,
    /// The full message, without trailing newlines.
    pub message: String,
    /// Changed files the allow-list shows, sorted by path, at most [`FILES_MAX`].
    pub files: Vec<ChangedFile>,
    /// Changed files the allow-list hides (counted, never named).
    pub hidden: usize,
    /// Shown files over [`FILES_MAX`].
    pub omitted: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Diff {
    pub path: String,
    pub patch: String,
    pub truncated: bool,
}

struct Run {
    stdout: Vec<u8>,
    truncated: bool,
    code: Option<i32>,
    stderr: String,
}

fn failed(sub: &str, run: &Run) -> AccessError {
    let line = run.stderr.lines().next().unwrap_or("").trim();
    AccessError::Git(format!("git {sub} failed: {line}"))
}

fn unexpected(sub: &str) -> AccessError {
    AccessError::Git(format!("git {sub}: unexpected output"))
}

/// Splits `-z` output into NUL-separated fields, `fields` per record.
fn records(bytes: &[u8], fields: usize, sub: &str) -> Result<Vec<Vec<String>>, AccessError> {
    let body = bytes.strip_suffix(&[0]).unwrap_or(bytes);
    if body.is_empty() {
        return Ok(Vec::new());
    }
    let parts: Vec<&[u8]> = body.split(|b| *b == 0).collect();
    if !parts.len().is_multiple_of(fields) {
        return Err(unexpected(sub));
    }
    Ok(parts
        .chunks(fields)
        .map(|c| {
            c.iter()
                .map(|p| String::from_utf8_lossy(p).into_owned())
                .collect()
        })
        .collect())
}

fn commit_from(fields: &[String]) -> Commit {
    Commit {
        oid: fields[0].clone(),
        parents: fields[1]
            .split(' ')
            .filter(|p| !p.is_empty())
            .map(String::from)
            .collect(),
        author: fields[2].clone(),
        // Newer Git prints a zero offset as `Z`; one form everywhere, whatever the Git version.
        date: match fields[3].strip_suffix('Z') {
            Some(local) => format!("{local}+00:00"),
            None => fields[3].clone(),
        },
        agent: (!fields[4].is_empty()).then(|| fields[4].clone()),
        subject: fields[5].clone(),
    }
}

fn is_commit_id(oid: &str) -> bool {
    (oid.len() == 40 || oid.len() == 64)
        && oid
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// The longest prefix that does not end inside a UTF-8 sequence (for a patch cut at the size cap).
fn without_partial_char(bytes: &[u8]) -> &[u8] {
    match std::str::from_utf8(bytes) {
        Err(e) if e.error_len().is_none() => &bytes[..e.valid_up_to()],
        _ => bytes,
    }
}

impl Vault {
    fn git_dir(&self) -> Result<PathBuf, AccessError> {
        let dir = self.root.join(".git");
        match fs::symlink_metadata(&dir) {
            Ok(meta) if meta.is_dir() => Ok(dir),
            _ => Err(AccessError::NotARepository),
        }
    }

    /// Runs `git <args>` in the vault with the fixed hardening; stdout is read up to `cap` bytes.
    fn run_git(&self, args: &[&str], cap: u64) -> Result<Run, AccessError> {
        // Checked first: a real `.git` folder in the vault root, never a symlink or a file.
        let checked = self.git_dir()?;
        // Windows: the canonical root is a verbatim `\\?\` path, which Git rejects as `GIT_DIR`. Git runs in
        // the vault root (`current_dir` below), so the relative name selects the same checked folder, and
        // there is still no parent lookup. Other platforms keep the absolute path.
        #[cfg(windows)]
        let git_dir = {
            let _ = checked;
            PathBuf::from(".git")
        };
        #[cfg(not(windows))]
        let git_dir = checked;
        let sub = args.first().copied().unwrap_or("");
        let mut command = Command::new("git");
        command.env_clear();
        for key in ["PATH", "SystemRoot", "SYSTEMROOT"] {
            if let Some(value) = std::env::var_os(key) {
                command.env(key, value);
            }
        }
        command
            .env("GIT_DIR", &git_dir)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", NULL_DEVICE)
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_OPTIONAL_LOCKS", "0")
            .env("GIT_LITERAL_PATHSPECS", "1")
            .env("GIT_NO_REPLACE_OBJECTS", "1")
            .env("LC_ALL", "C")
            .current_dir(&self.root)
            .args([
                "--no-pager",
                "-c",
                "core.fsmonitor=false",
                "-c",
                "core.quotePath=false",
                "-c",
                "i18n.logOutputEncoding=UTF-8",
            ])
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut child = command
            .spawn()
            .map_err(|e| AccessError::Git(format!("git could not be run: {e}")))?;
        let mut stdout = child.stdout.take().expect("piped stdout");
        let mut stderr = child.stderr.take().expect("piped stderr");
        // Reading stops at the cap and closes the pipe, which ends Git.
        let out = thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = (&mut stdout).take(cap + 1).read_to_end(&mut buf);
            buf
        });
        let err = thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = (&mut stderr).take(STDERR_MAX).read_to_end(&mut buf);
            let _ = io::copy(&mut stderr, &mut io::sink());
            buf
        });
        let started = Instant::now();
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) if started.elapsed() < TIMEOUT => thread::sleep(Duration::from_millis(2)),
                Ok(None) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = out.join();
                    let _ = err.join();
                    return Err(AccessError::Git(format!(
                        "git {sub}: timed out after {} s",
                        TIMEOUT.as_secs()
                    )));
                }
                Err(e) => return Err(AccessError::Git(format!("git {sub}: {e}"))),
            }
        };
        let mut stdout = out.join().unwrap_or_default();
        let stderr = err.join().unwrap_or_default();
        let truncated = stdout.len() as u64 > cap;
        stdout.truncate(cap as usize);
        Ok(Run {
            stdout,
            truncated,
            code: status.code(),
            stderr: String::from_utf8_lossy(&stderr).into_owned(),
        })
    }

    /// Runs a call that must succeed and fit in the output cap.
    fn git_ok(&self, args: &[&str]) -> Result<Vec<u8>, AccessError> {
        let sub = args.first().copied().unwrap_or("");
        let run = self.run_git(args, OUTPUT_MAX)?;
        if run.truncated {
            return Err(AccessError::Git(format!(
                "git {sub}: output over the limit"
            )));
        }
        if run.code != Some(0) {
            return Err(failed(sub, &run));
        }
        Ok(run.stdout)
    }

    /// A history path passes the allow-list by name: clean, not forbidden, covered.
    fn history_allowed(&self, path: &str) -> bool {
        match segments(path) {
            Ok(parts) if !parts.is_empty() => {
                let parts: Vec<String> = parts.into_iter().map(String::from).collect();
                self.check(&parts, path, false).is_ok()
            }
            _ => false,
        }
    }

    /// A full commit id of a commit in `HEAD`'s history.
    fn verify_commit(&self, oid: &str) -> Result<(), AccessError> {
        if !is_commit_id(oid) {
            return Err(AccessError::InvalidCommit(oid.to_string()));
        }
        let not_found = || AccessError::NotFound(format!("commit {oid}"));
        let kind = self.run_git(&["cat-file", "-t", oid], 64)?;
        if kind.code != Some(0) || kind.stdout != b"commit\n" {
            return Err(not_found());
        }
        let ancestor = self.run_git(&["merge-base", "--is-ancestor", oid, "HEAD"], 0)?;
        match ancestor.code {
            Some(0) => Ok(()),
            Some(1) => Err(not_found()),
            _ => Err(failed("merge-base", &ancestor)),
        }
    }

    /// `diff-tree` arguments comparing a commit with its first parent (or the empty tree for a root commit).
    fn range(commit: &Commit) -> Vec<&str> {
        match commit.parents.first() {
            Some(parent) => vec![parent.as_str(), commit.oid.as_str()],
            None => vec!["--root", commit.oid.as_str()],
        }
    }

    fn commit_record(&self, oid: &str) -> Result<(Commit, String), AccessError> {
        let mut args = vec!["log"];
        args.extend(LOG_FLAGS);
        args.extend([DETAIL_FORMAT, "--max-count=1", oid, "--"]);
        let found = records(&self.git_ok(&args)?, 7, "log")?;
        let [fields] = found.as_slice() else {
            return Err(unexpected("log"));
        };
        Ok((
            commit_from(fields),
            fields[6].trim_end_matches('\n').to_string(),
        ))
    }

    /// One page of `HEAD`'s history, newest first. A vault with no `.git` folder has no history.
    pub fn git_log(&self, skip: u64, limit: u64) -> Result<Log, AccessError> {
        if !(1..=LOG_MAX).contains(&limit) {
            return Err(AccessError::InvalidArgument(format!(
                "limit must be from 1 to {LOG_MAX}"
            )));
        }
        let empty = |repository| Log {
            repository,
            commits: Vec::new(),
            more: false,
        };
        if self.git_dir().is_err() {
            return Ok(empty(false));
        }
        let head = self.run_git(&["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], 1024)?;
        match head.code {
            Some(0) => {}
            Some(1) => return Ok(empty(true)),
            _ => return Err(failed("rev-parse", &head)),
        }
        let skip_arg = format!("--skip={skip}");
        let max_arg = format!("--max-count={}", limit + 1);
        let mut args = vec!["log"];
        args.extend(LOG_FLAGS);
        args.extend([
            LOG_FORMAT,
            skip_arg.as_str(),
            max_arg.as_str(),
            "HEAD",
            "--",
        ]);
        let mut commits: Vec<Commit> = records(&self.git_ok(&args)?, 6, "log")?
            .iter()
            .map(|f| commit_from(f))
            .collect();
        let more = commits.len() as u64 > limit;
        commits.truncate(limit as usize);
        Ok(Log {
            repository: true,
            commits,
            more,
        })
    }

    /// One commit: its message and the changed files the allow-list shows.
    pub fn git_commit(&self, oid: &str) -> Result<CommitDetail, AccessError> {
        self.verify_commit(oid)?;
        let (commit, message) = self.commit_record(oid)?;
        let mut args = vec!["diff-tree"];
        args.extend(TREE_FLAGS);
        args.extend(["--raw", "--numstat"]);
        args.extend(Self::range(&commit));
        args.push("--");
        let out = self.git_ok(&args)?;
        let body = out.strip_suffix(&[0]).unwrap_or(&out);
        let mut tokens = body.split(|b| *b == 0).filter(|t| !t.is_empty());
        let mut raw: Vec<(Vec<u8>, FileStatus)> = Vec::new();
        let mut counts: Vec<(Vec<u8>, Option<u64>, Option<u64>)> = Vec::new();
        while let Some(token) = tokens.next() {
            if token.first() == Some(&b':') {
                let status = match token.last() {
                    Some(b'A') => FileStatus::Added,
                    Some(b'D') => FileStatus::Deleted,
                    Some(b'T') => FileStatus::TypeChanged,
                    _ => FileStatus::Modified,
                };
                let path = tokens.next().ok_or_else(|| unexpected("diff-tree"))?;
                raw.push((path.to_vec(), status));
            } else {
                let mut fields = token.splitn(3, |b| *b == b'\t');
                let (Some(a), Some(d), Some(path)) = (fields.next(), fields.next(), fields.next())
                else {
                    return Err(unexpected("diff-tree"));
                };
                let number = |n: &[u8]| {
                    std::str::from_utf8(n)
                        .ok()
                        .and_then(|s| s.parse::<u64>().ok())
                };
                counts.push((path.to_vec(), number(a), number(d)));
            }
        }
        let mut files = Vec::new();
        let mut hidden = 0;
        for (path, status) in raw {
            let shown = String::from_utf8(path.clone())
                .ok()
                .filter(|p| self.history_allowed(p));
            let Some(shown) = shown else {
                hidden += 1;
                continue;
            };
            let (added, deleted) = counts
                .iter()
                .find(|(p, _, _)| *p == path)
                .map(|(_, a, d)| (*a, *d))
                .unwrap_or((None, None));
            files.push(ChangedFile {
                path: shown,
                status,
                added,
                deleted,
            });
        }
        files.sort_by(|a, b| a.path.cmp(&b.path));
        let omitted = files.len().saturating_sub(FILES_MAX);
        files.truncate(FILES_MAX);
        Ok(CommitDetail {
            commit,
            message,
            files,
            hidden,
            omitted,
        })
    }

    /// The patch of one allowed file changed by a commit, cut at [`DIFF_MAX_BYTES`].
    pub fn git_diff(&self, oid: &str, path: &str) -> Result<Diff, AccessError> {
        if !is_commit_id(oid) {
            return Err(AccessError::InvalidCommit(oid.to_string()));
        }
        let parts: Vec<String> = segments(path)?.into_iter().map(String::from).collect();
        if parts.is_empty() {
            return Err(AccessError::InvalidPath(path.to_string()));
        }
        self.check(&parts, path, false)?;
        self.verify_commit(oid)?;
        let (commit, _) = self.commit_record(oid)?;
        let range = Self::range(&commit);

        // The path must be exactly one file this commit changed (not a folder, which would match a prefix).
        let mut args = vec!["diff-tree"];
        args.extend(TREE_FLAGS);
        args.push("--name-only");
        args.extend(range.iter().copied());
        args.extend(["--", path]);
        let names = self.git_ok(&args)?;
        let names: Vec<&[u8]> = names.split(|b| *b == 0).filter(|t| !t.is_empty()).collect();
        if names != [path.as_bytes()] {
            return Err(AccessError::NotFound(format!("{path} in commit {oid}")));
        }

        let mut args = vec!["diff-tree"];
        args.extend(TREE_FLAGS.iter().filter(|f| **f != "-z"));
        args.extend([
            "-p",
            "-U3",
            "--full-index",
            "--no-color",
            "--src-prefix=a/",
            "--dst-prefix=b/",
        ]);
        args.extend(range.iter().copied());
        args.extend(["--", path]);
        let run = self.run_git(&args, DIFF_MAX_BYTES)?;
        if !run.truncated && run.code != Some(0) {
            return Err(failed("diff-tree", &run));
        }
        let bytes = if run.truncated {
            without_partial_char(&run.stdout)
        } else {
            &run.stdout
        };
        let patch = String::from_utf8(bytes.to_vec())
            .map_err(|_| AccessError::NotText(path.to_string()))?;
        Ok(Diff {
            path: path.to_string(),
            patch,
            truncated: run.truncated,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn commit_ids_are_full_lowercase_hex() {
        assert!(is_commit_id(&"a".repeat(40)));
        assert!(is_commit_id(&"0".repeat(64)));
        for bad in [
            "",
            "HEAD",
            "abc",
            &"A".repeat(40),
            &"g".repeat(40),
            &"a".repeat(41),
            "-".repeat(40).as_str(),
        ] {
            assert!(!is_commit_id(bad), "{bad}");
        }
    }

    #[test]
    fn a_cut_patch_never_ends_inside_a_character() {
        assert_eq!(without_partial_char(b"ab"), b"ab");
        assert_eq!(without_partial_char("añ".as_bytes()), "añ".as_bytes());
        assert_eq!(without_partial_char(&"añ".as_bytes()[..2]), b"a");
        assert_eq!(without_partial_char(&"a€".as_bytes()[..3]), b"a");
        // Invalid bytes are kept, so the strict decode reports them.
        assert_eq!(without_partial_char(b"a\xff"), b"a\xff");
        // E0 must be followed by A0..BF: an invalid sequence at the cut is kept too.
        assert_eq!(without_partial_char(b"a\xe0\x80"), b"a\xe0\x80");
    }

    #[test]
    fn a_utc_date_reads_the_same_from_any_git_version() {
        let fields = |date: &str| ["a", "", "n", date, "", "s"].map(String::from);
        assert_eq!(
            commit_from(&fields("2026-12-01T09:00:00Z")).date,
            "2026-12-01T09:00:00+00:00"
        );
        assert_eq!(
            commit_from(&fields("2026-12-01T09:00:00+00:00")).date,
            "2026-12-01T09:00:00+00:00"
        );
        assert_eq!(
            commit_from(&fields("2026-12-01T10:00:00+01:00")).date,
            "2026-12-01T10:00:00+01:00"
        );
    }

    #[test]
    fn records_split_on_nul_with_a_trailing_terminator() {
        assert_eq!(records(b"", 2, "log").unwrap(), Vec::<Vec<String>>::new());
        assert_eq!(
            records(b"a\0b\0c\0\0", 2, "log").unwrap(),
            vec![
                vec!["a".to_string(), "b".to_string()],
                vec!["c".to_string(), String::new()]
            ]
        );
        assert_eq!(records(b"a\0b\0c\0", 2, "log").unwrap_err().kind(), "git");
    }
}
