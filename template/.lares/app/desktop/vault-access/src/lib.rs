//! Read-only, allow-listed access to a Lares vault (ADR 0005, `docs/architecture/dashboard.md`).
//!
//! This crate is the dashboard's enforcement point. The UI never touches the file system: every read goes
//! through [`Vault::list`] or [`Vault::read_text`], which apply these rules:
//!
//! - A request is a vault-relative path with `/` separators. Absolute paths, drive letters, backslashes, NUL,
//!   empty segments and `..` are refused before anything touches the disk.
//! - The path is canonicalized (symlinks resolved) and must stay inside the canonical vault root.
//! - Both the requested and the resolved path must avoid `.git` and `node_modules` (anywhere), and both must
//!   be covered by the allow-list.
//! - The allow-list holds vault-relative prefixes; `.` is the whole vault. `sources/` is **never** covered by
//!   `.`: raw exports often hold full account numbers, so each subfolder is opted in explicitly
//!   (`sources/notes`), and `sources` itself can't be listed as a prefix.
//! - Text reads are capped (20 MB by default) and must be valid UTF-8.
//!
//! There is no vault write, rename or delete function, by design. The [`settings`] module writes only the
//! dashboard's own preferences file, outside the vault. The programs it runs are `git`, with fixed arguments
//! and no shell, for the Changes view ([`Vault::git_log`], [`Vault::git_commit`], [`Vault::git_diff`]; rules in
//! the `git` module), the system's URL opener for a checked https link ([`external`]) and the system's file
//! opener for a checked PDF or image in the vault ([`Vault::open_local_document`]; rules in [`document`]).

use std::fmt;
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

/// The default cap for [`Vault::read_text`].
pub const DEFAULT_MAX_BYTES: u64 = 20 * 1024 * 1024;

/// Folder names never served, wherever they appear.
const FORBIDDEN: [&str; 2] = [".git", "node_modules"];
const SOURCES: &str = "sources";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AccessError {
    /// The request is not a clean vault-relative path.
    InvalidPath(String),
    /// The path resolves outside the vault (for example through a symlink).
    OutsideVault(String),
    /// `.git` or `node_modules`.
    Forbidden(String),
    /// Not covered by the allow-list.
    NotAllowed(String),
    NotFound(String),
    NotAFile(String),
    NotADirectory(String),
    TooLarge {
        path: String,
        size: u64,
        limit: u64,
    },
    NotText(String),
    /// The vault root or the allow-list itself is invalid.
    Config(String),
    Io(String),
    /// A Git read argument out of range (the message says which).
    InvalidArgument(String),
    /// Not a full, lowercase hex commit id.
    InvalidCommit(String),
    /// The vault root has no `.git` folder of its own.
    NotARepository,
    /// Git could not run, failed, timed out or printed something unexpected.
    Git(String),
    /// A symbolic link or reparse point on the way to a local document, or a path that is not its own
    /// canonical form.
    Link(String),
    /// A local document whose extension or first bytes are not one of the four allowed types.
    Unsupported(String),
}

impl fmt::Display for AccessError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidPath(p) => write!(f, "{p}: not a vault-relative path"),
            Self::OutsideVault(p) => write!(f, "{p}: resolves outside the vault"),
            Self::Forbidden(p) => write!(f, "{p}: .git and node_modules are never read"),
            Self::NotAllowed(p) => write!(f, "{p}: not in the dashboard allow-list"),
            Self::NotFound(p) => write!(f, "{p}: not found"),
            Self::NotAFile(p) => write!(f, "{p}: not a file"),
            Self::NotADirectory(p) => write!(f, "{p}: not a folder"),
            Self::TooLarge { path, size, limit } => {
                write!(f, "{path}: {size} bytes, over the {limit}-byte limit")
            }
            Self::NotText(p) => write!(f, "{p}: not UTF-8 text"),
            Self::Config(m) => write!(f, "{m}"),
            Self::Io(m) => write!(f, "{m}"),
            Self::InvalidArgument(m) => write!(f, "{m}"),
            Self::InvalidCommit(c) => write!(f, "{c}: not a full commit id"),
            Self::NotARepository => write!(f, "the vault is not a Git repository (no .git folder)"),
            Self::Git(m) => write!(f, "{m}"),
            Self::Link(p) => write!(f, "{p}: a link, or not its own canonical path"),
            Self::Unsupported(p) => write!(f, "{p}: not a PDF, PNG, JPEG or WebP document"),
        }
    }
}

impl std::error::Error for AccessError {}

