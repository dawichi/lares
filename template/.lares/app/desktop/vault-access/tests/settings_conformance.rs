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

/// A fresh folder under the temporary folder (the test run's `TMPDIR`), named for the test.
fn scratch(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("lares-settings-{}-{name}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn write_then_read_replaces_the_file() {
    let dir = std::env::temp_dir().join(format!("lares-settings-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    assert_eq!(read_settings(&dir).unwrap(), "{}", "no folder: no file yet");
    write_settings(&dir, "{\"theme\":\"dark\"}").unwrap();
    assert_eq!(read_settings(&dir).unwrap(), "{\"theme\":\"dark\"}");
    write_settings(&dir, "{\"theme\":\"light\"}").unwrap();
    assert_eq!(read_settings(&dir).unwrap(), "{\"theme\":\"light\"}");
    let names: Vec<_> = fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().file_name())
        .collect();
    assert_eq!(names, vec![SETTINGS_FILE], "no temporary file is left");
    assert!(write_settings(&dir, &"x".repeat(5000)).is_err());
    fs::remove_dir_all(&dir).unwrap();
}

/// A file that is there but can't be used is an error, never an empty object: the dashboard saves over what it read,
/// so reading it as `{}` would drop the choices of every brain. Only a missing file is empty.
#[test]
fn only_a_missing_file_reads_as_empty() {
    let dir = scratch("absent");
    assert_eq!(read_settings(&dir).unwrap(), "{}");
    assert_eq!(read_settings(&dir.join("not-created")).unwrap(), "{}");
    // An empty file exists: the text is returned as it is and the caller refuses it as malformed.
    fs::write(dir.join(SETTINGS_FILE), "").unwrap();
    assert_eq!(read_settings(&dir).unwrap(), "");
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn an_oversized_file_is_an_error_and_is_left_as_it_is() {
    let dir = scratch("oversized");
    let path = dir.join(SETTINGS_FILE);
    let at_limit = format!("{{\"theme\":\"dark\"}}{}", " ".repeat(4096 - 16));
    assert_eq!(at_limit.len(), 4096);
    fs::write(&path, &at_limit).unwrap();
    assert_eq!(
        read_settings(&dir).unwrap(),
        at_limit,
        "4096 bytes is allowed"
    );
    let over = format!("{at_limit} ");
    fs::write(&path, &over).unwrap();
    let error = read_settings(&dir).unwrap_err();
    assert!(error.contains("4096 bytes"), "{error}");
    assert!(
        !error.contains(dir.to_str().unwrap()),
        "the message names no path: {error}"
    );
    assert_eq!(fs::read_to_string(&path).unwrap(), over, "left untouched");
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn a_file_that_is_not_text_or_not_a_file_is_an_error() {
    let dir = scratch("not-usable");
    let path = dir.join(SETTINGS_FILE);
    fs::write(&path, [b'{', 0xff, 0xfe, b'}']).unwrap();
    let error = read_settings(&dir).unwrap_err();
    assert!(error.contains("UTF-8"), "{error}");
    fs::remove_file(&path).unwrap();
    fs::create_dir(&path).unwrap();
    let error = read_settings(&dir).unwrap_err();
    assert!(error.contains("can't be read"), "{error}");
    fs::remove_dir(&path).unwrap();
    // The config folder itself is a file: the settings file can't be told apart from "missing" and can't be saved.
    let blocked = dir.join("blocked");
    fs::write(&blocked, "x").unwrap();
    assert!(read_settings(&blocked).is_err());
    fs::remove_dir_all(&dir).unwrap();
}

#[cfg(unix)]
#[test]
fn a_file_the_system_refuses_is_an_error_and_keeps_its_choices() {
    use std::os::unix::fs::PermissionsExt;
    let dir = scratch("refused");
    let path = dir.join(SETTINGS_FILE);
    let text = "{\"theme\":\"dark\",\"sidebar\":\"collapsed\",\"b.0123456789abcdef.zoom\":\"130\"}";
    fs::write(&path, text).unwrap();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o000)).unwrap();
    let refused = read_settings(&dir);
    // A process with the right to read anything (root) isn't refused: the case can't be set up there.
    if fs::read_to_string(&path).is_err() {
        let error = refused.unwrap_err();
        assert!(error.contains("can't be read"), "{error}");
    }
    fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
    assert_eq!(
        read_settings(&dir).unwrap(),
        text,
        "the choices, the zoom included, are still there"
    );
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn a_brains_zoom_survives_a_read_and_a_rewrite() {
    use lares_vault_access::settings::brain_zoom;
    let dir = scratch("zoom");
    let text = "{\"theme\":\"dark\",\"b.0123456789abcdef.zoom\":\"130\",\"b.fedcba9876543210.zoom\":\"70\"}";
    write_settings(&dir, text).unwrap();
    let read = read_settings(&dir).unwrap();
    let value: Value = serde_json::from_str(&read).unwrap();
    let zoom = |scope: &str| {
        brain_zoom(
            scope,
            value
                .as_object()
                .unwrap()
                .iter()
                .map(|(k, v)| (k.as_str(), v.as_str())),
        )
    };
    assert_eq!(zoom("0123456789abcdef"), 130);
    assert_eq!(zoom("fedcba9876543210"), 70);
    assert_eq!(zoom("0000000000000000"), 100, "another brain: the default");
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
