//! Local documents: the one rule the desktop applies before it hands a file from the vault to the system's
//! default application, when a person activates a link to it in a note (LARES-110, `spec/ui.md` "Links").
//!
//! Nothing here reads a document's content for the UI: [`Vault::local_document`] only decides whether the file
//! may be opened, and [`Vault::open_local_document`] then starts the opener. A request is accepted only when
//! **all** of these hold, checked in this order (the first five before anything touches the disk, so a refused
//! request reveals nothing about what exists):
//!
//! - It is a clean, normalized vault-relative path with `/` separators ([`MAX_DOCUMENT_PATH`] bytes, at most
//!   [`MAX_SEGMENTS`] segments of at most [`MAX_SEGMENT`] bytes): no `.`/`..`/empty segments, trailing slash,
//!   backslash, drive or stream colon, control character, or character Windows forbids in a name.
//! - No segment is unsafe on Windows, whatever the platform the vault is on: reserved device names (`CON`,
//!   `NUL`, `COM1`…), a trailing dot or space, an 8.3 short name (`PROGRA~1`). The same vault must stay safe when
//!   it is synced to another machine.
//! - No segment is protected, ignoring case: any hidden (dot-prefixed) segment, which includes `.git` and
//!   `.lares`; `node_modules`; `private`, `restricted` and `local-only` (the folders context and search skip,
//!   `spec/contract.md`); and, like [`Vault::read_text`], a top-level `private` or `workspaces`.
//! - No folder segment is an application or package bundle (`Viewer.app`, `X.framework`…).
//! - The vault's allow-list covers the path, with the same `sources/` opt-in as every other read.
//! - The file name has one of four extensions: `pdf`, `png`, `jpg`/`jpeg`, `webp` (any case).
//!
//! Then, on the disk: no component from the vault root down is a symbolic link or, on Windows, any reparse point
//! (junction, mount point); the target is a regular file (never a folder, a device, a pipe or an `.app`
//! directory named like a file); the canonical path equals the requested one exactly (so a case-insensitive
//! volume can't alias a protected or opt-in name); and the file's first bytes carry the signature of its
//! extension. A renamed program, a script, an archive or a different image type fails here and is never opened.
//!
//! The whole check runs **twice**, the second time immediately before the opener starts, and the file's
//! identity (device and inode, or Windows timestamps, and length) must be unchanged. The opener gets the
//! canonical absolute path as its single argument, never through a shell ([`opener_command`]).
//!
//! What is not closed: a same-user process that can write inside the vault can still replace the file between
//! the second check and the moment the opener opens it (a path is all `open`, `xdg-open` and
//! `FileProtocolHandler` take), and the document's own viewer handles whatever the file really contains.
//! The second check narrows that window but cannot control what the external viewer ultimately receives.

use super::{AccessError, Vault, segments};
use std::fs::{self, File, Metadata};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};

/// The longest request, in bytes.
pub const MAX_DOCUMENT_PATH: usize = 1024;
/// The most segments a request can have.
pub const MAX_SEGMENTS: usize = 64;
/// The longest single segment, in bytes.
pub const MAX_SEGMENT: usize = 255;

/// Bytes read from the start of the file to recognise its type.
const HEAD: usize = 16;

/// Folder names that are never opened through a link, wherever they appear, ignoring case.
const PROTECTED: [&str; 6] = [
    ".git",
    ".lares",
    "node_modules",
    "private",
    "restricted",
    "local-only",
];

/// Extensions of application and package bundles: folders the system treats as one program or installer.
const BUNDLES: [&str; 15] = [
    "app",
    "appex",
    "bundle",
    "framework",
    "kext",
    "plugin",
    "xpc",
    "pkg",
    "mpkg",
    "prefpane",
    "saver",
    "wdgt",
    "workflow",
    "action",
    "component",
];

/// The file types a link may open.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DocumentKind {
    Pdf,
    Png,
    Jpeg,
    Webp,
}

impl DocumentKind {
    /// The type a file name's extension names (any case), or `None` for anything else.
    pub fn from_file_name(name: &str) -> Option<Self> {
        let (stem, extension) = name.rsplit_once('.')?;
        if stem.is_empty() {
            return None;
        }
        match extension.to_ascii_lowercase().as_str() {
            "pdf" => Some(Self::Pdf),
            "png" => Some(Self::Png),
            "jpg" | "jpeg" => Some(Self::Jpeg),
            "webp" => Some(Self::Webp),
            _ => None,
        }
    }

