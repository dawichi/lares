//! The shared conformance suite (LARES-045): the same JSON cases run here, against the TS implementation and
//! through `lares serve`. Rust and TS must agree on every result, error kind and message.

use lares_vault_access::{EntryKind, Vault};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

fn suite() -> Value {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../../fixtures/conformance/vault-access.json");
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

fn build(tree: &[Value]) -> Temp {
    let dir = std::env::temp_dir().join(format!("lares-conformance-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    let temp = Temp(fs::canonicalize(&dir).unwrap());
    for node in tree {
        let path = temp.0.join(node["path"].as_str().unwrap());
        if node["dir"].as_bool() == Some(true) {
            fs::create_dir_all(&path).unwrap();
            continue;
        }
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        if let Some(target) = node["symlink"].as_str() {
            #[cfg(unix)]
            std::os::unix::fs::symlink(target, &path).unwrap();
            #[cfg(not(unix))]
            let _ = target;
            continue;
        }
        let bytes: Vec<u8> = if let Some(text) = node["text"].as_str() {
            text.as_bytes().to_vec()
        } else if let Some(hex) = node["hex"].as_str() {
            (0..hex.len())
                .step_by(2)
                .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
                .collect()
        } else {
            node["repeat"]
                .as_str()
                .unwrap()
                .repeat(node["count"].as_u64().unwrap() as usize)
                .into_bytes()
        };
        fs::write(&path, bytes).unwrap();
    }
    temp
}

fn strings(value: &Value) -> Vec<String> {
    value
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap().to_string())
        .collect()
}

#[test]
fn shared_conformance_suite() {
    let suite = suite();
    let temp = build(suite["tree"].as_array().unwrap());
    let limit = suite["limit"].as_u64().unwrap();
    let mut failures = Vec::new();

    for case in suite["opens"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        match Vault::with_limit(
            &temp.0.join(case["root"].as_str().unwrap()),
            &strings(&case["allow"]),
            limit,
        ) {
            Ok(_) => failures.push(format!("open {name}: opened, expected {}", case["error"])),
            Err(e) => {
                if e.kind() != case["error"].as_str().unwrap() {
                    failures.push(format!(
                        "open {name}: {} instead of {}",
                        e.kind(),
                        case["error"]
                    ));
                }
                if let Some(message) = case["message"].as_str()
                    && e.to_string() != message
                {
                    failures.push(format!("open {name}: message {:?}", e.to_string()));
                }
            }
        }
    }

    for case in suite["cases"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        if case["unix"].as_bool() == Some(true) && !cfg!(unix) {
            continue;
        }
        let vault =
            Vault::with_limit(&temp.0.join("vault"), &strings(&case["allow"]), limit).unwrap();
        let path = case["path"].as_str().unwrap();
        let actual: Result<Value, _> = match case["op"].as_str().unwrap() {
            "list" => vault.list(path).map(|entries| {
                Value::Array(
                    entries
                        .into_iter()
                        .map(|e| {
                            serde_json::json!({
                                "path": e.path,
                                "kind": if e.kind == EntryKind::File { "file" } else { "directory" },
                                "size": e.size,
                            })
                        })
                        .collect(),
                )
            }),
            _ => vault.read_text(path).map(Value::String),
        };
        let expected_ok = if case["op"] == "list" {
            &case["entries"]
        } else {
            &case["text"]
        };
        match (actual, case["error"].as_str()) {
            (Ok(value), None) if &value == expected_ok => {}
            (Err(e), Some(kind))
                if e.kind() == kind && Some(e.to_string().as_str()) == case["message"].as_str() => {
            }
            (Ok(value), _) => failures.push(format!("{name}: got {value}")),
            (Err(e), _) => failures.push(format!("{name}: got {} {:?}", e.kind(), e.to_string())),
        }
    }
    assert!(
        failures.is_empty(),
        "conformance failures:\n  {}",
        failures.join("\n  ")
    );
}
