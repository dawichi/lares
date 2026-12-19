//! Path-rule tests on real temporary folders (no test crates: the crate stays std-only).

use super::*;
use std::sync::atomic::{AtomicUsize, Ordering};

/// A temporary folder removed on drop. Holds a vault at `vault/` and a sibling `outside/`.
struct Temp(PathBuf);

impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

static COUNTER: AtomicUsize = AtomicUsize::new(0);

fn temp() -> Temp {
    let n = COUNTER.fetch_add(1, Ordering::SeqCst);
    let dir = std::env::temp_dir().join(format!("lares-vault-access-{}-{n}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    Temp(fs::canonicalize(dir).unwrap())
}

fn write(path: &Path, text: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

/// A small vault: notes, sources with a bank export and notes, .git, node_modules, and an outside secret.
fn fixture() -> (Temp, PathBuf) {
    let t = temp();
    let v = t.0.join("vault");
    write(&v.join(".lares/manifest.yaml"), "lares: 0.0.0\n");
    write(&v.join("areas/home/status.md"), "# Home\n");
    write(&v.join("sources/bank/2026.csv"), "iban,amount\n");
    write(&v.join("sources/notes/receipt.md"), "receipt\n");
    write(&v.join(".git/config"), "[core]\n");
    write(&v.join(".lares/app/node_modules/pkg/index.js"), "x");
    write(&t.0.join("outside/secret.md"), "outside");
    (t, v)
}

fn allow(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

fn paths(entries: &[Entry]) -> Vec<&str> {
    entries.iter().map(|e| e.path.as_str()).collect()
}

#[test]
fn reads_allowed_text() {
    let (_t, v) = fixture();
    let vault = Vault::open(&v, &allow(&["."])).unwrap();
    assert_eq!(vault.read_text("areas/home/status.md").unwrap(), "# Home\n");
}

#[test]
fn refuses_unclean_requests_before_touching_the_disk() {
    let (_t, v) = fixture();
    let vault = Vault::open(&v, &allow(&["."])).unwrap();
    for bad in [
        "../outside/secret.md",
        "areas/../../outside/secret.md",
        "areas/./home/status.md",
        "/etc/passwd",
        "C:/Windows/win.ini",
        "areas\\home\\status.md",
        "areas//home/status.md",
        "areas/home/status.md\0",
    ] {
        assert!(
            matches!(vault.read_text(bad), Err(AccessError::InvalidPath(_))),
            "{bad}"
        );
    }
    // An absolute path to a real file inside the vault is refused too.
    let absolute = v.join("areas/home/status.md");
    assert!(matches!(
        vault.read_text(absolute.to_str().unwrap()),
        Err(AccessError::InvalidPath(_))
    ));
}

#[test]
fn never_serves_git_or_node_modules() {
    let (_t, v) = fixture();
    let vault = Vault::open(&v, &allow(&["."])).unwrap();
    assert!(matches!(
        vault.read_text(".git/config"),
        Err(AccessError::Forbidden(_))
    ));
    assert!(matches!(vault.list(".git"), Err(AccessError::Forbidden(_))));
    assert!(matches!(
        vault.read_text(".lares/app/node_modules/pkg/index.js"),
        Err(AccessError::Forbidden(_))
    ));
    let root = vault.list("").unwrap();
    assert!(!paths(&root).contains(&".git"));
    assert!(!paths(&vault.list(".lares/app").unwrap()).contains(&".lares/app/node_modules"));
}

#[test]
fn sources_are_off_by_default_and_opt_in_per_subfolder() {
    let (_t, v) = fixture();
    let vault = Vault::open(&v, &allow(&["."])).unwrap();
    assert!(matches!(
        vault.read_text("sources/bank/2026.csv"),
        Err(AccessError::NotAllowed(_))
    ));
    assert!(matches!(
        vault.list("sources"),
        Err(AccessError::NotAllowed(_))
    ));
    assert!(!paths(&vault.list("").unwrap()).contains(&"sources"));

    let opted = Vault::open(&v, &allow(&[".", "sources/notes"])).unwrap();
    assert_eq!(
        opted.read_text("sources/notes/receipt.md").unwrap(),
        "receipt\n"
    );
    assert!(matches!(
        opted.read_text("sources/bank/2026.csv"),
        Err(AccessError::NotAllowed(_))
    ));
    // `sources` is listable only as the way to the opted-in subfolder.
    assert_eq!(
        paths(&opted.list("sources").unwrap()),
        vec!["sources/notes"]
    );
    assert!(paths(&opted.list("").unwrap()).contains(&"sources"));

    let err = Vault::open(&v, &allow(&["sources"])).unwrap_err();
    assert!(err.to_string().contains("one subfolder at a time"));
}

#[test]
fn a_narrow_allow_list_shows_only_the_way_to_it() {
    let (_t, v) = fixture();
    let vault = Vault::open(&v, &allow(&["areas/home"])).unwrap();
    assert_eq!(paths(&vault.list("").unwrap()), vec!["areas"]);
    assert_eq!(paths(&vault.list("areas").unwrap()), vec!["areas/home"]);
    assert!(vault.read_text("areas/home/status.md").is_ok());
    assert!(matches!(
        vault.read_text(".lares/manifest.yaml"),
        Err(AccessError::NotAllowed(_))
    ));
}

#[test]
fn invalid_allow_lists_and_roots_are_refused() {
    let (t, v) = fixture();
    for bad in ["../x", "/abs", ".git", "areas/node_modules", "a\\b"] {
        assert!(
            matches!(Vault::open(&v, &allow(&[bad])), Err(AccessError::Config(_))),
            "{bad}"
        );
    }
    assert!(matches!(
        Vault::open(&t.0.join("outside"), &allow(&["."])),
        Err(AccessError::Config(_))
    ));
    assert!(matches!(
        Vault::open(&t.0.join("missing"), &allow(&["."])),
        Err(AccessError::Config(_))
    ));
}

#[cfg(unix)]
#[test]
fn symlinks_are_judged_by_where_they_lead() {
    use std::os::unix::fs::symlink;
    let (t, v) = fixture();
    symlink(t.0.join("outside/secret.md"), v.join("areas/escape.md")).unwrap();
    symlink(t.0.join("outside"), v.join("areas/escape-dir")).unwrap();
    symlink(
        v.join("sources/bank/2026.csv"),
        v.join("areas/bank-link.csv"),
    )
    .unwrap();
    symlink(v.join(".git"), v.join("areas/git-link")).unwrap();
    symlink(v.join("areas/home/status.md"), v.join("areas/ok-link.md")).unwrap();
    let vault = Vault::open(&v, &allow(&["."])).unwrap();
    assert!(matches!(
        vault.read_text("areas/escape.md"),
        Err(AccessError::OutsideVault(_))
    ));
    assert!(matches!(
        vault.read_text("areas/escape-dir/secret.md"),
        Err(AccessError::OutsideVault(_))
    ));
    assert!(matches!(
        vault.read_text("areas/bank-link.csv"),
        Err(AccessError::NotAllowed(_))
    ));
    assert!(matches!(
        vault.read_text("areas/git-link/config"),
        Err(AccessError::Forbidden(_))
    ));
    assert_eq!(vault.read_text("areas/ok-link.md").unwrap(), "# Home\n");
    // Listings leave out the links that a direct read would refuse.
    assert_eq!(
        paths(&vault.list("areas").unwrap()),
        vec!["areas/home", "areas/ok-link.md"]
    );
}

#[cfg(unix)]
#[test]
fn a_symlinked_vault_root_is_resolved_once() {
    use std::os::unix::fs::symlink;
    let (t, v) = fixture();
    symlink(&v, t.0.join("vault-link")).unwrap();
    let vault = Vault::open(&t.0.join("vault-link"), &allow(&["."])).unwrap();
    assert_eq!(vault.root(), v.as_path());
    assert!(vault.read_text("areas/home/status.md").is_ok());
}

#[test]
fn size_limit_and_text_only() {
    let (_t, v) = fixture();
    write(&v.join("areas/big.md"), &"x".repeat(101));
    write(&v.join("areas/exact.md"), &"x".repeat(100));
    fs::write(v.join("areas/binary.bin"), [0xff, 0xfe, 0x00]).unwrap();
    let vault = Vault::with_limit(&v, &allow(&["."]), 100).unwrap();
    assert_eq!(
        vault.read_text("areas/big.md"),
        Err(AccessError::TooLarge {
            path: "areas/big.md".into(),
            size: 101,
            limit: 100
        })
    );
    assert_eq!(vault.read_text("areas/exact.md").unwrap().len(), 100);
    assert!(matches!(
        vault.read_text("areas/binary.bin"),
        Err(AccessError::NotText(_))
    ));
    assert!(matches!(
        vault.read_text("areas"),
        Err(AccessError::NotAFile(_))
    ));
    assert!(matches!(
        vault.list("areas/exact.md"),
        Err(AccessError::NotADirectory(_))
    ));
    assert!(matches!(
        vault.read_text("areas/missing.md"),
        Err(AccessError::NotFound(_))
    ));
    assert_eq!(DEFAULT_MAX_BYTES, 20 * 1024 * 1024);
}

#[test]
fn listings_are_sorted_with_kinds_and_sizes() {
    let (_t, v) = fixture();
    let vault = Vault::open(&v, &allow(&["."])).unwrap();
    let entries = vault.list("areas/home").unwrap();
    assert_eq!(
        entries,
        vec![Entry {
            path: "areas/home/status.md".into(),
            kind: EntryKind::File,
            size: 7
        }]
    );
    let root = vault.list(".").unwrap();
    assert_eq!(paths(&root), vec![".lares", "areas"]);
    assert!(root.iter().all(|e| e.kind == EntryKind::Directory));
}

/// Real Git on a vault whose path has spaces, inside an outer repository: the vault's own `.git` is
/// read through the checked folder, and a vault without one never falls back to the repository around it.
#[test]
fn git_history_uses_the_vaults_own_git_folder_only() {
    use std::process::Command;
    let t = temp();
    let git = |dir: &Path, args: &[&str]| {
        let mut command = Command::new("git");
        command.env_clear();
        for key in ["PATH", "SystemRoot", "SYSTEMROOT"] {
            if let Some(value) = std::env::var_os(key) {
                command.env(key, value);
            }
        }
        let out = command
            .current_dir(dir)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env(
                "GIT_CONFIG_GLOBAL",
                if cfg!(windows) { "NUL" } else { "/dev/null" },
            )
            .args([
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.invalid",
                "-c",
                "commit.gpgsign=false",
            ])
            .args(args)
            .output()
            .expect("git runs");
        assert!(
            out.status.success(),
            "git {args:?}: {}",
            String::from_utf8_lossy(&out.stderr)
        );
    };
    // An outer repository with a commit, around a vault whose path contains spaces.
    git(&t.0, &["init", "-q"]);
    write(&t.0.join("outer.md"), "outer\n");
    git(&t.0, &["add", "-A"]);
    git(&t.0, &["commit", "-q", "-m", "outer commit"]);
    let v = t.0.join("my vault with spaces");
    write(&v.join(".lares/manifest.yaml"), "lares: 0.0.0\n");
    write(&v.join("areas/home/status.md"), "# Home\n");
    let vault = Vault::open(&v, &allow(&["."])).unwrap();
    // No `.git` of its own: no history, and the outer repository is not read.
    let none = vault.git_log(0, 10).unwrap();
    assert!(!none.repository && none.commits.is_empty());
    // With its own repository: only its commits show.
    git(&v, &["init", "-q"]);
    git(&v, &["add", "-A"]);
    git(&v, &["commit", "-q", "-m", "vault commit"]);
    let log = vault.git_log(0, 10).unwrap();
    assert!(log.repository);
    assert_eq!(log.commits.len(), 1);
    assert_eq!(log.commits[0].subject, "vault commit");
    let detail = vault.git_commit(&log.commits[0].oid).unwrap();
    assert_eq!(detail.commit.subject, "vault commit");
    assert!(
        detail
            .files
            .iter()
            .any(|f| f.path == "areas/home/status.md")
    );
}