    /// Whether the first bytes of a file are this type's signature.
    pub fn matches(self, head: &[u8]) -> bool {
        match self {
            Self::Pdf => head.starts_with(b"%PDF-") && head.get(5).is_some_and(u8::is_ascii_digit),
            Self::Png => head.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR"),
            Self::Jpeg => head.starts_with(b"\xff\xd8\xff"),
            Self::Webp => head.len() >= 12 && &head[..4] == b"RIFF" && &head[8..12] == b"WEBP",
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Pdf => "pdf",
            Self::Png => "png",
            Self::Jpeg => "jpeg",
            Self::Webp => "webp",
        }
    }
}

/// A document that passed every check: what the opener is given.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalDocument {
    /// The canonical absolute path (equal to the vault root plus the requested segments).
    pub path: PathBuf,
    pub kind: DocumentKind,
    pub size: u64,
}

/// What must not change between the two checks: device, inode and length (Unix); timestamps and length (Windows).
type Identity = (u64, u64, u64);

#[cfg(unix)]
fn identity(meta: &Metadata) -> Identity {
    use std::os::unix::fs::MetadataExt;
    (meta.dev(), meta.ino(), meta.len())
}

#[cfg(windows)]
fn identity(meta: &Metadata) -> Identity {
    use std::os::windows::fs::MetadataExt;
    (
        meta.creation_time(),
        meta.last_write_time(),
        meta.file_size(),
    )
}

#[cfg(not(any(unix, windows)))]
fn identity(meta: &Metadata) -> Identity {
    (0, 0, meta.len())
}

/// A symbolic link, or on Windows any reparse point (junction, mount point, cloud placeholder).
fn is_link(meta: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const REPARSE_POINT: u32 = 0x400;
        if meta.file_attributes() & REPARSE_POINT != 0 {
            return true;
        }
    }
    meta.file_type().is_symlink()
}

/// Opens the file without following a final reparse point on Windows; a plain open elsewhere (the final
/// component is a regular file by the earlier `lstat`, and its identity is compared to the handle's).
fn open_file(path: &Path) -> std::io::Result<File> {
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
        fs::OpenOptions::new()
            .read(true)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .open(path)
    }
    #[cfg(not(windows))]
    {
        File::open(path)
    }
}

fn control(c: char) -> bool {
    c.is_control() || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
}

