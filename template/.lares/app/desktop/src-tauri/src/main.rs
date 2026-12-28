//! Lares desktop dashboard (ADR 0005, LARES-040). Every vault read goes through `lares-vault-access`, which
//! holds all path and allow-list rules; this file only maps them to Tauri commands. The one write is the
//! dashboard's own settings file in the app's config folder, outside the vault (`settings_write`).
//!
//! Usage: lares-dashboard --vault <path> [--allow <prefix>]... [--self-test]
//!        lares-dashboard --web-self-test http://127.0.0.1:<port>/#token=<64 hex>
//! The second form is only for scripts/selftest-web.ts: it shows a local `lares serve` page in a window that
//! has no IPC at all (no capability covers it), so the web mode is tested in a real browser engine.
//! `lares dashboard` starts it with the allow-list from manifest.yaml (`dashboard.allow`, default ".").
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "macos")]
mod macos;

use lares_vault_access::external::{check_external_url, open_external};
use lares_vault_access::settings::{brain_zoom, check_settings, read_settings, write_settings};
use lares_vault_access::{AccessError, Commit, EntryKind, LocalDocument, Vault};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::process::ExitCode;
use std::time::Duration;
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};

/// Exit code of a self-test that never reported (the UI did not load or crashed).
const SELF_TEST_TIMEOUT: Duration = Duration::from_secs(120);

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
#[serde(rename_all = "camelCase")]
struct LaunchInfo {
    mode: &'static str,
    allow: Vec<String>,
    brain_scope: Option<String>,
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

#[derive(Serialize)]
struct CommitDto {
    oid: String,
    parents: Vec<String>,
    author: String,
    date: String,
    agent: Option<String>,
    subject: String,
}

impl From<Commit> for CommitDto {
    fn from(c: Commit) -> Self {
        Self {
            oid: c.oid,
            parents: c.parents,
            author: c.author,
            date: c.date,
            agent: c.agent,
            subject: c.subject,
        }
    }
}

#[derive(Serialize)]
struct LogDto {
    repository: bool,
    commits: Vec<CommitDto>,
    more: bool,
}

#[derive(Serialize)]
struct FileDto {
    path: String,
    status: &'static str,
    added: Option<u64>,
    deleted: Option<u64>,
}

#[derive(Serialize)]
struct CommitDetailDto {
    commit: CommitDto,
    message: String,
    files: Vec<FileDto>,
    hidden: usize,
    omitted: usize,
}

#[derive(Serialize)]
struct DiffDto {
    path: String,
    patch: String,
    truncated: bool,
}

/// Git reads run Git and may take a while: off the main thread, so the window stays responsive.
async fn blocking<T: Send + 'static>(
    launch: &Launch,
    read: impl FnOnce(&Vault) -> Result<T, AccessError> + Send + 'static,
) -> Result<T, String> {
    let vault = launch.vault.clone();
    tauri::async_runtime::spawn_blocking(move || read(&vault).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn vault_git_log(launch: State<'_, Launch>, skip: u64, limit: u64) -> Result<LogDto, String> {
    let log = blocking(&launch, move |v| v.git_log(skip, limit)).await?;
    Ok(LogDto {
        repository: log.repository,
        commits: log.commits.into_iter().map(CommitDto::from).collect(),
        more: log.more,
    })
}

#[tauri::command]
async fn vault_git_commit(
    launch: State<'_, Launch>,
    commit: String,
) -> Result<CommitDetailDto, String> {
    let detail = blocking(&launch, move |v| v.git_commit(&commit)).await?;
    Ok(CommitDetailDto {
        commit: detail.commit.into(),
        message: detail.message,
        files: detail
            .files
            .into_iter()
            .map(|f| FileDto {
                path: f.path,
                status: f.status.as_str(),
                added: f.added,
                deleted: f.deleted,
            })
            .collect(),
        hidden: detail.hidden,
        omitted: detail.omitted,
    })
}

#[tauri::command]
async fn vault_git_diff(
    launch: State<'_, Launch>,
    commit: String,
    path: String,
) -> Result<DiffDto, String> {
    let diff = blocking(&launch, move |v| v.git_diff(&commit, &path)).await?;
    Ok(DiffDto {
        path: diff.path,
        patch: diff.patch,
        truncated: diff.truncated,
    })
}

/// The app's own settings folder, outside the vault (spec/ui.md, Settings).
fn settings_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_config_dir().map_err(|e| e.to_string())
}

/// The dashboard's preferences: a small JSON object (the UI checks every value again), `{}` only when there is no file
/// yet, and an error when the file is there but can't be read, so the UI never saves over it.
#[tauri::command]
fn settings_read(app: AppHandle) -> Result<String, String> {
    read_settings(&settings_dir(&app)?)
}

/// The page zoom this brain's settings ask for, as the factor the webview takes (1.0 is 100%). The value was already
/// checked (`check_settings`): the grammar of `b.<scope>.zoom` allows 50 to 200 in steps of 10, and no entry, a brain
/// that can't be identified or any other brain's entry is the default.
fn zoom_factor(scope: Option<&str>, settings: &serde_json::Map<String, serde_json::Value>) -> f64 {
    let percent = scope.map_or(100, |scope| {
        brain_zoom(
            scope,
            settings.iter().map(|(k, v)| (k.as_str(), v.as_str())),
        )
    });
    f64::from(percent) / 100.0
}

/// Replaces the preferences file. The only write the dashboard makes, and never inside the vault. The window's zoom
/// is a per-brain setting of this file, so a saved file also sets the zoom of the window that saved it: the page
/// can't zoom itself (the capability has no webview permission), and no command exists only for that.
#[tauri::command]
fn settings_write(
    app: AppHandle,
    launch: State<'_, Launch>,
    window: tauri::WebviewWindow,
    settings: String,
) -> Result<(), String> {
    let value: serde_json::Value = serde_json::from_str(&settings).map_err(|e| e.to_string())?;
    let map = value.as_object().ok_or("settings must be a JSON object")?;
    check_settings(
        settings.len(),
        map.iter().map(|(k, v)| (k.as_str(), v.as_str())),
    )?;
    let text = serde_json::to_string(map).map_err(|e| e.to_string())?;
    write_settings(&settings_dir(&app)?, &text)?;
    let scope = brain_scope(launch.vault.root());
    // A zoom that can't be applied leaves the saved choice in place; the next start applies it.
    let _ = window.set_zoom(zoom_factor(scope.as_deref(), map));
    Ok(())
}

/// The saved zoom of this brain, applied to the window before the page asks for anything. The file is the app's
/// own but anyone can edit it, so the zoom is read entry by entry, the way the page reads it: this brain's `zoom`
/// entry counts only if its key and value pass the grammar (`brain_zoom`), whatever else the file holds. A file
/// that can't be read or isn't an object leaves the default.
fn apply_saved_zoom(app: &AppHandle, window: &tauri::WebviewWindow, vault: &Vault) {
    let Ok(dir) = settings_dir(app) else { return };
    let Ok(text) = read_settings(&dir) else {
        return;
    };
    let Ok(serde_json::Value::Object(map)) = serde_json::from_str(&text) else {
        return;
    };
    let scope = brain_scope(vault.root());
    let _ = window.set_zoom(zoom_factor(scope.as_deref(), &map));
}

/// Opens an https link from a note in the system browser (ADR 0020). The URL must pass the shared rule
/// (`vault-access/src/external.rs`); anything else is refused. In a self-test the rule runs and nothing opens.
#[tauri::command]
fn open_external_link(launch: State<'_, Launch>, url: String) -> Result<bool, String> {
    if launch.self_test {
        check_external_url(&url)?;
        return Ok(false);
    }
    open_external(&url)?;
    Ok(true)
}

/// What the UI gets for every refused document, whatever the reason: it never learns whether a private or
/// protected file exists, only that this link does not open.
const DOCUMENT_REFUSED: &str = "this document cannot be opened";

/// The rules and the opener for `open_local_document`, with the opener injected so tests can stub it.
/// A self-test checks the request and returns `false` without ever calling the opener; otherwise `true`
/// means the opener was started. Every error is the same generic message.
fn local_document_result(
    vault: &Vault,
    path: &str,
    self_test: bool,
    opener: impl FnOnce(&LocalDocument) -> Result<(), AccessError>,
) -> Result<bool, String> {
    if self_test {
        return vault
            .local_document(path)
            .map(|_| false)
            .map_err(|_| DOCUMENT_REFUSED.to_string());
    }
    vault
        .open_local_document_with(path, opener)
        .map(|_| true)
        .map_err(|_| DOCUMENT_REFUSED.to_string())
}

/// Opens a PDF or image linked from a note in the system's default application (LARES-110). The path is
/// vault-relative and passes `vault-access/src/document.rs`; anything else is refused with one generic message.
/// It runs off the main thread: the check reads the file's first bytes, which may be on a slow disk.
#[tauri::command]
async fn open_local_document(launch: State<'_, Launch>, path: String) -> Result<bool, String> {
    let vault = launch.vault.clone();
    let self_test = launch.self_test;
    tauri::async_runtime::spawn_blocking(move || {
        local_document_result(&vault, &path, self_test, |document| {
            lares_vault_access::document::open_with_system(document)
        })
    })
    .await
    .map_err(|_| DOCUMENT_REFUSED.to_string())?
}

/// The dashboard window stays on its own embedded pages: any other navigation (a link that escaped the UI's
/// handler, a redirect) is cancelled. External links go through `open_external_link` instead.
fn is_app_url(url: &tauri::Url) -> bool {
    url.scheme() == "tauri" || (url.scheme() == "http" && url.host_str() == Some("tauri.localhost"))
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
        brain_scope: brain_scope(launch.vault.root()),
    }
}

