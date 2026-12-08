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
| `vault_git_log(skip, limit)` | One page (at most 200) of `HEAD`'s commits: id, parents, author, date, subject and the `Lares-Agent` trailer. A vault with no `.git` folder of its own has no history |
| `vault_git_commit(commit)` | One commit's message and changed files (status, added and deleted lines). Files the allow-list hides are counted, never named |
| `vault_git_diff(commit, path)` | The patch of one allowed file that the commit changed, cut at 1 MiB |

Rules enforced in Rust (not in the UI). **Implemented (LARES-040)** in the std-only crate `desktop/vault-access` (`Vault::list`, `Vault::read_text`), tested with `cargo test` in CI:

- Requests are vault-relative with `/` separators. Absolute paths, drive letters, `:` (a file name containing it can't be read), backslashes, NUL, empty segments, `.` and `..` are refused before the disk is touched.
- The allow-list holds vault-relative prefixes. `.` is the whole vault **except `sources/`**. A `sources/` subfolder is served only when listed itself (`sources/<name>`); `sources` alone is refused as an entry. A narrow allow-list still lists the folders on the way to its prefixes, and nothing else in them.

- The vault root comes from the launch configuration. Every path is resolved, **canonicalized** and checked to be inside the root and inside an allow-listed prefix. Symlinks that escape are rejected, as are `.git/` and `node_modules/`.
- The allow-list comes from `manifest.yaml` `dashboard.allow`. **`sources/` is excluded by default** (raw exports often contain full account numbers) and is opt-in per subfolder.
- No write, delete, rename or exec commands besides the fixed `git` reads above. No `shell`, `fs`, `http` or `opener` plugins.

### Git reads (LARES-043)

**Implemented** in `desktop/vault-access/src/git.rs` (std only), ported to TS for web mode (`cli/src/serve/vault-git.ts`), with a shared conformance suite (`fixtures/conformance/vault-git.json`):

- **No shell, no inherited environment.** `git` runs with only `PATH` kept. `GIT_DIR` is the vault's own `.git` folder, which must be a real folder (not a symlink or a `gitdir:` file), so a repository around the vault is never read. System and global Git config are off (`GIT_CONFIG_NOSYSTEM`, `GIT_CONFIG_GLOBAL` = the null device).
- **Nothing in the repository can run a program.** Plumbing commands (`diff-tree`, `cat-file`, `merge-base`) plus `log` with `--no-show-signature`, `--no-ext-diff`, `--no-textconv`, `core.fsmonitor=false` and no pager. The conformance suite appends a hostile `.git/config` (external diff, a textconv driver, `log.showSignature` with a fake `gpg.program` and a signed commit, fsmonitor, pager) and proves nothing ran. `--no-textconv` and `--no-ext-diff` repeat what plumbing already does by default.
- **Stable output.** Literal pathspecs, no replace objects, UTF-8 log output whatever `i18n.logOutputEncoding` says, full blob ids and fixed `a/` and `b/` prefixes in patches.
- **Commits:** a full lowercase hex id (40 or 64 characters) of a commit in `HEAD`'s history; refs, options and abbreviations are refused. A merge is compared with its first parent.
- **Paths:** changed paths pass the allow-list rules by name, because a path in history may no longer exist. A hidden path is only counted. Renames are not detected, so each side is judged on its own: moving a file into `sources/` shows only the deletion.
- **Limits:** a 20 s timeout and an output cap on every call; 1,000 files per commit; 1 MiB per patch, cut on a character boundary.
- **Commit messages and author names are shown as written.** Lares' own turn-end messages name the paths they commit, `sources/` included (paths, never content).
- **Git 2.32 or later** (`GIT_CONFIG_GLOBAL`).
- CSP: `default-src 'self'; script-src 'self'; connect-src ipc: http://ipc.localhost; img-src 'self' data:; style-src 'self' 'unsafe-inline'` (the last pending review). No remote origins. This CSP forbids `eval`, which drives [0016](../decisions/0016-eval-free-validation.md) and the use of Vega's CSP-safe expression interpreter.

## Build and launch (LARES-040)

- **`lares dashboard --build`** runs `vite build` in `desktop/ui` and `cargo build --release --locked` in `desktop/`. There is no Tauri CLI: `custom-protocol` is always on in `Cargo.toml`, `tauri.conf.json` has no `devUrl`, and the UI in `ui/dist` is embedded at compile time.
- **`lares dashboard`** starts `desktop/target/release/lares-dashboard --vault <root> --allow <prefix>…`, with the allow-list read from `manifest.yaml` `dashboard.allow` (default `.`).
- **The window is `incognito`**, so the webview keeps no cache or storage of vault data on disk. Windows are created in `main.rs`.
- **Frozen intrinsics:** `ui/public/harden.js` is the first script, in the desktop app and in `lares serve`. It freezes the JavaScript intrinsics with SES-style override taming ([`spec/views.md`](../../spec/views.md)). Tauri's `freezePrototype` is off: it froze only `Object.prototype` and, without taming, broke d3 and Vega.
- **`--web-self-test <url>`** shows a loopback `lares serve` page in a window that no capability covers (no IPC), for `bun run selftest:web`. The UI picks desktop or web by its origin (`tauri:`), never by the presence of `window.__TAURI__`.
- **Commands are declared in `build.rs`** (`AppManifest`), so the capability ACL governs them. `capabilities/main.json` grants only `vault_list`, `vault_read_text`, the three `vault_git_*` reads, `launch_info` and `self_test_report`, and no `core:` permission. The Git reads run off the main thread.
- **`--self-test`** runs checks inside the built app's webview and exits 0 only if all pass:
  - embedded UI over the custom protocol;
  - `eval`, `new Function`, inline scripts and network requests blocked by the CSP;
  - the vault commands allowed and still enforcing their rules;
  - core plugin commands denied;
  - core building the snapshot through the Rust reader.

  A Rust unit test checks the same on the compiled context: not dev, no devUrl, `index.html` embedded, and the CSP directives.

  `bun run selftest:desktop` and `bun run selftest:web` (with `LARES_DASHBOARD_BIN` set to the built app) run it on a throwaway Git copy of the demo vault (`scripts/selftest-vault.ts`), so the Changes view has history, including an agent commit that touches `sources/`.

## Views

1. **Core views** (any vault). **Implemented in LARES-041**, following [`spec/ui.md`](../../spec/ui.md):
   - Agenda (list and board, from core's `agenda()` and `kanban()`);
   - Area pages (from each `status.md`, with a safe Markdown subset);
   - the registry and dataset explorer;
   - **Data issues**.

   - **Budget** (**Implemented in LARES-050**, finance-ledger only): a built-in module page (ADR 0015 amendment) over the same snapshot, with no route or navigation entry without the module ([`spec/finance-ledger.md`](../../spec/finance-ledger.md));
   - **Changes** (**Implemented in LARES-043**): the commits of `HEAD`, agent turns marked by their `Lares-Agent` trailer (ADR 0017), each with its files and per-file diffs, through the Git reads above.
2. **Declarative views** (**Implemented in LARES-042**, [`spec/views.md`](../../spec/views.md), with frozen intrinsics and a compile worker): `.lares/views/*.view.yaml`. Each one has a title, a placement (a page or area), a data source (a dataset or registry, plus filter, group and aggregate written as Vega-Lite transforms), and a Vega-Lite spec. The view files are validated by a JSON Schema. "Show monthly leisure spend" is a file, not code.
3. **Module views:** React components shipped by a module's `ui/` and registered through a small extension API (`registerView({ id, area, component })`). They receive the snapshot read-only.

## Customization prompts (J5)

**Implemented (LARES-044, decided 2026-12-08).** Buttons on the dashboard produce a **copy-paste prompt** for the user's own agent. The dashboard shows the whole prompt, copies it to the clipboard on request (or selects it for a manual copy), sends nothing anywhere and still writes nothing. The prompts come from core (`core/src/customize.ts`):

| Button | Where | The agent is asked to |
|---|---|---|
| New view | Views page | create one `.lares/views/<name>.view.yaml` with `placement: page` |
| Add a view to this area | each area page | create one view file with `placement: { area: <name> }` |
| Customize this view | each view (page or area) | edit only that view file |
| Add a date source | Agenda | add or adjust `lares:agenda` annotations in the listed schema files |

- **Contents:** the user's request (optional), the vault's real datasets and registries with their fields (enum values or types), the view format and its refused keys, and an example: an existing view of the vault (one with the same kind of placement when there is one) or one generated from its first dataset.
- **Only what an agent may write.** A prompt asks only for a view file or a schema change, the files `lares hook pre-write` lets an agent write. It never names dashboard code (`.lares/app/`) or `CUSTOM.md`. `cli/test/customize.test.ts` sends every path every prompt names, on the demo vault and on a vault with no views, through the real pre-write hook.
- **No workarounds.** When a request can't be met with a view file or a schema change, the prompt tells the agent to say so plainly and stop, never to work around it.
- **Code customization by agents** (editing the dashboard's React code) is not offered in v1: agents can't write `.lares/app/`, because that folder is excluded from the secret scan. Q-019 was resolved in [ADR 0018](../decisions/0018-release-authenticity-and-review.md). **Humans can still edit the app code by hand**; `lares doctor` reports such a change as `safety.framework-modified` unless `.lares/app/CUSTOM.md` declares it (then a warning, [distribution](distribution.md)).

## Web mode (`lares serve`, opt-in)

**Implemented (LARES-045):**

- **Code:** `cli/src/serve/` (`vault-access.ts` and `vault-git.ts`, ports of the Rust crate; `server.ts`; `command.ts`). The UI's `ipc.ts` uses the local API unless the page's origin is the desktop app's (`tauri:`).
- **Conformance suites:** `fixtures/conformance/vault-access.json` and `vault-git.json` run unchanged against the Rust crate (`cargo test`), the TS modules and the HTTP API (`bun run test`). Results, error kinds and messages must be identical.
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