/// Reserved Windows device names (with or without an extension): `CON`, `PRN`, `AUX`, `NUL`, `COM0-9`, `LPT0-9`.
fn reserved_device(segment: &str) -> bool {
    let stem = segment
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end_matches(' ')
        .to_ascii_uppercase();
    matches!(
        stem.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || (stem.len() == 4
        && (stem.starts_with("COM") || stem.starts_with("LPT"))
        && stem.as_bytes()[3].is_ascii_digit())
        || ["COM", "LPT"].iter().any(|p| {
            stem.strip_prefix(p)
                .is_some_and(|rest| matches!(rest, "¹" | "²" | "³"))
        })
}

/// An 8.3 short name such as `PROGRA~1` or `REPORT~2.PDF`: a Windows alias of another file name.
fn short_name(segment: &str) -> bool {
    let stem = segment.rsplit_once('.').map_or(segment, |(stem, _)| stem);
    stem.rsplit_once('~').is_some_and(|(head, digits)| {
        (1..=6).contains(&head.len())
            && !digits.is_empty()
            && digits.bytes().all(|c| c.is_ascii_digit())
    })
}

/// Whether a path segment is unsafe on Windows (and so refused everywhere, for vaults that move).
fn unsafe_windows_segment(segment: &str) -> bool {
    segment.ends_with('.')
        || segment.ends_with(' ')
        || segment.chars().any(|c| control(c) || "<>\"|?*".contains(c))
        || reserved_device(segment)
        || short_name(segment)
}

fn bundle_extension(segment: &str) -> bool {
    segment
        .rsplit_once('.')
        .is_some_and(|(_, e)| BUNDLES.contains(&e.to_ascii_lowercase().as_str()))
}

/// Everything about a request that can be decided without the disk. Returns its clean segments.
fn document_segments(request: &str) -> Result<Vec<String>, AccessError> {
    let invalid = || AccessError::InvalidPath(request.to_string());
    let protected = || AccessError::NotAllowed(request.to_string());
    if request.is_empty() || request.len() > MAX_DOCUMENT_PATH || request.ends_with('/') {
        return Err(invalid());
    }
    let parts = segments(request)?;
    if parts.is_empty() || parts.len() > MAX_SEGMENTS {
        return Err(invalid());
    }
    if parts
        .iter()
        .any(|p| p.len() > MAX_SEGMENT || unsafe_windows_segment(p))
    {
        return Err(invalid());
    }
    let (name, folders) = parts.split_last().ok_or_else(invalid)?;
    if parts
        .iter()
        .any(|p| p.starts_with('.') || PROTECTED.iter().any(|name| p.eq_ignore_ascii_case(name)))
    {
        return Err(protected());
    }
    if folders.iter().any(|p| bundle_extension(p)) || bundle_extension(name) {
        return Err(protected());
    }
    Ok(parts.into_iter().map(String::from).collect())
}

/// What the first check found: the document and the identity of its file.
struct Checked {
    document: LocalDocument,
    identity: Identity,
}

impl Vault {
    /// The shared allow-list, with `sources` matched ignoring case so a differently-cased folder can't
    /// slip past the opt-in on a case-sensitive disk.
    fn allow_document(&self, parts: &[String], request: &str) -> Result<(), AccessError> {
        let mut folded = parts.to_vec();
        if let Some(first) = folded.first_mut()
            && first.eq_ignore_ascii_case("sources")
        {
            *first = "sources".into();
        }
        self.check(&folded, request, false)
    }

    fn check_document(&self, request: &str) -> Result<Checked, AccessError> {
        let parts = document_segments(request)?;
        self.allow_document(&parts, request)?;
        let name = parts.last().map(String::as_str).unwrap_or_default();
        let kind = DocumentKind::from_file_name(name)
            .ok_or_else(|| AccessError::Unsupported(request.to_string()))?;

        // Walk from the vault root: every component must be a real folder, the last a regular file.
        let mut current = self.root.clone();
        let mut last = None;
        for (index, part) in parts.iter().enumerate() {
            current.push(part);
            let meta = fs::symlink_metadata(&current).map_err(|e| match e.kind() {
                std::io::ErrorKind::NotFound => AccessError::NotFound(request.to_string()),
                _ => AccessError::Io(format!("{request}: {e}")),
            })?;
            if is_link(&meta) {
                return Err(AccessError::Link(request.to_string()));
            }
            if index + 1 < parts.len() {
                if !meta.is_dir() {
                    return Err(AccessError::NotADirectory(request.to_string()));
                }
            } else if !meta.is_file() {
                return Err(AccessError::NotAFile(request.to_string()));
            }
            last = Some(meta);
        }
        let meta = last.ok_or_else(|| AccessError::InvalidPath(request.to_string()))?;
        let canonical = fs::canonicalize(&current).map_err(|e| match e.kind() {
            std::io::ErrorKind::NotFound => AccessError::NotFound(request.to_string()),
            _ => AccessError::Io(format!("{request}: {e}")),
        })?;
        if canonical != current {
            return Err(AccessError::Link(request.to_string()));
        }

        let mut file =
            open_file(&current).map_err(|e| AccessError::Io(format!("{request}: {e}")))?;
        let opened = file
            .metadata()
            .map_err(|e| AccessError::Io(format!("{request}: {e}")))?;
        if !opened.is_file() || is_link(&opened) {
            return Err(AccessError::NotAFile(request.to_string()));
        }
        #[cfg(unix)]
        if identity(&opened) != identity(&meta) {
            return Err(AccessError::Link(request.to_string()));
        }
        let mut head = Vec::with_capacity(HEAD);
        (&mut file)
            .take(HEAD as u64)
            .read_to_end(&mut head)
            .map_err(|e| AccessError::Io(format!("{request}: {e}")))?;
        if !kind.matches(&head) {
            return Err(AccessError::Unsupported(request.to_string()));
        }
        Ok(Checked {
            identity: identity(&opened),
            document: LocalDocument {
                path: current,
                kind,
                size: opened.len(),
            },
        })
    }

    /// Checks a request against every rule in the module documentation. Nothing is launched.
    pub fn local_document(&self, request: &str) -> Result<LocalDocument, AccessError> {
        self.check_document(request).map(|checked| checked.document)
    }

    /// Checks a request, checks it again, and hands the document to `opener`. The opener runs only if both
    /// checks pass and the file is the same one.
    pub fn open_local_document_with(
        &self,
        request: &str,
        opener: impl FnOnce(&LocalDocument) -> Result<(), AccessError>,
    ) -> Result<LocalDocument, AccessError> {
        self.open_checked(request, || {}, opener)
    }

    /// `between` runs after the first check and before the second: tests change the disk there.
    fn open_checked(
        &self,
        request: &str,
        between: impl FnOnce(),
        opener: impl FnOnce(&LocalDocument) -> Result<(), AccessError>,
    ) -> Result<LocalDocument, AccessError> {
        let first = self.check_document(request)?;
        between();
        let second = self.check_document(request)?;
        if first.identity != second.identity || first.document != second.document {
            return Err(AccessError::Link(request.to_string()));
        }
        opener(&second.document)?;
        Ok(second.document)
    }

    /// Opens a checked document in the system's default application. Never waits for it.
    pub fn open_local_document(&self, request: &str) -> Result<LocalDocument, AccessError> {
        self.open_local_document_with(request, open_with_system)
    }
}

/// A path as the opener's single argument, or `None` when it must not be handed over: not absolute, not
/// text, starting with `-` (an option), or on Windows a UNC or device path (`\\server\share`, `\\.\`).
/// The verbatim prefix `\\?\` that canonicalization adds is removed on Windows: the shell opener does not
/// take it.
pub fn opener_target(path: &str, os: &str) -> Option<String> {
    if path.is_empty() || path.contains('\0') || path.starts_with('-') {
        return None;
    }
    if os == "windows" {
        let plain = path.strip_prefix(r"\\?\").unwrap_or(path);
        let bytes = plain.as_bytes();
        let drive = bytes.len() > 3
            && bytes[0].is_ascii_alphabetic()
            && bytes[1] == b':'
            && bytes[2] == b'\\';
        return (drive && !plain.starts_with(r"\\")).then(|| plain.to_string());
    }
    path.starts_with('/').then(|| path.to_string())
}

/// The program and arguments that open a checked document in its default application, without a shell:
/// macOS `/usr/bin/open <path>`; Windows `rundll32 url.dll,FileProtocolHandler <path>`; elsewhere
/// `xdg-open <path>`. The path is the one and only variable argument.
pub fn opener_command(
    path: &str,
    os: &str,
    system_root: Option<&str>,
) -> Option<(String, Vec<String>)> {
    let target = opener_target(path, os)?;
    Some(match os {
        "macos" => ("/usr/bin/open".into(), vec![target]),
        "windows" => (
            format!(
                "{}\\System32\\rundll32.exe",
                system_root.unwrap_or("C:\\Windows")
            ),
            vec!["url.dll,FileProtocolHandler".into(), target],
        ),
        _ => ("xdg-open".into(), vec![target]),
    })
}

/// Starts a program with arguments, no shell and no standard streams. The caller owns the child.
pub fn spawn_opener(program: &str, args: &[String]) -> std::io::Result<Child> {
    Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
}

/// The default opener, for [`Vault::open_local_document_with`]: the platform's fixed program on the document's path. The child is reaped on a
/// background thread so the app never waits for the viewer or leaves a zombie.
pub fn open_with_system(document: &LocalDocument) -> Result<(), AccessError> {
    let root = std::env::var("SystemRoot").ok();
    let path = document
        .path
        .to_str()
        .ok_or_else(|| AccessError::InvalidPath("the document path".into()))?;
    let (program, args) = opener_command(path, std::env::consts::OS, root.as_deref())
        .ok_or_else(|| AccessError::InvalidPath("the document path".into()))?;
    let mut child = spawn_opener(&program, &args)
        .map_err(|e| AccessError::Io(format!("the system opener could not be started: {e}")))?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[cfg(test)]
mod tests;
