//! External links (ADR 0020, spec/ui.md "Links"): the one rule the desktop opener applies before it hands a URL
//! to the system browser. Only `https://` URLs to a public host name, with no credentials, no IP address, no
//! whitespace or control characters and at most [`MAX_EXTERNAL_URL`] bytes. Anything else is refused, and the
//! UI shows it as plain text. The TS side (core `external-links.ts`) applies the same rule; both run the shared
//! cases in fixtures/conformance/external-links.json.
//!
//! The browser is started with the URL as a single argument and no shell ([`opener_command`]), so no character
//! of the URL is ever interpreted by a command line.

/// The longest URL the dashboard opens.
pub const MAX_EXTERNAL_URL: usize = 2048;

const PREFIX: &str = "https://";

/// Printable ASCII that never needs quoting in a URL: space and `"<>\^`{|}` are excluded.
fn url_char(c: u8) -> bool {
    c.is_ascii_alphanumeric() || b"!#$%&'()*+,-./:;=?@[]_~".contains(&c)
}

fn label_ok(label: &str) -> bool {
    let b = label.as_bytes();
    !b.is_empty()
        && b.len() <= 63
        && b.iter().all(|c| c.is_ascii_alphanumeric() || *c == b'-')
        && b[0] != b'-'
        && b[b.len() - 1] != b'-'
}

/// Checks a URL against the rule. `Ok(())` means the system browser may open it.
pub fn check_external_url(url: &str) -> Result<(), String> {
    let refuse = |why: &str| Err(format!("not an allowed external link: {why}"));
    if url.len() > MAX_EXTERNAL_URL {
        return refuse("too long");
    }
    let Some(rest) = url.strip_prefix(PREFIX) else {
        return refuse("only https:// links open");
    };
    let bytes = url.as_bytes();
    if !bytes.iter().all(|c| url_char(*c)) {
        return refuse("a character that must be encoded");
    }
    for (i, c) in bytes.iter().enumerate() {
        if *c == b'%'
            && !(i + 2 < bytes.len()
                && bytes[i + 1].is_ascii_hexdigit()
                && bytes[i + 2].is_ascii_hexdigit())
        {
            return refuse("bad percent-encoding");
        }
    }
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..end];
    if authority.is_empty() || authority.contains('@') {
        return refuse("no host, or a user name in the address");
    }
    let host = match authority.split_once(':') {
        Some((host, port)) => {
            if port.is_empty() || port.len() > 5 || !port.bytes().all(|c| c.is_ascii_digit()) {
                return refuse("bad port");
            }
            host
        }
        None => authority,
    };
    let labels: Vec<&str> = host.split('.').collect();
    if labels.len() < 2 || !labels.iter().all(|l| label_ok(l)) {
        return refuse("not a public host name");
    }
    let top = labels[labels.len() - 1];
    if top.len() < 2 || !top.bytes().all(|c| c.is_ascii_alphabetic()) {
        return refuse("not a public host name");
    }
    Ok(())
}

/// The program and arguments that open a checked URL in the system browser, without a shell.
/// macOS: `/usr/bin/open`; Windows: `rundll32 url.dll,FileProtocolHandler`; elsewhere: `xdg-open`.
pub fn opener_command(url: &str, os: &str, system_root: Option<&str>) -> (String, Vec<String>) {
    match os {
        "macos" => ("/usr/bin/open".into(), vec![url.into()]),
        "windows" => (
            format!(
                "{}\\System32\\rundll32.exe",
                system_root.unwrap_or("C:\\Windows")
            ),
            vec!["url.dll,FileProtocolHandler".into(), url.into()],
        ),
        _ => ("xdg-open".into(), vec![url.into()]),
    }
}

/// Checks the URL, then starts the system browser on it. Never waits for the browser.
pub fn open_external(url: &str) -> Result<(), String> {
    check_external_url(url)?;
    let root = std::env::var("SystemRoot").ok();
    let (program, args) = opener_command(url, std::env::consts::OS, root.as_deref());
    std::process::Command::new(program)
        .args(args)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("the system browser could not be started: {e}"))
}
