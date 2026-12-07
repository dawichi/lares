# Dashboard

**Status:** Proposed design. Decided: Tauri default with hardened opt-in web mode ([0005](../decisions/0005-tauri-desktop-with-hardened-web-fallback.md)), React + Vite ([0006](../decisions/0006-react-vite-frontend.md)), read-only with no network (principle 2, [0004](../decisions/0004-data-never-leaves-unencrypted.md)).

## Supported platforms (Q-014)

The desktop app is built from source on macOS 13+, Windows 10 22H2 and 11 (WebView2), Ubuntu 22.04+, Debian 12+ and Fedora 40+ (webkit2gtk 4.1, required by Tauri v2). Older systems use `lares serve` (LARES-045).

## Architecture

```
React UI (Vite build, bundled assets only)
  ├── core (pure TS) ── builds the VaultSnapshot in the webview
  └── VaultReader port
        ├── desktop: Tauri IPC → Rust commands (allow-listed, read-only)
        └── web mode: fetch → `lares serve` read API (same allow-list, token-protected)
```

### Rust layer (`desktop/src-tauri/`): the enforcement point

Minimal, with no Tauri plugins except those strictly required (proposed: none). Custom commands only:

| Command | Contract |
|---|---|
| `vault_list(dir)` | Lists entries under an allow-listed directory |
| `vault_read_text(path)` | Returns UTF-8 text of an allow-listed file up to a size limit (proposed: 20 MB) |
| `vault_git_log(limit, skip)` | Runs the system `git` with fixed arguments (no shell) and returns parsed commits for the Changes view |
| `vault_git_show(commit)` | Fixed-argument diff stat and patch for one commit, filtered through the allow-list |

Rules enforced in Rust (not in the UI). **Implemented (LARES-040)** in the std-only crate `desktop/vault-access` (`Vault::list`, `Vault::read_text`), tested with `cargo test` in CI:

