//! Lares desktop dashboard (ADR 0005, LARES-040). Every vault read goes through `lares-vault-access`, which
//! holds all path and allow-list rules; this file only maps them to Tauri commands.
//!
//! Usage: lares-dashboard --vault <path> [--allow <prefix>]... [--self-test]
//! `lares dashboard` starts it with the allow-list from manifest.yaml (`dashboard.allow`, default ".").
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use lares_vault_access::{EntryKind, Vault};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::process::ExitCode;
use std::time::Duration;
use tauri::{AppHandle, State};

/// Exit code of a self-test that never reported (the UI did not load or crashed).
const SELF_TEST_TIMEOUT: Duration = Duration::from_secs(60);

struct Launch {
    vault: Vault,
    allow: Vec<String>,
    self_test: bool,
}

#[derive(Serialize)]
struct EntryDto {
    path: String,
    kind: &'static str,
    size: u64,
}

#[derive(Serialize)]
struct LaunchInfo {
    mode: &'static str,
    allow: Vec<String>,
}

#[derive(Serialize, Deserialize)]
struct Check {
    name: String,
    ok: bool,
    detail: String,
}

#[tauri::command]
fn vault_list(launch: State<'_, Launch>, path: String) -> Result<Vec<EntryDto>, String> {
    let entries = launch.vault.list(&path).map_err(|e| e.to_string())?;
    Ok(entries
        .into_iter()
        .map(|e| EntryDto {
            path: e.path,
            kind: match e.kind {
                EntryKind::File => "file",
                EntryKind::Directory => "directory",
            },
            size: e.size,
        })
        .collect())
}

#[tauri::command]
fn vault_read_text(launch: State<'_, Launch>, path: String) -> Result<String, String> {
    launch.vault.read_text(&path).map_err(|e| e.to_string())
}

#[tauri::command]
fn launch_info(launch: State<'_, Launch>) -> LaunchInfo {
    LaunchInfo {
        mode: if launch.self_test {
            "self-test"
        } else {
            "normal"
        },
        allow: launch.allow.clone(),
    }
}

/// Self-test only: prints the UI's checks as JSON and exits 0 when all passed, 1 otherwise.
#[tauri::command]
fn self_test_report(
    app: AppHandle,
    launch: State<'_, Launch>,
    checks: Vec<Check>,
) -> Result<(), String> {
    if !launch.self_test {
        return Err("not in self-test mode".into());
    }
    let ok = !checks.is_empty() && checks.iter().all(|c| c.ok);
    println!(
        "{}",
        serde_json::to_string_pretty(&checks).unwrap_or_default()
    );
    app.exit(if ok { 0 } else { 1 });
    Ok(())
}

#[derive(Debug, PartialEq)]
struct Args {
    vault: PathBuf,
    allow: Vec<String>,
    self_test: bool,
}

fn parse_args(args: impl IntoIterator<Item = String>) -> Result<Args, String> {
    let mut vault = None;
    let mut allow = Vec::new();
    let mut self_test = false;
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--vault" => vault = Some(PathBuf::from(args.next().ok_or("--vault needs a path")?)),
            "--allow" => allow.push(args.next().ok_or("--allow needs a vault-relative prefix")?),
            "--self-test" => self_test = true,
            other => return Err(format!("unexpected argument: {other}")),
        }
    }
    let vault =
        vault.ok_or("--vault <path> is required (start the dashboard with `lares dashboard`)")?;
    if allow.is_empty() {
        allow.push(".".into());
    }
    Ok(Args {
        vault,
        allow,
        self_test,
    })
}

fn main() -> ExitCode {
    let args = match parse_args(std::env::args().skip(1)) {
        Ok(args) => args,
        Err(message) => {
            eprintln!("lares-dashboard: {message}");
            return ExitCode::from(2);
        }
    };
    let vault = match Vault::open(&args.vault, &args.allow) {
        Ok(vault) => vault,
        Err(error) => {
            eprintln!("lares-dashboard: {error}");
            return ExitCode::from(2);
        }
    };
    if args.self_test {
        std::thread::spawn(|| {
            std::thread::sleep(SELF_TEST_TIMEOUT);
            eprintln!("lares-dashboard: self-test timed out (the UI never reported)");
            std::process::exit(1);
        });
    }
    let launch = Launch {
        vault,
        allow: args.allow,
        self_test: args.self_test,
    };
    let result = tauri::Builder::default()
        .manage(launch)
        .invoke_handler(tauri::generate_handler![
            vault_list,
            vault_read_text,
            launch_info,
            self_test_report
        ])
        .run(tauri::generate_context!());
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("lares-dashboard: {error}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn arguments() {
        let parse = |a: &[&str]| parse_args(a.iter().map(|s| s.to_string()));
        assert_eq!(
            parse(&["--vault", "/v"]).unwrap(),
            Args {
                vault: "/v".into(),
                allow: vec![".".into()],
                self_test: false
            }
        );
        assert_eq!(
            parse(&[
                "--vault",
                "/v",
                "--allow",
                "areas",
                "--allow",
                "sources/notes",
                "--self-test"
            ])
            .unwrap()
            .allow,
            vec!["areas", "sources/notes"]
        );
        assert!(parse(&[]).is_err());
        assert!(parse(&["--vault"]).is_err());
        assert!(parse(&["--vault", "/v", "--write"]).is_err());
    }

    /// What `tauri build` would produce, checked on the compiled context of this `cargo build`:
    /// release-mode assets embedded (no dev server), the strict CSP, and the capability set.
    #[test]
    fn compiled_context_matches_a_tauri_build() {
        assert!(
            !tauri::is_dev(),
            "custom-protocol must be on: the UI is embedded, never served by a dev server"
        );
        let context: tauri::Context<tauri::Wry> = tauri::generate_context!();
        let config = context.config();
        assert!(config.build.dev_url.is_none(), "no devUrl");
        assert!(
            context.assets().get(&"index.html".into()).is_some(),
            "index.html is embedded"
        );
        let csp = config
            .app
            .security
            .csp
            .as_ref()
            .map(|c| c.to_string())
            .unwrap_or_default();
        for directive in [
            "default-src 'self'",
            "script-src 'self'",
            "connect-src ipc: http://ipc.localhost",
            "object-src 'none'",
        ] {
            assert!(csp.contains(directive), "CSP has {directive}: {csp}");
        }
        assert!(
            !csp.contains("unsafe-eval") && !csp.contains("unsafe-inline"),
            "{csp}"
        );
        assert!(config.app.with_global_tauri);
        assert!(config.app.security.freeze_prototype);
        assert!(config.plugins.0.is_empty(), "no plugin configuration");
    }
}
