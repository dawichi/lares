//! The external-link rule (spec/ui.md, Links) against the shared cases in fixtures/conformance/external-links.json,
//! which the TS side (core external-links.ts) runs too.

use lares_vault_access::external::{check_external_url, opener_command};
use serde_json::Value;
use std::fs;
use std::path::Path;

#[test]
fn shared_cases() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../../fixtures/conformance/external-links.json");
    let suite: Value = serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap();
    let cases = suite["cases"].as_array().unwrap();
    assert!(cases.len() > 30);
    for case in cases {
        let url = case["url"].as_str().unwrap();
        let url = match case["repeat"].as_u64() {
            Some(n) => url.replace("LONG", &"a".repeat(n as usize)),
            None => url.to_string(),
        };
        let ok = case["ok"].as_bool().unwrap();
        let got = check_external_url(&url);
        assert_eq!(got.is_ok(), ok, "{}: {:?}", case["name"], got);
    }
}

#[test]
fn the_browser_gets_the_url_as_one_argument() {
    let url = "https://example.com/a?b=1&c=2";
    assert_eq!(
        opener_command(url, "macos", None),
        ("/usr/bin/open".to_string(), vec![url.to_string()])
    );
    assert_eq!(
        opener_command(url, "linux", None),
        ("xdg-open".to_string(), vec![url.to_string()])
    );
    let (program, args) = opener_command(url, "windows", Some("D:\\Win"));
    assert_eq!(program, "D:\\Win\\System32\\rundll32.exe");
    assert_eq!(args, vec!["url.dll,FileProtocolHandler", url]);
}
