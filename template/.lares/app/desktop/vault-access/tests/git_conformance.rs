//! The shared Git conformance suite (LARES-043): the same JSON cases run here, against the TS implementation
//! and through `lares serve`. Unix only: the hostile config runs a shell script, and file modes matter.
#![cfg(unix)]

use lares_vault_access::{CommitDetail, Diff, Log, Vault};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

fn suite() -> Value {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../../fixtures/conformance/vault-git.json");
    let text = fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("conformance suite {}: {e}", path.display()));
    serde_json::from_str(&text).expect("valid JSON")
}

struct Temp(PathBuf);
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn content(value: &Value) -> Vec<u8> {
    if let Some(text) = value.as_str() {
        return text.as_bytes().to_vec();
    }
    if let Some(hex) = value["hex"].as_str() {
        return (0..hex.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
            .collect();
    }
    value["repeat"]
        .as_str()
        .unwrap()
        .repeat(value["count"].as_u64().unwrap() as usize)
        .into_bytes()
}

fn put(path: &Path, bytes: &[u8]) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, bytes).unwrap();
}

/// Git for building the fixture: no system or global config, the suite's author, a fixed date.
fn git(dir: &Path, author: &Value, date: &str, args: &[&str], stdin: Option<&[u8]>) -> String {
    let mut command = Command::new("git");
    command
        .current_dir(dir)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_AUTHOR_NAME", author["name"].as_str().unwrap())
        .env("GIT_AUTHOR_EMAIL", author["email"].as_str().unwrap())
        .env("GIT_COMMITTER_NAME", author["name"].as_str().unwrap())
        .env("GIT_COMMITTER_EMAIL", author["email"].as_str().unwrap())
        .env("GIT_AUTHOR_DATE", date)
        .env("GIT_COMMITTER_DATE", date)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = command.spawn().expect("git runs");
    if let Some(input) = stdin {
        child.stdin.take().unwrap().write_all(input).unwrap();
    }
    drop(child.stdin.take());
    let out = child.wait_with_output().unwrap();
    assert!(
        out.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8(out.stdout).unwrap().trim().to_string()
}

/// Builds the files and repositories; returns the temp folder and the commit ids by name.
fn build(suite: &Value) -> (Temp, HashMap<String, String>) {
    let dir = std::env::temp_dir().join(format!("lares-git-conformance-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    let temp = Temp(fs::canonicalize(&dir).unwrap());
    let root = &temp.0;
    for file in suite["files"].as_array().unwrap() {
        let path = root.join(file["path"].as_str().unwrap());
        put(&path, &content(&file["text"]));
        if file["executable"].as_bool() == Some(true) {
            fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
        }
    }
    let author = &suite["author"];
    let mut ids = HashMap::new();
    for repo in suite["repositories"].as_array().unwrap() {
        let dir = root.join(repo["dir"].as_str().unwrap());
        fs::create_dir_all(&dir).unwrap();
        let date0 = "2026-11-30T09:00:00+00:00";
        git(&dir, author, date0, &["init", "-q", "-b", "main"], None);
        for step in repo["steps"].as_array().unwrap() {
            let date = step["date"].as_str().unwrap_or(date0);
            match step["op"].as_str().unwrap() {
                "commit" => {
                    for (path, value) in step["write"].as_object().unwrap() {
                        put(&dir.join(path), &content(value));
                    }
                    for path in step["delete"].as_array().into_iter().flatten() {
                        fs::remove_file(dir.join(path.as_str().unwrap())).unwrap();
                    }
                    git(&dir, author, date, &["add", "-A"], None);
                    let message = step["message"].as_str().unwrap();
                    git(
                        &dir,
                        author,
                        date,
                        &["commit", "-q", "--allow-empty", "-m", message],
                        None,
                    );
                    let oid = git(&dir, author, date, &["rev-parse", "HEAD"], None);
                    ids.insert(step["id"].as_str().unwrap().to_string(), oid);
                }
                "sign" => {
                    let head = git(&dir, author, date, &["cat-file", "commit", "HEAD"], None);
                    let (headers, message) = head.split_once("\n\n").unwrap();
                    let signed = format!(
                        "{headers}\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n -----END PGP SIGNATURE-----\n\n{message}\n"
                    );
                    let oid = git(
                        &dir,
                        author,
                        date,
                        &["hash-object", "-t", "commit", "-w", "--stdin"],
                        Some(signed.as_bytes()),
                    );
                    git(&dir, author, date, &["update-ref", "HEAD", &oid], None);
                    ids.insert(step["id"].as_str().unwrap().to_string(), oid);
                }
                "branch" => {
                    git(
                        &dir,
                        author,
                        date,
                        &["checkout", "-q", "-b", step["name"].as_str().unwrap()],
                        None,
                    );
                }
                "checkout" => {
                    git(
                        &dir,
                        author,
                        date,
                        &["checkout", "-q", step["name"].as_str().unwrap()],
                        None,
                    );
                }
                "merge" => {
                    let message = step["message"].as_str().unwrap();
                    let name = step["name"].as_str().unwrap();
                    git(
                        &dir,
                        author,
                        date,
                        &["merge", "-q", "--no-ff", "-m", message, name],
                        None,
                    );
                    let oid = git(&dir, author, date, &["rev-parse", "HEAD"], None);
                    ids.insert(step["id"].as_str().unwrap().to_string(), oid);
                }
                other => panic!("unknown step {other}"),
            }
        }
    }
    for file in suite["gitFiles"].as_array().unwrap() {
        put(
            &root.join(file["path"].as_str().unwrap()),
            &content(&file["text"]),
        );
    }
    for dir in suite["gitDirs"].as_array().unwrap() {
        fs::create_dir_all(root.join(dir.as_str().unwrap())).unwrap();
    }
    let hostile = suite["hostileConfig"]
        .as_str()
        .unwrap()
        .replace("{outside}", root.join("outside").to_str().unwrap());
    let config = root.join("vault/.git/config");
    let mut text = fs::read_to_string(&config).unwrap();
    text.push_str(&hostile);
    fs::write(&config, text).unwrap();
    (temp, ids)
}

fn substitute(value: &Value, ids: &HashMap<String, String>) -> Value {
    match value {
        Value::String(s) => {
            let mut out = s.clone();
            for (name, oid) in ids {
                out = out.replace(&format!("{{{name}}}"), oid);
            }
            Value::String(out)
        }
        Value::Array(items) => Value::Array(items.iter().map(|v| substitute(v, ids)).collect()),
        Value::Object(map) => Value::Object(
            map.iter()
                .map(|(k, v)| (k.clone(), substitute(v, ids)))
                .collect(),
        ),
        other => other.clone(),
    }
}

fn commit_json(c: &lares_vault_access::Commit) -> Value {
    json!({
        "oid": c.oid, "parents": c.parents, "author": c.author, "date": c.date,
        "agent": c.agent, "subject": c.subject,
    })
}

fn log_json(log: Log) -> Value {
    json!({
        "repository": log.repository,
        "commits": log.commits.iter().map(commit_json).collect::<Vec<_>>(),
        "more": log.more,
    })
}

fn detail_json(d: CommitDetail) -> Value {
    json!({
        "commit": commit_json(&d.commit),
        "message": d.message,
        "files": d.files.iter().map(|f| json!({
            "path": f.path, "status": f.status.as_str(), "added": f.added, "deleted": f.deleted,
        })).collect::<Vec<_>>(),
        "hidden": d.hidden,
        "omitted": d.omitted,
    })
}

fn diff_json(d: Diff) -> Value {
    json!({ "path": d.path, "patch": d.patch, "truncated": d.truncated })
}

#[test]
fn shared_git_conformance_suite() {
    let suite = suite();
    let (temp, ids) = build(&suite);
    let mut failures = Vec::new();
    for raw in suite["cases"].as_array().unwrap() {
        let case = substitute(raw, &ids);
        let name = case["name"].as_str().unwrap();
        let allow: Vec<String> = case["allow"]
            .as_array()
            .map(|a| a.iter().map(|v| v.as_str().unwrap().to_string()).collect())
            .unwrap_or_else(|| vec![".".to_string()]);
        let root = temp.0.join(case["root"].as_str().unwrap_or("vault"));
        let vault = Vault::open(&root, &allow).unwrap();
        let commit = case["commit"].as_str().unwrap_or("");
        let actual = match case["op"].as_str().unwrap() {
            "log" => vault
                .git_log(
                    case["skip"].as_u64().unwrap(),
                    case["limit"].as_u64().unwrap(),
                )
                .map(log_json),
            "commit" => vault.git_commit(commit).map(detail_json),
            _ => vault
                .git_diff(commit, case["path"].as_str().unwrap())
                .map(diff_json),
        };
        match (actual, case["error"].as_str()) {
            (Ok(value), None) => {
                if let Some(bytes) = case["patchBytes"].as_u64() {
                    let patch = value["patch"].as_str().unwrap();
                    if patch.len() as u64 != bytes || value["truncated"] != case["truncated"] {
                        failures.push(format!(
                            "{name}: {} bytes, truncated {}",
                            patch.len(),
                            value["truncated"]
                        ));
                    }
                } else if value != case["result"] {
                    failures.push(format!("{name}: got {value}"));
                }
            }
            (Err(e), Some(kind))
                if e.kind() == kind
                    && case["message"].as_str().is_none_or(|m| m == e.to_string()) => {}
            (Ok(value), _) => failures.push(format!("{name}: got {value}")),
            (Err(e), _) => failures.push(format!("{name}: got {} {:?}", e.kind(), e.to_string())),
        }
    }
    if temp.0.join("outside/ran.txt").exists() {
        failures.push("the hostile config ran a program".to_string());
    }
    assert!(
        failures.is_empty(),
        "git conformance failures:\n  {}",
        failures.join("\n  ")
    );
}
