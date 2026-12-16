//! Launch Services supplies no shell environment or vault arguments. Read only the
//! installed bundle's configuration and run the fixed parser from its signed resources.
use super::Args;
use serde::Deserialize;
use std::path::PathBuf;
use std::process::Command;

#[derive(Deserialize)]
struct Binding {
    vault: PathBuf,
    bun: PathBuf,
    title: Option<String>,
}

fn load() -> Option<Args> {
    let exe = std::env::current_exe().ok()?;
    let resources = exe.parent()?.parent()?.join("Resources");
    let binding: Binding =
        serde_json::from_slice(&std::fs::read(resources.join("vault.json")).ok()?).ok()?;
    if !binding.vault.is_absolute() || !binding.bun.is_absolute() {
        return None;
    }
    let file = binding.vault.join(".lares/manifest.yaml");
    if file.canonicalize().ok()? != file || !file.is_file() {
        return None;
    }
    let output = Command::new(binding.bun)
        .current_dir(&resources)
        .env_clear()
        .env("PATH", "/usr/bin:/bin")
        .args(["--no-install", "--no-env-file", "./allow.js"])
        .arg(file)
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let allow: Vec<String> = serde_json::from_slice(&output.stdout).ok()?;
    if allow.is_empty() {
        return None;
    }
    Some(Args {
        title: binding.title.unwrap_or_else(|| "Lares".into()),
        vault: binding.vault,
        allow,
        self_test: false,
    })
}

pub(super) fn from_bundle() -> Result<Args, String> {
    if !std::env::current_exe().is_ok_and(|path| path.ends_with("Contents/MacOS/Lares")) {
        return Err("--vault <path> is required".into());
    }
    load().ok_or_else(|| {
        let _ = Command::new("/usr/bin/osascript")
            .args(["-e", r#"display alert "Lares could not open this vault" message "Check the vault location, manifest and Bun installation. Run lares dashboard --install-app from the vault to repair its app." as critical"#])
            .status();
        "Cannot load the installed dashboard configuration.".into()
    })
}