impl AccessError {
    /// A stable name for the error, shared with the TS implementation (`lares serve`) and the conformance suite.
    pub fn kind(&self) -> &'static str {
        match self {
            Self::InvalidPath(_) => "invalid-path",
            Self::OutsideVault(_) => "outside-vault",
            Self::Forbidden(_) => "forbidden",
            Self::NotAllowed(_) => "not-allowed",
            Self::NotFound(_) => "not-found",
            Self::NotAFile(_) => "not-a-file",
            Self::NotADirectory(_) => "not-a-directory",
            Self::TooLarge { .. } => "too-large",
            Self::NotText(_) => "not-text",
            Self::Config(_) => "config",
            Self::Io(_) => "io",
            Self::InvalidArgument(_) => "invalid-argument",
            Self::InvalidCommit(_) => "invalid-commit",
            Self::NotARepository => "not-a-repository",
            Self::Git(_) => "git",
            Self::Link(_) => "link",
            Self::Unsupported(_) => "unsupported-document",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EntryKind {
    File,
    Directory,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    /// Vault-relative path with `/` separators.
    pub path: String,
    pub kind: EntryKind,
    /// Size in bytes for files, 0 for folders.
    pub size: u64,
}

/// Splits a request into clean segments, or refuses it. `""` and `"."` are the vault root.
fn segments(request: &str) -> Result<Vec<&str>, AccessError> {
    let invalid = || AccessError::InvalidPath(request.to_string());
    if request.is_empty() || request == "." {
        return Ok(Vec::new());
    }
    if request.contains('\0')
        || request.contains('\\')
        || request.starts_with('/')
        || request.contains(':')
    {
        return Err(invalid());
    }
    let parts: Vec<&str> = request
        .strip_suffix('/')
        .unwrap_or(request)
        .split('/')
        .collect();
    if parts
        .iter()
        .any(|p| p.is_empty() || *p == "." || *p == "..")
    {
        return Err(invalid());
    }
    Ok(parts)
}

/// One allow-list prefix, as clean segments; empty is the whole vault (except `sources/`).
#[derive(Debug, Clone, PartialEq, Eq)]
struct Prefix(Vec<String>);

impl Prefix {
    fn covers(&self, path: &[String]) -> bool {
        if self.0.is_empty() {
            return path.first().map(String::as_str) != Some(SOURCES);
        }
        path.len() >= self.0.len() && path[..self.0.len()] == self.0[..]
    }
    /// The path is a proper ancestor of this prefix (a folder on the way to it).
    fn below(&self, path: &[String]) -> bool {
        path.len() < self.0.len() && self.0[..path.len()] == path[..]
    }
}

/// A vault opened for reading under an allow-list.
#[derive(Debug, Clone)]
pub struct Vault {
    root: PathBuf,
    allow: Vec<Prefix>,
    max_bytes: u64,
}

impl Vault {
    /// Opens a vault. `allow` holds vault-relative prefixes (`"."` for the whole vault except `sources/`).
    pub fn open(root: &Path, allow: &[String]) -> Result<Self, AccessError> {
        Self::with_limit(root, allow, DEFAULT_MAX_BYTES)
    }

    pub fn with_limit(root: &Path, allow: &[String], max_bytes: u64) -> Result<Self, AccessError> {
        let root = fs::canonicalize(root)
            .map_err(|e| AccessError::Config(format!("vault root {}: {e}", root.display())))?;
        if !root.join(".lares").is_dir() {
            return Err(AccessError::Config(format!(
                "{} is not a Lares vault (no .lares/)",
                root.display()
            )));
        }
        let mut prefixes = Vec::new();
        for entry in allow {
            let parts = segments(entry).map_err(|_| {
                AccessError::Config(format!(
                    "allow-list entry {entry:?} is not a clean vault-relative path"
                ))
            })?;
            if parts.iter().any(|p| FORBIDDEN.contains(p)) {
                return Err(AccessError::Config(format!(
                    "allow-list entry {entry:?} names .git or node_modules"
                )));
            }
            if parts.len() == 1 && parts[0] == SOURCES {
                return Err(AccessError::Config(
                    "allow-list entry \"sources\": opt in to sources/ one subfolder at a time (sources/<name>)".into(),
                ));
            }
            prefixes.push(Prefix(parts.into_iter().map(String::from).collect()));
        }
        Ok(Self {
            root,
            allow: prefixes,
            max_bytes,
        })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn allowed(&self, path: &[String]) -> bool {
        self.allow.iter().any(|p| p.covers(path))
    }

    /// Checks one vault-relative path (as segments) against the forbidden names and the allow-list.
    /// `listing` also admits folders on the way to an allowed prefix.
    fn check(&self, path: &[String], shown: &str, listing: bool) -> Result<(), AccessError> {
        if path.iter().any(|p| FORBIDDEN.contains(&p.as_str())) {
            return Err(AccessError::Forbidden(shown.to_string()));
        }
        // Owner-only notes stay outside renderer access, including Git diffs.
        if path.first().is_some_and(|p| {
            p.eq_ignore_ascii_case("private") || p.eq_ignore_ascii_case("workspaces")
        }) {
            return Err(AccessError::NotAllowed(shown.to_string()));
        }
        if self.allowed(path) || (listing && self.allow.iter().any(|p| p.below(path))) {
            Ok(())
        } else {
            Err(AccessError::NotAllowed(shown.to_string()))
        }
    }

    /// The canonical path inside the vault, as segments, or an error.
    fn inside(&self, canonical: &Path, shown: &str) -> Result<Vec<String>, AccessError> {
        let rel = canonical
            .strip_prefix(&self.root)
            .map_err(|_| AccessError::OutsideVault(shown.to_string()))?;
        rel.components()
            .map(|c| match c {
                Component::Normal(s) => s
                    .to_str()
                    .map(String::from)
                    .ok_or_else(|| AccessError::InvalidPath(shown.to_string())),
                _ => Err(AccessError::OutsideVault(shown.to_string())),
            })
            .collect()
    }

    /// Validates a request and resolves it: (canonical path, canonical vault-relative segments).
    fn resolve(&self, request: &str, listing: bool) -> Result<(PathBuf, Vec<String>), AccessError> {
        let requested: Vec<String> = segments(request)?.into_iter().map(String::from).collect();
        self.check(&requested, request, listing)?;
        let joined = requested
            .iter()
            .fold(self.root.clone(), |acc, p| acc.join(p));
        let canonical = fs::canonicalize(&joined).map_err(|e| match e.kind() {
            std::io::ErrorKind::NotFound => AccessError::NotFound(request.to_string()),
            _ => AccessError::Io(format!("{request}: {e}")),
        })?;
        let resolved = self.inside(&canonical, request)?;
        self.check(&resolved, request, listing)?;
        Ok((canonical, resolved))
    }

    /// The entries of an allowed folder (or a folder on the way to an allowed prefix), sorted by path.
    /// Entries that are forbidden, not allowed, or symlinks escaping the vault are left out.
    pub fn list(&self, request: &str) -> Result<Vec<Entry>, AccessError> {
        let (dir, base) = self.resolve(request, true)?;
        if !dir.is_dir() {
            return Err(AccessError::NotADirectory(request.to_string()));
        }
        let read = fs::read_dir(&dir).map_err(|e| AccessError::Io(format!("{request}: {e}")))?;
        let mut entries = Vec::new();
        for item in read.flatten() {
            let Some(name) = item.file_name().to_str().map(String::from) else {
                continue;
            };
            let mut path = base.clone();
            path.push(name);
            let shown = path.join("/");
            // Each entry passes the same rules as a direct request (symlinks included).
            let Ok((target, _)) = self.resolve(&shown, true) else {
                // A folder that can be read but not entered lists names it can't check: an error,
                // never an empty folder.
                match fs::symlink_metadata(dir.join(item.file_name())) {
                    Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => {
                        return Err(AccessError::Io(format!("{request}: {e}")));
                    }
                    _ => continue,
                }
            };
            let Ok(meta) = fs::metadata(&target) else {
                continue;
            };
            let kind = if meta.is_dir() {
                EntryKind::Directory
            } else {
                EntryKind::File
            };
            entries.push(Entry {
                path: shown,
                kind,
                size: if meta.is_dir() { 0 } else { meta.len() },
            });
        }
        entries.sort_by(|a, b| a.path.cmp(&b.path));
        Ok(entries)
    }

    /// The UTF-8 text of an allowed file, up to the size limit.
    pub fn read_text(&self, request: &str) -> Result<String, AccessError> {
        let (file, _) = self.resolve(request, false)?;
        let meta = fs::metadata(&file).map_err(|e| AccessError::Io(format!("{request}: {e}")))?;
        if !meta.is_file() {
            return Err(AccessError::NotAFile(request.to_string()));
        }
        let too_large = |size| AccessError::TooLarge {
            path: request.to_string(),
            size,
            limit: self.max_bytes,
        };
        if meta.len() > self.max_bytes {
            return Err(too_large(meta.len()));
        }
        // Read at most limit + 1 bytes: the file may grow between the size check and the read.
        let mut bytes = Vec::new();
        fs::File::open(&file)
            .and_then(|f| f.take(self.max_bytes + 1).read_to_end(&mut bytes))
            .map_err(|e| AccessError::Io(format!("{request}: {e}")))?;
        if bytes.len() as u64 > self.max_bytes {
            return Err(too_large(bytes.len() as u64));
        }
        String::from_utf8(bytes).map_err(|_| AccessError::NotText(request.to_string()))
    }
}

pub mod document;
pub mod external;
mod git;
pub mod settings;
pub use document::{DocumentKind, LocalDocument};
pub use git::{
    ChangedFile, Commit, CommitDetail, DIFF_MAX_BYTES, Diff, FILES_MAX, FileStatus, LOG_MAX, Log,
};

#[cfg(test)]
mod tests;
