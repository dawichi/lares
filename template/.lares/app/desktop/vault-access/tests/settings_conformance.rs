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
    assert!(cases.len() > 40);
    for case in cases {
        let text = match (case["repeat"].as_u64(), case["repeatSegment"].as_u64()) {
            (Some(n), _) => format!(
                "{{{}}}",
                (0..n)
                    .map(|i| format!("\"k{i}\":\"v\""))
                    .collect::<Vec<_>>()
                    .join(",")
            ),
            (None, Some(n)) => format!(
                "{{\"b.0123456789abcdef.start\":\"areas/{}\"}}",
                "a".repeat(n as usize)
            ),
            (None, None) => case["text"].as_str().unwrap().to_string(),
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

#[test]
fn brain_entries_are_checked_without_json() {
    use lares_vault_access::settings::check_brain_entry as ok;
    let hide = "b.0123456789abcdef.hide";
    let start = "b.0123456789abcdef.start";
    assert!(ok(hide, Some("none")));
    assert!(ok(hide, Some("daily,changes")));
    assert!(!ok(hide, Some("settings")));
    assert!(!ok(hide, Some("daily,daily")));
    assert!(!ok(hide, None), "a value that is not a string");
    assert!(ok(start, Some("areas/health/charts")));
    assert!(!ok(start, Some("areas/a/b/c")));
    assert!(!ok(start, Some("areas/é")), "ASCII only");
    assert!(!ok(start, Some("")));
    assert!(!ok("b.0123456789abcdef.theme", Some("dark")));
    assert!(!ok("b.0123456789abcde.hide", Some("none")));
}

#[test]
fn zoom_is_a_percent_from_50_to_200_in_steps_of_10() {
    use lares_vault_access::settings::{
        ZOOM_DEFAULT, brain_zoom, check_brain_entry as ok, parse_zoom,
    };
    let key = "b.0123456789abcdef.zoom";
    for percent in (50..=200).step_by(10) {
        assert!(ok(key, Some(&percent.to_string())), "{percent}");
        assert_eq!(parse_zoom(&percent.to_string()), Some(percent));
    }
    for bad in [
        "", "0", "40", "49", "51", "125", "210", "1000", "050", "+90", "-90", " 90", "90 ", "9e1",
        "1.5", "100%", "९०",
    ] {
        assert!(!ok(key, Some(bad)), "{bad:?}");
        assert_eq!(parse_zoom(bad), None, "{bad:?}");
    }
    assert!(!ok(key, None), "a value that is not a string");
    assert!(!ok("b.0123456789abcdef.zooms", Some("90")));
    assert!(!ok("b.0123456789abcde.zoom", Some("90")), "a short scope");
    assert!(
        !ok("zoom", Some("90")),
        "zoom is per brain, never a global key"
    );

    let entries = [
        ("theme", Some("dark")),
        ("b.fedcba9876543210.zoom", Some("60")),
        ("b.0123456789abcdef.hide", Some("none")),
        ("b.0123456789abcdef.zoom", Some("130")),
    ];
    assert_eq!(brain_zoom("0123456789abcdef", entries.iter().copied()), 130);
    assert_eq!(brain_zoom("fedcba9876543210", entries.iter().copied()), 60);
    assert_eq!(
        brain_zoom("1111111111111111", entries.iter().copied()),
        ZOOM_DEFAULT
    );
    assert_eq!(
        brain_zoom(
            "0123456789abcdef",
            [("b.0123456789abcdef.zoom", Some("300"))].into_iter()
        ),
        ZOOM_DEFAULT
    );
    assert_eq!(
        brain_zoom(
            "0123456789abcdef",
            [("b.0123456789abcdef.zoom", None)].into_iter()
        ),
        ZOOM_DEFAULT
    );
    assert_eq!(
        brain_zoom(
            "0123456789abcdef",
            [("b.0123456789abcdef.start", Some("daily"))].into_iter()
        ),
        ZOOM_DEFAULT
    );
}
