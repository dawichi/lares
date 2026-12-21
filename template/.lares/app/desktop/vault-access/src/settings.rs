//! The dashboard's own settings file (spec/ui.md, Settings): quick UI preferences, stored **outside** the vault
//! in the app's config folder. It is the only file the dashboard writes. The rules are deliberately narrow, so
//! nothing but a short flat map of lowercase words can land there:
//!
//! - the JSON text is at most [`MAX_SETTINGS_BYTES`] and is an object of at most [`MAX_ENTRIES`] entries;
//! - a closed allow-list: each key must be one of `settings-allow.txt` (the dashboard's preferences and the
//!   sidebar state) and each value a string among that key's allowed values. The TS side reads the same list
//!   from core (`SETTINGS_ALLOW`), and a test checks the two are identical;
//! - besides those, two per-brain keys, `b.<scope>.hide` and `b.<scope>.start` (`<scope>` is 16 lowercase hex
//!   characters), whose values have one fixed shape each (see [`check_brain_entry`]): a list of built-in page
//!   names, and a startup route of at most three `[a-z0-9_-]` segments that begins with a built-in page name or `groups`.
//!   Core's `brain-settings.ts` has the same rules, and the shared cases run in both;
//! - the file is replaced atomically (written next to it, then renamed).
//!
//! JSON parsing happens in the caller (the app uses `serde_json`); this module checks the parsed entries, so it
//! stays standard-library only. The same cases run in TS (`fixtures/conformance/settings.json`).

use std::fs;
use std::io::Write;
use std::path::Path;

/// The settings file name inside the app's config folder.
pub const SETTINGS_FILE: &str = "settings.json";
/// The largest settings text accepted or read.
pub const MAX_SETTINGS_BYTES: usize = 4096;
/// The most entries a settings object may have.
pub const MAX_ENTRIES: usize = 32;

/// `key=value|value` lines: the only keys and values a settings file may hold.
const ALLOW: &str = include_str!("settings-allow.txt");

/// The allowed values of a key, or `None` for a key that isn't on the list.
fn allowed(key: &str) -> Option<impl Iterator<Item = &'static str>> {
    ALLOW
        .lines()
        .filter_map(|line| line.split_once('='))
        .find(|(k, _)| *k == key)
        .map(|(_, values)| values.split('|'))
}

/// The built-in sidebar pages a brain may hide, and the pages a startup route may begin with.
const PAGES: [&str; 9] = [
    "daily",
    "agenda",
    "views",
    "areas",
    "budget",
    "knowledge",
    "data",
    "issues",
    "changes",
];
/// A startup route may also begin with `groups` (v0.5.1: `groups/<slug>`, the page of a workspace group). It is not a
/// sidebar page, so it is never a valid entry of a hide list.
const START_GROUPS: &str = "groups";
const ROUTE_MAX: usize = 160;
const SEGMENT_MAX: usize = 64;
const SEGMENTS_MAX: usize = 3;

/// The setting (`hide` or `start`) of a well-formed per-brain key `b.<16 lowercase hex>.<setting>`.
fn brain_setting(key: &str) -> Option<&str> {
    let rest = key.strip_prefix("b.")?;
    let (scope, setting) = rest.split_once('.')?;
    let hex = scope.len() == 16
        && scope
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    (hex && (setting == "hide" || setting == "start")).then_some(setting)
}

/// A per-brain entry: `hide` holds `none` or distinct built-in page names separated by commas; `start` holds a
/// route that begins with a built-in page name or `groups`, with at most three segments of `[a-z0-9_-]`.
pub fn check_brain_entry(key: &str, value: Option<&str>) -> bool {
    let (Some(setting), Some(value)) = (brain_setting(key), value) else {
        return false;
    };
    if setting == "hide" {
        if value == "none" {
            return true;
        }
        let pages: Vec<&str> = value.split(',').collect();
        return pages.iter().all(|p| PAGES.contains(p))
            && pages
                .iter()
                .enumerate()
                .all(|(i, p)| !pages[..i].contains(p));
    }
    let segments: Vec<&str> = value.split('/').collect();
    value.len() <= ROUTE_MAX
        && segments.len() <= SEGMENTS_MAX
        && (PAGES.contains(&segments[0]) || segments[0] == START_GROUPS)
        && segments.iter().all(|s| {
            (1..=SEGMENT_MAX).contains(&s.len())
                && s.bytes()
                    .all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'_' | b'-'))
        })
}

/// Checks the size of the text and every parsed entry; `None` is a value that is not a string.
pub fn check_settings<'a>(
    text_len: usize,
    entries: impl ExactSizeIterator<Item = (&'a str, Option<&'a str>)>,
) -> Result<(), String> {
    if text_len > MAX_SETTINGS_BYTES {
        return Err(format!(
            "settings are larger than {MAX_SETTINGS_BYTES} bytes"
        ));
    }
    if entries.len() > MAX_ENTRIES {
        return Err(format!("settings have more than {MAX_ENTRIES} entries"));
    }
    for (key, value) in entries {
        if key.starts_with("b.") {
            if !check_brain_entry(key, value) {
                return Err(format!("settings entry {key:?} is not allowed"));
            }
            continue;
        }
        let Some(mut values) = allowed(key) else {
            return Err(format!("settings key {key:?} is not allowed"));
        };
        match value {
            Some(v) if values.any(|a| a == v) => {}
            _ => return Err(format!("settings value for {key:?} is not allowed")),
        }
    }
    Ok(())
}

/// The stored settings text, or `{}` when there is none or it can't be read within the size limit.
pub fn read_settings(dir: &Path) -> String {
    let path = dir.join(SETTINGS_FILE);
    match fs::metadata(&path) {
        Ok(m) if m.is_file() && m.len() <= MAX_SETTINGS_BYTES as u64 => {
            fs::read_to_string(&path).unwrap_or_else(|_| "{}".into())
        }
        _ => "{}".into(),
    }
}

/// Replaces the settings file with already checked text: written to a temporary file, then renamed.
pub fn write_settings(dir: &Path, text: &str) -> Result<(), String> {
    if text.len() > MAX_SETTINGS_BYTES {
        return Err(format!(
            "settings are larger than {MAX_SETTINGS_BYTES} bytes"
        ));
    }
    fs::create_dir_all(dir).map_err(|e| format!("settings folder: {e}"))?;
    let temp = dir.join(format!("{SETTINGS_FILE}.{}.tmp", std::process::id()));
    let result = fs::File::create(&temp)
        .and_then(|mut f| f.write_all(text.as_bytes()).and_then(|()| f.sync_all()))
        .and_then(|()| fs::rename(&temp, dir.join(SETTINGS_FILE)));
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result.map_err(|e| format!("settings file: {e}"))
}
