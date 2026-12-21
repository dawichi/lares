//! Local-document rules on real temporary folders, with fictional fixtures and stub openers (std only).

use super::*;
use std::cell::{Cell, RefCell};
use std::sync::atomic::{AtomicUsize, Ordering};

struct Temp(PathBuf);

impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

static COUNTER: AtomicUsize = AtomicUsize::new(0);

fn temp() -> Temp {
    let n = COUNTER.fetch_add(1, Ordering::SeqCst);
    let dir = std::env::temp_dir().join(format!("lares-document-{}-{n}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    Temp(fs::canonicalize(dir).unwrap())
}

fn write(path: &Path, bytes: &[u8]) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, bytes).unwrap();
}

const PDF: &[u8] = b"%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n";
const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR\0\0\0\x01\0\0\0\x01\x08\x06\0\0\0";
const JPEG: &[u8] = b"\xff\xd8\xff\xe0\0\x10JFIF\0\x01\x01\0\0\x01\0\x01\0\0\xff\xd9";
const WEBP: &[u8] = b"RIFF\x1a\0\0\0WEBPVP8 \x0e\0\0\0\0\0\0\0\0\0\0\0\0\0";

/// A fictional vault: allowed documents of every type, protected folders and an outside file.
fn fixture() -> (Temp, PathBuf) {
    let t = temp();
    let v = t.0.join("vault");
    write(&v.join(".lares/manifest.yaml"), b"lares: 0.0.0\n");
    write(&v.join("areas/home/manual.pdf"), PDF);
    write(&v.join("areas/home/plan.PDF"), PDF);
    write(&v.join("areas/home/floor.png"), PNG);
    write(&v.join("areas/home/view.jpg"), JPEG);
    write(&v.join("areas/home/view2.JPEG"), JPEG);
    write(&v.join("areas/home/photo.webp"), WEBP);
    write(&v.join("areas/home/Robin Vale tax 2026 (final).pdf"), PDF);
    write(&v.join("areas/home/résumé ; $(touch pwned) `x`.pdf"), PDF);
    write(&v.join("private/diary.pdf"), PDF);
    write(&v.join("areas/private/diary.pdf"), PDF);
    write(&v.join("areas/Restricted/scan.pdf"), PDF);
    write(&v.join("areas/local-only/scan.pdf"), PDF);
    write(&v.join("areas/.hidden/scan.pdf"), PDF);
    write(&v.join("areas/node_modules/pkg/doc.pdf"), PDF);
    write(&v.join("workspaces/client/brief.pdf"), PDF);
    write(&v.join(".git/doc.pdf"), PDF);
    write(&v.join(".lares/doc.pdf"), PDF);
    write(&v.join("sources/bank/statement.pdf"), PDF);
    write(&v.join("sources/notes/receipt.pdf"), PDF);
    write(&v.join("areas/Viewer.app/Contents/Resources/help.pdf"), PDF);
    write(&t.0.join("outside/secret.pdf"), PDF);
    (t, v)
}