- Requests are vault-relative with `/` separators. Absolute paths, drive letters, `:` (a file name containing it can't be read), backslashes, NUL, empty segments, `.` and `..` are refused before the disk is touched.
- The allow-list holds vault-relative prefixes. `.` is the whole vault **except `sources/`**. A `sources/` subfolder is served only when listed itself (`sources/<name>`); `sources` alone is refused as an entry. A narrow allow-list still lists the folders on the way to its prefixes, and nothing else in them.

- The vault root comes from the launch configuration. Every path is resolved, **canonicalized** and checked to be inside the root and inside an allow-listed prefix. Symlinks that escape are rejected, as are `.git/` and `node_modules/`.
- The allow-list comes from `manifest.yaml` `dashboard.allow`. **`sources/` is excluded by default** (raw exports often contain full account numbers) and is opt-in per subfolder.
- No write, delete, rename or exec commands besides the fixed `git` reads above. No `shell`, `fs`, `http` or `opener` plugins.
- CSP: `default-src 'self'; script-src 'self'; connect-src ipc: http://ipc.localhost; img-src 'self' data:; style-src 'self' 'unsafe-inline'` (the last pending review). No remote origins. This CSP forbids `eval`, which drives [0016](../decisions/0016-eval-free-validation.md) and the use of Vega's CSP-safe expression interpreter.

## Build and launch (LARES-040)

- **`lares dashboard --build`** runs `vite build` in `desktop/ui` and `cargo build --release --locked` in `desktop/`. There is no Tauri CLI: `custom-protocol` is always on in `Cargo.toml`, `tauri.conf.json` has no `devUrl`, and the UI in `ui/dist` is embedded at compile time.
- **`lares dashboard`** starts `desktop/target/release/lares-dashboard --vault <root> --allow <prefix>…`, with the allow-list read from `manifest.yaml` `dashboard.allow` (default `.`).
- **The window is `incognito`**, so the webview keeps no cache or storage of vault data on disk. Windows are created in `main.rs`.
- **Frozen intrinsics:** `ui/public/harden.js` is the first script, in the desktop app and in `lares serve`. It freezes the JavaScript intrinsics with SES-style override taming ([`spec/views.md`](../../spec/views.md)). Tauri's `freezePrototype` is off: it froze only `Object.prototype` and, without taming, broke d3 and Vega.
- **`--web-self-test <url>`** shows a loopback `lares serve` page in a window that no capability covers (no IPC), for `bun run selftest:web`. The UI picks desktop or web by its origin (`tauri:`), never by the presence of `window.__TAURI__`.
- **Commands are declared in `build.rs`** (`AppManifest`), so the capability ACL governs them. `capabilities/main.json` grants only `vault_list`, `vault_read_text`, `launch_info` and `self_test_report`, and no `core:` permission.
- **`--self-test`** runs checks inside the built app's webview and exits 0 only if all pass:
  - embedded UI over the custom protocol;
  - `eval`, `new Function`, inline scripts and network requests blocked by the CSP;
  - the vault commands allowed and still enforcing their rules;
  - core plugin commands denied;
  - core building the snapshot through the Rust reader.

  A Rust unit test checks the same on the compiled context: not dev, no devUrl, `index.html` embedded, and the CSP directives.

## Views

1. **Core views** (any vault). **Implemented in LARES-041**, following [`spec/ui.md`](../../spec/ui.md):
   - Agenda (list and board, from core's `agenda()` and `kanban()`);
   - Area pages (from each `status.md`, with a safe Markdown subset);
   - the registry and dataset explorer;
   - **Data issues**.

   **Changes** (agent commits from `git log`, with diffs) is LARES-043.
2. **Declarative views** (**Implemented in LARES-042**, [`spec/views.md`](../../spec/views.md), with frozen intrinsics and a compile worker): `.lares/views/*.view.yaml`. Each one has a title, a placement (a page or area), a data source (a dataset or registry, plus filter, group and aggregate written as Vega-Lite transforms), and a Vega-Lite spec. The view files are validated by a JSON Schema. "Show monthly leisure spend" is a file, not code.
3. **Module views:** React components shipped by a module's `ui/` and registered through a small extension API (`registerView({ id, area, component })`). They receive the snapshot read-only.

## Customization prompts (J5)

"Add section" and "Customize" generate a **copy-paste prompt** for the user's agent (copied to the clipboard locally, nothing is sent anywhere). The prompt includes the component file path, the vault's actual dataset and type names with their fields, a matching example, and the instruction to log the change in `.lares/app/CUSTOM.md`.

## Web mode (`lares serve`, opt-in)

**Implemented (LARES-045):**

- **Code:** `cli/src/serve/` (`vault-access.ts`, a port of the Rust crate; `server.ts`; `command.ts`). The UI's `ipc.ts` uses the local API when `window.__TAURI__` is absent.
- **Conformance suite:** `fixtures/conformance/vault-access.json` runs unchanged against the Rust crate (`cargo test`), the TS module and the HTTP API (`bun run test`). Results, error kinds and messages must be identical.
- **Hardening tests:** loopback-only binding, token, `Host`, `Origin`, GET only, and the headers on every response.
- **Token:** it arrives once in the URL fragment (`#token=…`, never sent to the server), moves to `sessionStorage`, and is sent as `X-Lares-Token`.
- **Without a token:** the UI bundle is public; the API is not.
- **Startup:** `lares serve` prints why the desktop app is the safer default before printing the address.

For machines where the desktop build is blocked (antivirus, locked-down Windows). Hardened by default:

- Binds `127.0.0.1` only, on a random port. The bind address is not configurable.
- A random 256-bit per-run token is required on every request (shown in the URL once, then kept in `sessionStorage` and sent as a header; no cookies).
- A `Host` header check (`127.0.0.1:<port>` / `localhost:<port>` only) blocks DNS rebinding. `Origin` is checked on every request.
- Read-only API mirroring the Rust commands, with **the same allow-list semantics**. A shared conformance test suite runs against both the Rust and the TS implementations.
- Everything is bundled, with no CDN. Strict CSP and security headers (`X-Content-Type-Options`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: same-origin`).
- It runs in the foreground and stops when the terminal closes. There is no daemon mode.
- The onboarding explains why the desktop app is the safer default (any local process can reach localhost, and the browser and its extensions see vault data).

## UI quality

The UI follows STYLE-001 to STYLE-010 and A11Y-001 to A11Y-006. The design reference is [`spec/ui.md`](../../spec/ui.md) (STYLE-007). Every async view models loading, empty, success and failure states.
