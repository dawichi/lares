//! A folder that can be listed but not entered must be an error, never an empty listing. Unix only.
#![cfg(unix)]

use lares_vault_access::Vault;
use std::{fs, os::unix::fs::PermissionsExt, path::Path};

/// Runs `body` with `path` at `mode`, and restores it before any assertion can panic.
fn with_mode<T>(path: &Path, mode: u32, body: impl FnOnce() -> T) -> T {
    let before = fs::metadata(path).unwrap().permissions();
    fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
    let out = body();
    fs::set_permissions(path, before).unwrap();
    out
}

#[test]
fn a_folder_that_cannot_be_entered_is_an_error_not_an_empty_listing() {
    let root = std::env::temp_dir().join(format!("lares-perm-{}", std::process::id()));
    fs::create_dir_all(root.join(".lares")).unwrap();
    fs::create_dir_all(root.join("work/deep")).unwrap();
    fs::write(root.join("work/deep/plan.md"), "Invented plan.\n").unwrap();
    let vault = Vault::open(&root, &[".".into()]).unwrap();
    // Root ignores permission bits: nothing to check there.
    let ignored = with_mode(&root, 0o400, || fs::metadata(root.join("work")).is_ok());
    let nested = with_mode(&root.join("work/deep"), 0o400, || vault.list("work/deep"));
    let top = with_mode(&root, 0o400, || vault.list(""));
    let recovered = vault.list("work/deep");
    fs::remove_dir_all(&root).unwrap();
    assert_eq!(recovered.map(|entries| entries.len()), Ok(1));
    if ignored {
        return;
    }
    for result in [nested, top] {
        let error = result.expect_err("an unsearchable folder must not list");
        assert_eq!(error.kind(), "io");
        assert!(!error.to_string().contains(&*root.to_string_lossy()));
    }
}
