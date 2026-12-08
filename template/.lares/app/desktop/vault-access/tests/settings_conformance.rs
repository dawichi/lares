//! The settings rules (spec/ui.md, Settings) against the shared cases in fixtures/conformance/settings.json,
//! which the TS side (`lares serve`) runs too.

use lares_vault_access::settings::{SETTINGS_FILE, check_settings, read_settings, write_settings};
use serde_json::Value;
use std::fs;
use std::path::Path;

fn check(text: &str) -> Result<(), String> {
    let value: Value = serde_json::from_str(text).map_err(|e| e.to_string())?;
    let map = value.as_object().ok_or("not an object")?;
    check_settings(
        text.len(),
        map.iter().map(|(k, v)| (k.as_str(), v.as_str())),
    )
}

#[test]
fn shared_cases() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../../fixtures/conformance/settings.json");
    let suite: Value = serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap();
    let cases = suite["cases"].as_array().unwrap();
    assert!(cases.len() > 10);
    for case in cases {
        let text = match case["repeat"].as_u64() {
            Some(n) => format!(
                "{{{}}}",
                (0..n)
                    .map(|i| format!("\"k{i}\":\"v\""))
                    .collect::<Vec<_>>()
                    .join(",")
            ),
            None => case["text"].as_str().unwrap().to_string(),
        };
        let ok = case["ok"].as_bool().unwrap();
        assert_eq!(
            check(&text).is_ok(),
            ok,
            "{}: {:?}",
            case["name"],
            check(&text)
        );
    }
}

#[test]
fn write_then_read_replaces_the_file() {
    let dir = std::env::temp_dir().join(format!("lares-settings-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    assert_eq!(read_settings(&dir), "{}");
    write_settings(&dir, "{\"theme\":\"dark\"}").unwrap();
    assert_eq!(read_settings(&dir), "{\"theme\":\"dark\"}");
    write_settings(&dir, "{\"theme\":\"light\"}").unwrap();
    assert_eq!(read_settings(&dir), "{\"theme\":\"light\"}");
    let names: Vec<_> = fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().file_name())
        .collect();
    assert_eq!(names, vec![SETTINGS_FILE], "no temporary file is left");
    assert!(write_settings(&dir, &"x".repeat(5000)).is_err());
    fs::write(dir.join(SETTINGS_FILE), "x".repeat(5000)).unwrap();
    assert_eq!(
        read_settings(&dir),
        "{}",
        "an oversized file reads as empty"
    );
    fs::remove_dir_all(&dir).unwrap();
}