fn brain_scope(root: &std::path::Path) -> Option<String> {
    let path = normalize_windows_prefix(root.to_str()?);
    Some(brain_scope_path(&path))
}

fn brain_scope_path(path: &str) -> String {
    let mut hash = 0xcbf29ce484222325_u64;
    for byte in b"lares-brain\0folder\0"
        .iter()
        .copied()
        .chain(path.as_bytes().iter().copied())
    {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

fn normalize_windows_prefix(path: &str) -> String {
    path.strip_prefix(r"\\?\UNC\")
        .map(|tail| format!(r"\\{tail}"))
        .or_else(|| path.strip_prefix(r"\\?\").map(str::to_owned))
        .unwrap_or_else(|| path.to_owned())
}

#[cfg(test)]
mod brain_scope_tests {
    use super::{brain_scope, brain_scope_path, normalize_windows_prefix};
    use serde::Deserialize;
    use std::path::Path;

    #[derive(Deserialize)]
    struct Fixture {
        vectors: Vec<Vector>,
    }
    #[derive(Deserialize)]
    struct Vector {
        platform: String,
        path: String,
        scope: String,
    }

    #[test]
    fn matches_shared_posix_vectors_and_distinguishes_folders() {
        let fixture: Fixture = serde_json::from_str(include_str!(
            "../../../../../../fixtures/conformance/brain-scope.json"
        ))
        .unwrap();
        let vectors = fixture.vectors;
        for vector in &vectors {
            let path = if vector.platform == "windows" {
                if vector.path.starts_with(r"\") {
                    normalize_windows_prefix(&format!(r"\\?\UNC\{}", &vector.path[2..]))
                } else {
                    normalize_windows_prefix(&format!(r"\\?\{}", vector.path))
                }
            } else {
                vector.path.clone()
            };
            let actual = if vector.platform == "windows" {
                brain_scope_path(&path)
            } else {
                brain_scope(Path::new(&path)).unwrap()
            };
            assert_eq!(actual, vector.scope);
        }
        assert_ne!(vectors[0].scope, vectors[1].scope);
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
    title: String,
    vault: PathBuf,
    allow: Vec<String>,
    self_test: bool,
}

/// `--web-self-test`: only a loopback `lares serve` address with its token is accepted.
fn web_self_test_url(url: &str) -> Result<String, String> {
    let rest = url
        .strip_prefix("http://127.0.0.1:")
        .ok_or("--web-self-test needs http://127.0.0.1:<port>/#token=…")?;
    let (port, token) = rest
        .split_once("/#token=")
        .ok_or("--web-self-test needs …/#token=<token>")?;
    let port_ok = !port.is_empty() && port.len() <= 5 && port.chars().all(|c| c.is_ascii_digit());
    let token_ok = token.len() == 64 && token.chars().all(|c| c.is_ascii_hexdigit());
    if port_ok && token_ok {
        Ok(url.to_string())
    } else {
        Err("--web-self-test: not a lares serve address".into())
    }
}

fn parse_args(args: impl IntoIterator<Item = String>) -> Result<Args, String> {
    let mut title = String::from("Lares");
    let mut vault = None;
    let mut allow = Vec::new();
    let mut self_test = false;
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--title" => title = args.next().ok_or("--title needs a label")?,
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
        title,
        vault,
        allow,
        self_test,
    })
}

fn self_test_timer() {
    std::thread::spawn(|| {
        std::thread::sleep(SELF_TEST_TIMEOUT);
        eprintln!("lares-dashboard: self-test timed out (the UI never reported)");
        std::process::exit(1);
    });
}

fn run_web_self_test(url: &str) -> ExitCode {
    let url = match web_self_test_url(url)
        .and_then(|u| u.parse::<tauri::Url>().map_err(|e| e.to_string()))
    {
        Ok(url) => url,
        Err(message) => {
            eprintln!("lares-dashboard: {message}");
            return ExitCode::from(2);
        }
    };
    self_test_timer();
    // No invoke handler and no capability for this window: the page is exactly what a browser would get.
    let result = tauri::Builder::default()
        .setup(move |app| {
            WebviewWindowBuilder::new(app, "web-self-test", WebviewUrl::External(url.clone()))
                .title("Lares web self-test")
                // A background test window still needs timers while walking the UI.
                .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
                // The same size as the dashboard window, so both self-tests see the same layout.
                .inner_size(1100.0, 760.0)
                .incognito(true)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!());
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("lares-dashboard: {error}");
            ExitCode::FAILURE
        }
    }
}

fn main() -> ExitCode {
    let raw: Vec<String> = std::env::args().skip(1).collect();
    if raw.first().map(String::as_str) == Some("--web-self-test") {
        return match raw.get(1) {
            Some(url) if raw.len() == 2 => run_web_self_test(url),
            _ => {
                eprintln!("lares-dashboard: --web-self-test <url>");
                ExitCode::from(2)
            }
        };
    }
    #[cfg(target_os = "macos")]
    let parsed = if raw.iter().all(|arg| arg.starts_with("-psn_")) {
        macos::from_bundle()
    } else {
        parse_args(raw)
    };
    #[cfg(not(target_os = "macos"))]
    let parsed = parse_args(raw);
    let args = match parsed {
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
        self_test_timer();
    }
    let title = args.title;
    let launch = Launch {
        vault,
        allow: args.allow,
        self_test: args.self_test,
    };
    let result = tauri::Builder::default()
        .setup(move |app| {
            // The one dashboard window: the embedded UI, no persistent web data (incognito).
            let window =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                    .title(title)
                    .on_navigation(is_app_url)
                    .inner_size(1100.0, 760.0)
                    .incognito(true)
                    .build()?;
            // This brain's saved zoom, before the page's first paint (Settings, Appearance).
            apply_saved_zoom(app.handle(), &window, &app.state::<Launch>().vault);
            Ok(())
        })
        .manage(launch)
        .invoke_handler(tauri::generate_handler![
            vault_list,
            vault_read_text,
            vault_git_log,
            vault_git_commit,
            vault_git_diff,
            launch_info,
            settings_read,
            settings_write,
            open_external_link,
            open_local_document,
            self_test_report
        ])
        .build(tauri::generate_context!());
    match result {
        Ok(app) => {
            app.run(|_app, _event| {
                #[cfg(target_os = "macos")]
                if let tauri::RunEvent::Reopen { .. } = _event
                    && let Some(window) = _app.get_webview_window("main")
                {
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            });
            ExitCode::SUCCESS
        }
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
    fn zoom_follows_the_settings_of_this_brain_only() {
        let settings = |text: &str| -> serde_json::Map<String, serde_json::Value> {
            serde_json::from_str::<serde_json::Value>(text)
                .unwrap()
                .as_object()
                .unwrap()
                .clone()
        };
        let mine = Some("0123456789abcdef");
        let file = settings(
            r#"{"theme":"dark","b.0123456789abcdef.zoom":"130","b.fedcba9876543210.zoom":"60"}"#,
        );
        assert!((zoom_factor(mine, &file) - 1.3).abs() < f64::EPSILON);
        assert!((zoom_factor(Some("fedcba9876543210"), &file) - 0.6).abs() < f64::EPSILON);
        assert!((zoom_factor(Some("1111111111111111"), &file) - 1.0).abs() < f64::EPSILON);
        assert!((zoom_factor(None, &file) - 1.0).abs() < f64::EPSILON);
        assert!((zoom_factor(mine, &settings("{}")) - 1.0).abs() < f64::EPSILON);
        // A value outside the grammar is the default, never a factor the webview would take.
        for bad in ["40", "210", "125", "0", "-100", "1e2", "abc", ""] {
            let file = settings(&format!(r#"{{"b.0123456789abcdef.zoom":"{bad}"}}"#));
            assert!(
                (zoom_factor(mine, &file) - 1.0).abs() < f64::EPSILON,
                "{bad}"
            );
        }
    }

    #[test]
    fn arguments() {
        let parse = |a: &[&str]| parse_args(a.iter().map(|s| s.to_string()));
        assert_eq!(
            parse(&["--vault", "/v"]).unwrap(),
            Args {
                title: "Lares".into(),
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
        for (url, ok) in [
            ("tauri://localhost/index.html", true),
            ("http://tauri.localhost/index.html#/agenda", true),
            ("https://example.com/", false),
            ("http://tauri.localhost.example.com/", false),
            ("file:///etc/passwd", false),
        ] {
            assert_eq!(is_app_url(&url.parse().unwrap()), ok, "{url}");
        }
        assert!(parse(&[]).is_err());
        assert!(parse(&["--vault"]).is_err());
        assert!(parse(&["--vault", "/v", "--write"]).is_err());
        let token = "a".repeat(64);
        assert!(web_self_test_url(&format!("http://127.0.0.1:4321/#token={token}")).is_ok());
        for bad in [
            format!("http://localhost:4321/#token={token}"),
            format!("https://127.0.0.1:4321/#token={token}"),
            format!("http://127.0.0.1:4321/#token={}", "a".repeat(63)),
            format!("http://127.0.0.1:43a1/#token={token}"),
            format!("http://127.0.0.1.evil.example:4321/#token={token}"),
            "file:///etc/passwd".to_string(),
        ] {
            assert!(web_self_test_url(&bad).is_err(), "{bad}");
        }
    }

    /// A fictional vault with one PDF, one renamed program, one private PDF and one link, and a stub opener.
    fn document_vault() -> (std::path::PathBuf, Vault) {
        let dir = std::env::temp_dir().join(format!("lares-dashboard-doc-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let vault = dir.join("vault");
        for (path, bytes) in [
            (".lares/manifest.yaml", b"lares: 0.0.0\n".as_slice()),
            ("areas/home/manual.pdf", b"%PDF-1.7\n%%EOF\n"),
            ("areas/home/tool.pdf", b"#!/bin/sh\necho hi\n"),
            ("private/diary.pdf", b"%PDF-1.7\n%%EOF\n"),
        ] {
            std::fs::create_dir_all(vault.join(path).parent().unwrap()).unwrap();
            std::fs::write(vault.join(path), bytes).unwrap();
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink(
            vault.join("areas/home/manual.pdf"),
            vault.join("areas/home/link.pdf"),
        )
        .unwrap();
        let opened = Vault::open(&vault, &[".".to_string()]).unwrap();
        (dir, opened)
    }

    #[test]
    fn open_local_document_opens_checks_only_in_self_test_and_refuses_with_one_message() {
        let (dir, vault) = document_vault();
        let calls = std::cell::RefCell::new(Vec::new());
        let stub = |d: &LocalDocument| {
            calls.borrow_mut().push(d.path.clone());
            Ok(())
        };
        // Normal run: the stub is the opener, and `true` means it was started once.
        assert_eq!(
            local_document_result(&vault, "areas/home/manual.pdf", false, stub),
            Ok(true)
        );
        assert_eq!(calls.borrow().len(), 1);
        assert!(calls.borrow()[0].ends_with("areas/home/manual.pdf"));
        // Self-test: the same rules run, nothing is launched, and the answer is `false`.
        assert_eq!(
            local_document_result(&vault, "areas/home/manual.pdf", true, stub),
            Ok(false)
        );
        assert_eq!(calls.borrow().len(), 1);
        // Every refusal is the same generic message, in both modes, and never reaches the opener.
        let mut refused = vec![
            "private/diary.pdf",
            "areas/home/missing.pdf",
            "areas/home/tool.pdf",
            "../manual.pdf",
            "/etc/hosts",
            "file:///etc/hosts",
            "areas/home",
        ];
        if cfg!(unix) {
            refused.push("areas/home/link.pdf");
        }
        for path in refused {
            for self_test in [false, true] {
                assert_eq!(
                    local_document_result(&vault, path, self_test, stub),
                    Err(DOCUMENT_REFUSED.to_string()),
                    "{path} self-test={self_test}"
                );
            }
        }
        assert_eq!(
            calls.borrow().len(),
            1,
            "refused documents never reach the opener"
        );
        // A failing opener is the same generic error: no program name or system detail reaches the UI.
        let failing = |_: &LocalDocument| Err(AccessError::Io("/usr/bin/open: boom".into()));
        assert_eq!(
            local_document_result(&vault, "areas/home/manual.pdf", false, failing),
            Err(DOCUMENT_REFUSED.to_string())
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    /// The command ACL, from the sources: every command build.rs declares is registered in the invoke handler
    /// and granted by the one capability, and the capability grants nothing else (no plugin permission).
    #[test]
    fn the_capability_grants_exactly_the_declared_commands() {
        let quoted = |text: &str| -> Vec<String> {
            text.lines()
                .filter_map(|l| l.trim().strip_suffix(','))
                .filter_map(|l| l.strip_prefix('"'))
                .filter_map(|l| l.strip_suffix('"'))
                .map(String::from)
                .collect()
        };
        let build = include_str!("../build.rs");
        let list = &build[build.find("let commands = &[").unwrap()..];
        let declared = quoted(&list[..list.find("];").unwrap()]);
        assert!(declared.contains(&"open_local_document".to_string()));

        let source = include_str!("main.rs");
        let handler = &source[source.find("tauri::generate_handler![").unwrap()..];
        let handler = &handler[..handler.find("])").unwrap()];
        let mut registered: Vec<String> = handler
            .lines()
            .skip(1)
            .map(|l| l.trim().trim_end_matches(',').to_string())
            .filter(|l| !l.is_empty())
            .collect();
        let mut sorted = declared.clone();
        sorted.sort();
        registered.sort();
        assert_eq!(
            registered, sorted,
            "invoke handler and build.rs list the same commands"
        );

        let capability: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/main.json")).unwrap();
        assert_eq!(capability["windows"], serde_json::json!(["main"]));
        let mut granted: Vec<String> = capability["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p.as_str().unwrap().to_string())
            .collect();
        let mut expected: Vec<String> = declared
            .iter()
            .map(|c| format!("allow-{}", c.replace('_', "-")))
            .collect();
        granted.sort();
        expected.sort();
        assert_eq!(
            granted, expected,
            "the capability grants each own command and nothing more"
        );
        assert!(
            granted
                .iter()
                .all(|p| p.starts_with("allow-") && !p.contains(':'))
        );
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
            // Link chips use bundled icons: no image, favicon or preview from another host (ADR 0020).
            "img-src 'self' data:",
        ] {
            assert!(csp.contains(directive), "CSP has {directive}: {csp}");
        }
        assert!(
            !csp.contains("unsafe-eval")
                && !csp.contains("unsafe-inline")
                && !csp.contains("https:"),
            "{csp}"
        );
        assert!(config.app.with_global_tauri);
        // Lares freezes the intrinsics itself (ui/public/harden.js, with SES override taming), first of all
        // scripts; Tauri's freezePrototype would break d3/Vega through the override mistake.
        assert!(!config.app.security.freeze_prototype);
        assert!(
            config.app.windows.is_empty(),
            "windows are created in code (main.rs)"
        );
        let index = String::from_utf8(
            context
                .assets()
                .get(&"index.html".into())
                .unwrap()
                .into_owned(),
        )
        .unwrap();
        let harden = index.find("harden.js").expect("index.html loads harden.js");
        let module = index
            .find("type=\"module\"")
            .expect("index.html has the app module");
        assert!(harden < module, "harden.js comes before every other script");
        assert!(config.plugins.0.is_empty(), "no plugin configuration");
    }
}