fn allow(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

fn open(v: &Path, list: &[&str]) -> Vault {
    Vault::open(v, &allow(list)).unwrap()
}

/// Runs the whole open path with a recording stub: the paths the opener was asked to open.
fn opened(vault: &Vault, request: &str) -> Result<Vec<PathBuf>, AccessError> {
    let seen = RefCell::new(Vec::new());
    vault.open_local_document_with(request, |d| {
        seen.borrow_mut().push(d.path.clone());
        Ok(())
    })?;
    Ok(seen.into_inner())
}

#[test]
fn opens_each_allowed_type_with_the_canonical_path() {
    let (_t, v) = fixture();
    let vault = open(&v, &["."]);
    for (request, kind) in [
        ("areas/home/manual.pdf", DocumentKind::Pdf),
        ("areas/home/plan.PDF", DocumentKind::Pdf),
        ("areas/home/floor.png", DocumentKind::Png),
        ("areas/home/view.jpg", DocumentKind::Jpeg),
        ("areas/home/view2.JPEG", DocumentKind::Jpeg),
        ("areas/home/photo.webp", DocumentKind::Webp),
        (
            "areas/home/Robin Vale tax 2026 (final).pdf",
            DocumentKind::Pdf,
        ),
    ] {
        let document = vault.local_document(request).unwrap();
        assert_eq!(document.kind, kind, "{request}");
        assert_eq!(document.path, fs::canonicalize(v.join(request)).unwrap());
        assert!(document.size > 8);
        assert_eq!(opened(&vault, request).unwrap(), vec![document.path]);
    }
}

#[test]
fn shell_characters_in_a_name_stay_one_plain_argument() {
    let (_t, v) = fixture();
    let vault = open(&v, &["."]);
    let request = "areas/home/résumé ; $(touch pwned) `x`.pdf";
    let seen = opened(&vault, request).unwrap();
    assert_eq!(seen.len(), 1);
    let text = seen[0].to_str().unwrap().to_string();
    let (program, args) = opener_command(&text, "macos", None).unwrap();
    assert_eq!((program.as_str(), args), ("/usr/bin/open", vec![text]));
    assert!(!v.join("areas/home/pwned").exists());
}

#[test]
fn refuses_unclean_requests_before_touching_the_disk() {
    let (_t, v) = fixture();
    let vault = open(&v, &["."]);
    let long_segment = format!("areas/{}.pdf", "a".repeat(MAX_SEGMENT));
    let long_path = format!("{}x.pdf", "areas/".repeat(MAX_DOCUMENT_PATH / 6));
    let deep = format!("{}x.pdf", "a/".repeat(MAX_SEGMENTS));
    let cases: Vec<&str> = vec![
        "",
        ".",
        "/areas/home/manual.pdf",
        "/etc/passwd.pdf",
        "../outside/secret.pdf",
        "areas/../outside/secret.pdf",
        "areas/home/../home/manual.pdf",
        "areas//home/manual.pdf",
        "areas/./home/manual.pdf",
        "areas/home/manual.pdf/",
        "areas\\home\\manual.pdf",
        "C:/areas/home/manual.pdf",
        "C:manual.pdf",
        "\\\\server\\share\\manual.pdf",
        "//server/share/manual.pdf",
        "file:///areas/home/manual.pdf",
        "https://example.com/manual.pdf",
        "areas/home/manual.pdf\0.png",
        "areas/home/manual.pdf\n",
        "areas/home/man\tual.pdf",
        "areas/home/manual.pdf?download=1",
        "areas/home/manual*.pdf",
        "areas/home/a<b>.pdf",
        "areas/home/a\"b.pdf",
        "areas/home/a|b.pdf",
        "areas/home/manual.pdf.",
        "areas/home/manual.pdf ",
        "areas/home /manual.pdf",
        "areas/home/manual.pdf:Zone.Identifier",
        "areas/home/CON.pdf",
        "areas/home/a\u{202e}exe.pdf",
        "areas/home/a\u{2066}b.png",
        "areas/home/nul",
        "areas/home/Aux.png",
        "areas/home/com1.pdf",
        "areas/LPT9/manual.pdf",
        "areas/home/COM¹.pdf",
        "areas/PROGRA~1/manual.pdf",
        "areas/home/MANUAL~1.pdf",
        &long_segment,
        &long_path,
        &deep,
    ];
    for bad in cases {
        let got = opened(&vault, bad);
        assert!(
            matches!(
                got,
                Err(AccessError::InvalidPath(_)) | Err(AccessError::NotAllowed(_))
            ),
            "{bad:?} -> {got:?}"
        );
    }
}

#[test]
fn percent_encoding_and_dot_variants_are_plain_names_never_decoded() {
    let (_t, v) = fixture();
    let vault = open(&v, &["."]);
    for name in [
        "areas/%2e%2e/outside/secret.pdf",
        "areas/home/manual%2Epdf",
        "areas/...pdf",
    ] {
        let got = opened(&vault, name);
        assert!(
            matches!(
                got,
                Err(AccessError::NotFound(_)
                    | AccessError::InvalidPath(_)
                    | AccessError::Unsupported(_)
                    | AccessError::NotAllowed(_))
            ),
            "{name} -> {got:?}"
        );
    }
}

#[test]
fn missing_and_non_file_targets_are_refused() {
    let (_t, v) = fixture();
    write(&v.join("areas/home/dir.pdf/inner.txt"), b"x");
    let vault = open(&v, &["."]);
    assert!(matches!(
        opened(&vault, "areas/home/absent.pdf"),
        Err(AccessError::NotFound(_))
    ));
    assert!(matches!(
        opened(&vault, "areas/nowhere/absent.pdf"),
        Err(AccessError::NotFound(_))
    ));
    assert!(matches!(
        opened(&vault, "areas/home/dir.pdf"),
        Err(AccessError::NotAFile(_))
    ));
    assert!(matches!(
        opened(&vault, "areas/home/manual.pdf/inner.pdf"),
        Err(AccessError::NotADirectory(_))
    ));
    assert!(matches!(
        opened(&vault, "areas/home"),
        Err(AccessError::Unsupported(_))
    ));
    // A cleaned-up request for the same file still passes: the failures above leave no state behind.
    assert_eq!(opened(&vault, "areas/home/manual.pdf").unwrap().len(), 1);
}

#[test]
fn only_four_extensions_open() {
    let (_t, v) = fixture();
    for name in [
        "run.exe",
        "run.sh",
        "run.command",
        "run.app",
        "run.bat",
        "run.cmd",
        "run.ps1",
        "run.js",
        "run.jar",
        "run.dmg",
        "run.zip",
        "page.html",
        "page.htm",
        "image.svg",
        "notes.txt",
        "note.md",
        "doc.pdf.exe",
        "doc.pdf.app",
        "doc.gif",
        "doc.tiff",
        "doc.pdfx",
        "doc.",
        "doc",
        ".pdf",
    ] {
        write(&v.join("areas/home").join(name), PDF);
        let vault = open(&v, &["."]);
        let request = format!("areas/home/{name}");
        let got = opened(&vault, &request);
        assert!(
            matches!(
                got,
                Err(AccessError::Unsupported(_)
                    | AccessError::InvalidPath(_)
                    | AccessError::NotAllowed(_))
            ),
            "{request} -> {got:?}"
        );
    }
}

#[test]
fn a_renamed_program_or_wrong_type_is_never_opened() {
    let (_t, v) = fixture();
    let fakes: Vec<(&str, Vec<u8>)> = vec![
        ("elf.pdf", b"\x7fELF\x02\x01\x01\0\0\0\0\0\0\0\0\0".to_vec()),
        (
            "macho.png",
            b"\xcf\xfa\xed\xfe\x07\0\0\x01\x03\0\0\x80\x02\0\0\0".to_vec(),
        ),
        (
            "fat.jpg",
            b"\xca\xfe\xba\xbe\0\0\0\x02\0\0\0\x07\0\0\0\x03".to_vec(),
        ),
        (
            "pe.webp",
            b"MZ\x90\0\x03\0\0\0\x04\0\0\0\xff\xff\0\0".to_vec(),
        ),
        ("script.pdf", b"#!/bin/sh\necho hi\n".to_vec()),
        ("script2.png", b"#!/usr/bin/env bash\n".to_vec()),
        ("html.jpeg", b"<html><script>1</script>".to_vec()),
        (
            "svg.png",
            b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>".to_vec(),
        ),
        (
            "zip.pdf",
            b"PK\x03\x04\x14\0\0\0\x08\0\0\0\0\0\0\0".to_vec(),
        ),
        ("empty.pdf", Vec::new()),
        ("short.pdf", b"%PDF".to_vec()),
        ("nover.pdf", b"%PDF-x1.7 junk junk junk".to_vec()),
        ("late.pdf", b"\n\n%PDF-1.7\n".to_vec()),
        ("shortpng.png", b"\x89PNG\r\n\x1a\n".to_vec()),
        (
            "pngnoihdr.png",
            b"\x89PNG\r\n\x1a\n\0\0\0\x0dXXXX\0\0".to_vec(),
        ),
        (
            "riffwave.webp",
            b"RIFF\x1a\0\0\0WAVEfmt \x10\0\0\0".to_vec(),
        ),
        ("riffshort.webp", b"RIFF\0\0\0\0WEB".to_vec()),
        ("jpgshort.jpg", b"\xff\xd8".to_vec()),
        ("png-as.pdf", PNG.to_vec()),
        ("pdf-as.png", PDF.to_vec()),
        ("jpeg-as.webp", JPEG.to_vec()),
        ("webp-as.jpg", WEBP.to_vec()),
    ];
    for (name, bytes) in &fakes {
        write(&v.join("areas/home").join(name), bytes);
    }
    let vault = open(&v, &["."]);
    for (name, _) in &fakes {
        let request = format!("areas/home/{name}");
        let got = opened(&vault, &request);
        assert!(
            matches!(got, Err(AccessError::Unsupported(_))),
            "{request} -> {got:?}"
        );
    }
    // An executable bit alone does not make a real PDF a program, and does not help a fake one.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let run = v.join("areas/home/run.pdf");
        write(&run, b"#!/bin/sh\n");
        fs::set_permissions(&run, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(matches!(
            opened(&vault, "areas/home/run.pdf"),
            Err(AccessError::Unsupported(_))
        ));
    }
}

#[test]
fn signatures_match_only_their_own_type() {
    for (kind, ok) in [
        (DocumentKind::Pdf, PDF),
        (DocumentKind::Png, PNG),
        (DocumentKind::Jpeg, JPEG),
        (DocumentKind::Webp, WEBP),
    ] {
        for other in [PDF, PNG, JPEG, WEBP, b"".as_slice(), b"MZ".as_slice()] {
            let head = &other[..other.len().min(HEAD)];
            assert_eq!(kind.matches(head), other == ok, "{kind:?} {head:?}");
        }
    }
    assert_eq!(
        DocumentKind::from_file_name("a.JpG"),
        Some(DocumentKind::Jpeg)
    );
    assert_eq!(DocumentKind::from_file_name(".pdf"), None);
    assert_eq!(DocumentKind::from_file_name("pdf"), None);
    assert_eq!(DocumentKind::from_file_name("a.pdf.txt"), None);
}

#[test]
fn protected_names_are_refused_in_any_case_and_any_depth() {
    let (_t, v) = fixture();
    write(&v.join("areas/home/PRIVATE/x.pdf"), PDF);
    write(&v.join("areas/Local-Only/x.pdf"), PDF);
    write(&v.join("Private/y.pdf"), PDF);
    write(&v.join("areas/home/.attachments/x.pdf"), PDF);
    let vault = open(&v, &["."]);
    for bad in [
        "private/diary.pdf",
        "Private/y.pdf",
        "PRIVATE/diary.pdf",
        "areas/private/diary.pdf",
        "areas/home/PRIVATE/x.pdf",
        "areas/Restricted/scan.pdf",
        "areas/restricted/scan.pdf",
        "areas/local-only/scan.pdf",
        "areas/Local-Only/x.pdf",
        "areas/.hidden/scan.pdf",
        "areas/home/.attachments/x.pdf",
        "areas/node_modules/pkg/doc.pdf",
        "areas/Node_Modules/pkg/doc.pdf",
        "workspaces/client/brief.pdf",
        "Workspaces/client/brief.pdf",
        ".git/doc.pdf",
        ".GIT/doc.pdf",
        ".lares/doc.pdf",
        ".Lares/doc.pdf",
        "areas/.git/doc.pdf",
        "areas/Viewer.app/Contents/Resources/help.pdf",
        "areas/VIEWER.APP/help.pdf",
    ] {
        let got = opened(&vault, bad);
        assert!(
            matches!(
                got,
                Err(AccessError::NotAllowed(_) | AccessError::Forbidden(_))
            ),
            "{bad} -> {got:?}"
        );
    }
    // The same name as a plain word inside a file name is fine.
    write(&v.join("areas/home/private notes.pdf"), PDF);
    assert!(opened(&vault, "areas/home/private notes.pdf").is_ok());
}

#[test]
fn the_allow_list_and_the_sources_opt_in_apply() {
    let (_t, v) = fixture();
    let whole = open(&v, &["."]);
    // `.` never covers sources/, exactly as for reads.
    for bad in [
        "sources/notes/receipt.pdf",
        "sources/bank/statement.pdf",
        "Sources/notes/receipt.pdf",
        "SOURCES/notes/receipt.pdf",
    ] {
        assert!(
            matches!(opened(&whole, bad), Err(AccessError::NotAllowed(_))),
            "{bad}"
        );
    }
    let notes = open(&v, &["areas", "sources/notes"]);
    assert_eq!(
        opened(&notes, "sources/notes/receipt.pdf").unwrap().len(),
        1
    );
    for bad in [
        "sources/bank/statement.pdf",
        "Sources/notes/receipt.pdf",
        "outside.pdf",
    ] {
        let got = opened(&notes, bad);
        assert!(got.is_err(), "{bad} -> {got:?}");
    }
    // Narrower allow-lists are respected.
    write(&v.join("knowledge/guide.pdf"), PDF);
    let only_areas = open(&v, &["areas"]);
    assert!(matches!(
        opened(&only_areas, "knowledge/guide.pdf"),
        Err(AccessError::NotAllowed(_))
    ));
    assert!(opened(&only_areas, "areas/home/manual.pdf").is_ok());
    let empty = Vault::open(&v, &[]).unwrap();
    assert!(matches!(
        opened(&empty, "areas/home/manual.pdf"),
        Err(AccessError::NotAllowed(_))
    ));
}

#[test]
fn a_differently_cased_name_never_aliases_another_path() {
    let (_t, v) = fixture();
    let vault = open(&v, &["areas"]);
    // On a case-insensitive disk these resolve to the real file but are not its canonical path; on a
    // case-sensitive disk they do not exist. Either way they are refused.
    for alias in [
        "Areas/home/manual.pdf",
        "areas/Home/manual.pdf",
        "areas/home/MANUAL.pdf",
    ] {
        assert!(opened(&vault, alias).is_err(), "{alias}");
    }
}

#[cfg(unix)]
mod links {
    use super::*;
    use std::os::unix::fs::symlink;

    #[test]
    fn a_link_anywhere_on_the_way_is_refused() {
        let (t, v) = fixture();
        let outside = t.0.join("outside");
        symlink(
            v.join("areas/home/manual.pdf"),
            v.join("areas/home/inside-link.pdf"),
        )
        .unwrap();
        symlink(
            outside.join("secret.pdf"),
            v.join("areas/home/out-link.pdf"),
        )
        .unwrap();
        symlink(&outside, v.join("areas/outside-dir")).unwrap();
        symlink(v.join("areas/home"), v.join("areas/alias")).unwrap();
        symlink(Path::new("home/manual.pdf"), v.join("areas/relative.pdf")).unwrap();
        symlink(
            Path::new("../../../outside/secret.pdf"),
            v.join("areas/home/dotdot.pdf"),
        )
        .unwrap();
        symlink(v.join("areas/nowhere.pdf"), v.join("areas/dangling.pdf")).unwrap();
        symlink(v.join("areas/loop-b.pdf"), v.join("areas/loop-a.pdf")).unwrap();
        symlink(v.join("areas/loop-a.pdf"), v.join("areas/loop-b.pdf")).unwrap();
        symlink(v.join("areas/home"), v.join("areas/folder-link.pdf")).unwrap();
        symlink(v.join("private/diary.pdf"), v.join("areas/to-private.pdf")).unwrap();
        symlink(&v, v.join("areas/self")).unwrap();
        symlink(v.join("areas"), v.join("docs")).unwrap();
        let vault = open(&v, &["."]);
        for bad in [
            "areas/home/inside-link.pdf",
            "areas/home/out-link.pdf",
            "areas/outside-dir/secret.pdf",
            "areas/alias/manual.pdf",
            "areas/relative.pdf",
            "areas/home/dotdot.pdf",
            "areas/dangling.pdf",
            "areas/loop-a.pdf",
            "areas/folder-link.pdf",
            "areas/to-private.pdf",
            "areas/self/areas/home/manual.pdf",
            "docs/home/manual.pdf",
        ] {
            let got = opened(&vault, bad);
            assert!(
                matches!(
                    got,
                    Err(AccessError::Link(_)
                        | AccessError::NotFound(_)
                        | AccessError::Io(_)
                        | AccessError::NotAFile(_))
                ),
                "{bad} -> {got:?}"
            );
            assert!(got.is_err());
        }
        // The regular files the links pointed at still open: only the links are refused.
        assert!(opened(&vault, "areas/home/manual.pdf").is_ok());
    }

    #[test]
    fn a_link_to_a_vault_file_is_a_link_error_not_a_pass() {
        let (_t, v) = fixture();
        symlink(
            v.join("areas/home/manual.pdf"),
            v.join("areas/home/alias.pdf"),
        )
        .unwrap();
        let vault = open(&v, &["."]);
        assert!(matches!(
            opened(&vault, "areas/home/alias.pdf"),
            Err(AccessError::Link(_))
        ));
        assert!(matches!(
            vault.local_document("areas/home/alias.pdf"),
            Err(AccessError::Link(_))
        ));
    }

    #[test]
    fn a_vault_reached_through_a_link_still_opens_by_its_real_root() {
        let (t, v) = fixture();
        let via = t.0.join("vault-link");
        symlink(&v, &via).unwrap();
        // The root is canonicalized once at open: the link to the vault itself is the person's choice.
        let vault = open(&via, &["."]);
        assert_eq!(opened(&vault, "areas/home/manual.pdf").unwrap().len(), 1);
    }

    #[test]
    fn a_file_swapped_for_a_link_between_the_two_checks_is_refused() {
        let (t, v) = fixture();
        let vault = open(&v, &["."]);
        let launched = Cell::new(false);
        let target = v.join("areas/home/manual.pdf");
        let got = vault.open_checked(
            "areas/home/manual.pdf",
            || {
                fs::remove_file(&target).unwrap();
                symlink(t.0.join("outside/secret.pdf"), &target).unwrap();
            },
            |_| {
                launched.set(true);
                Ok(())
            },
        );
        assert!(matches!(got, Err(AccessError::Link(_))), "{got:?}");
        assert!(!launched.get());
    }

    #[test]
    fn a_folder_swapped_for_a_link_between_the_two_checks_is_refused() {
        let (t, v) = fixture();
        let vault = open(&v, &["."]);
        let launched = Cell::new(false);
        let got = vault.open_checked(
            "areas/home/manual.pdf",
            || {
                let moved = t.0.join("moved-home");
                fs::rename(v.join("areas/home"), &moved).unwrap();
                symlink(&moved, v.join("areas/home")).unwrap();
            },
            |_| {
                launched.set(true);
                Ok(())
            },
        );
        assert!(matches!(got, Err(AccessError::Link(_))), "{got:?}");
        assert!(!launched.get());
    }

    #[test]
    fn a_pipe_named_like_a_document_is_refused_without_opening_it() {
        let (_t, v) = fixture();
        let fifo = v.join("areas/home/pipe.pdf");
        let status = Command::new("/usr/bin/mkfifo").arg(&fifo).status().unwrap();
        assert!(status.success());
        let vault = open(&v, &["."]);
        // A blocking open of a pipe with no writer would hang this test: the lstat check refuses it first.
        assert!(matches!(
            opened(&vault, "areas/home/pipe.pdf"),
            Err(AccessError::NotAFile(_))
        ));
    }
}

#[test]
fn a_file_replaced_by_another_file_between_the_two_checks_is_refused() {
    let (_t, v) = fixture();
    let vault = open(&v, &["."]);
    let target = v.join("areas/home/manual.pdf");
    let launched = Cell::new(false);
    // Another valid PDF in its place: a different file, so the click no longer means what was checked.
    let got = vault.open_checked(
        "areas/home/manual.pdf",
        || {
            let spare = v.join("areas/home/spare.pdf");
            write(&spare, b"%PDF-1.4\n%%EOF\n");
            fs::rename(&spare, &target).unwrap();
        },
        |_| {
            launched.set(true);
            Ok(())
        },
    );
    assert!(got.is_err(), "{got:?}");
    assert!(!launched.get());

    // Replaced by a renamed program: the signature fails on the second check.
    let (_t2, v2) = fixture();
    let vault = open(&v2, &["."]);
    let got = vault.open_checked(
        "areas/home/manual.pdf",
        || write(&v2.join("areas/home/manual.pdf"), b"#!/bin/sh\nrm -rf x\n"),
        |_| {
            launched.set(true);
            Ok(())
        },
    );
    assert!(matches!(got, Err(AccessError::Unsupported(_))), "{got:?}");
    assert!(!launched.get());
}

#[test]
fn a_file_removed_between_the_two_checks_is_refused() {
    let (_t, v) = fixture();
    let vault = open(&v, &["."]);
    let launched = Cell::new(false);
    let got = vault.open_checked(
        "areas/home/manual.pdf",
        || fs::remove_file(v.join("areas/home/manual.pdf")).unwrap(),
        |_| {
            launched.set(true);
            Ok(())
        },
    );
    assert!(matches!(got, Err(AccessError::NotFound(_))), "{got:?}");
    assert!(!launched.get());
}

#[test]
fn a_failing_opener_is_reported_and_a_refusal_never_reaches_it() {
    let (_t, v) = fixture();
    let vault = open(&v, &["."]);
    let got = vault.open_local_document_with("areas/home/manual.pdf", |_| {
        Err(AccessError::Io("no opener".into()))
    });
    assert!(matches!(got, Err(AccessError::Io(_))));
    let calls = Cell::new(0);
    for bad in [
        "private/diary.pdf",
        "areas/home/missing.pdf",
        "../x.pdf",
        "areas/home/run.exe",
    ] {
        let _ = vault.open_local_document_with(bad, |_| {
            calls.set(calls.get() + 1);
            Ok(())
        });
    }
    assert_eq!(calls.get(), 0);
}

#[test]
fn opener_commands_are_fixed_programs_with_the_path_as_the_only_argument() {
    assert_eq!(
        opener_command("/v/a b; rm -rf $(x).pdf", "macos", None),
        Some((
            "/usr/bin/open".into(),
            vec!["/v/a b; rm -rf $(x).pdf".into()]
        ))
    );
    assert_eq!(
        opener_command("/v/doc.pdf", "linux", None),
        Some(("xdg-open".into(), vec!["/v/doc.pdf".into()]))
    );
    assert_eq!(
        opener_command(
            r"\\?\C:\Users\robin\vault\doc.pdf",
            "windows",
            Some(r"D:\Win")
        ),
        Some((
            r"D:\Win\System32\rundll32.exe".into(),
            vec![
                "url.dll,FileProtocolHandler".into(),
                r"C:\Users\robin\vault\doc.pdf".into()
            ]
        ))
    );
    assert_eq!(
        opener_command(r"C:\vault\doc.pdf", "windows", None)
            .unwrap()
            .0,
        r"C:\Windows\System32\rundll32.exe"
    );
    for (path, os) in [
        ("", "macos"),
        ("relative/doc.pdf", "macos"),
        ("-a/Applications/Calculator.app", "macos"),
        ("https://example.com/a.pdf", "macos"),
        ("file:///etc/hosts", "linux"),
        ("/v/a\0.pdf", "linux"),
        (r"\\?\UNC\server\share\doc.pdf", "windows"),
        (r"\\server\share\doc.pdf", "windows"),
        (r"\\.\C:\doc.pdf", "windows"),
        (r"\\?\GLOBALROOT\Device\x\doc.pdf", "windows"),
        (r"doc.pdf", "windows"),
        (r"C:doc.pdf", "windows"),
        (r"-C:\doc.pdf", "windows"),
        ("/v/doc.pdf", "windows"),
    ] {
        assert_eq!(opener_command(path, os, None), None, "{os} {path:?}");
    }
}

/// A real child process, no shell: a stub program records exactly the arguments it was started with.
#[cfg(unix)]
#[test]
fn the_stub_opener_receives_exactly_one_argument_and_nothing_runs_in_a_shell() {
    use std::os::unix::fs::PermissionsExt;
    let (t, v) = fixture();
    let stub = t.0.join("stub-opener");
    let log = t.0.join("stub.log");
    write(
        &stub,
        format!(
            "#!/bin/sh\nprintf '%s\\n' \"$#\" >> '{log}'\nfor a in \"$@\"; do printf '%s\\n' \"$a\" >> '{log}'; done\n",
            log = log.display()
        )
        .as_bytes(),
    );
    fs::set_permissions(&stub, fs::Permissions::from_mode(0o755)).unwrap();

    let vault = open(&v, &["."]);
    let request = "areas/home/résumé ; $(touch pwned) `x`.pdf";
    let document = vault
        .open_local_document_with(request, |d| {
            let (_, args) = opener_command(&d.path.to_string_lossy(), "linux", None).unwrap();
            spawn_opener(stub.to_str().unwrap(), &args)
                .and_then(|mut child| child.wait())
                .map(|_| ())
                .map_err(|e| AccessError::Io(e.to_string()))
        })
        .unwrap();
    let recorded = fs::read_to_string(&log).unwrap();
    let lines: Vec<&str> = recorded.lines().collect();
    assert_eq!(lines, vec!["1", document.path.to_str().unwrap()]);
    assert!(!v.join("areas/home/pwned").exists());
    assert!(!t.0.join("pwned").exists());
    assert!(spawn_opener("/nonexistent/opener", &["x".into()]).is_err());
}

#[test]
fn refusal_text_names_the_request_only_by_its_own_text() {
    let (_t, v) = fixture();
    let vault = open(&v, &["."]);
    for bad in [
        "private/diary.pdf",
        "areas/home/absent.pdf",
        "areas/home/run.exe",
    ] {
        let message = vault.local_document(bad).unwrap_err().to_string();
        assert!(!message.contains(v.to_str().unwrap()), "{message}");
    }
    assert_eq!(AccessError::Link("x".into()).kind(), "link");
    assert_eq!(
        AccessError::Unsupported("x".into()).kind(),
        "unsupported-document"
    );
}
