//! The dashboard's own settings file (spec/ui.md, Settings): quick UI preferences, stored **outside** the vault
//! in the app's config folder. It is the only file the dashboard writes. The rules are deliberately narrow, so
//! nothing but a short flat map of lowercase words can land there:
//!
//! - the JSON text is at most [`MAX_SETTINGS_BYTES`] and is an object of at most [`MAX_ENTRIES`] entries;
//! - each key matches `[a-z][a-z0-9_]{0,31}`, and each value is a string matching `[a-z0-9][a-z0-9-]{0,31}`;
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

fn word(text: &str, first: fn(u8) -> bool, rest: fn(u8) -> bool) -> bool {
    let bytes = text.as_bytes();
    !bytes.is_empty() && bytes.len() <= 32 && first(bytes[0]) && bytes[1..].iter().all(|&b| rest(b))
}

fn lower(b: u8) -> bool {
    b.is_ascii_lowercase()
}
fn lower_digit(b: u8) -> bool {
    b.is_ascii_lowercase() || b.is_ascii_digit()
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
        if !word(key, lower, |b| lower_digit(b) || b == b'_') {
            return Err(format!("settings key {key:?} is not allowed"));
        }
        match value {
            Some(v) if word(v, lower_digit, |b| lower_digit(b) || b == b'-') => {}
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
