# Dashboard

**Status:** Proposed design. Decided: Tauri default with hardened opt-in web mode ([0005](../decisions/0005-tauri-desktop-with-hardened-web-fallback.md)), React + Vite ([0006](../decisions/0006-react-vite-frontend.md)), read-only with no network (principle 2, [0004](../decisions/0004-data-never-leaves-unencrypted.md)).

## Supported platforms (Q-014)

The desktop app is built from source on macOS 13+, Windows 10 22H2 and 11 (WebView2), Ubuntu 22.04+, Debian 12+ and Fedora 40+ (webkit2gtk 4.1, required by Tauri v2). Older systems use `lares serve` (LARES-045).

## Native macOS application

`lares dashboard --build --install-app` builds the dashboard and installs a per-user bundle. The main executable is the Tauri binary. Launch Services opens it without a terminal and a reopen event restores the existing window. The first vault defaults to `~/Applications/Lares.app`. The optional dashboard label names the bundle, window and sidebar. The executable and per-vault identifier stay fixed. A rename checks the previous bundle and signature before replacing it. An owner-selected `custom/ui/App.icns` is used only with `dashboard.custom_icon: true`. Additional vaults get a stable name and identifier derived from their canonical paths.

The CLI stages and ad hoc signs the bundle before replacing an existing signed installation for the same vault. A foreign app, an altered signature or unexpected files stop replacement. The bundle contains the executable, icon, a manifest parser built from the same core code as the CLI, and local paths to Bun and the vault. Keep these paths private. It contains no copy of vault records. At startup the native app runs the bundled parser with an absolute Bun path and no inherited environment. An unreadable manifest or invalid allow-list stops launch. No shell is involved in loading the vault. The dashboard reads from the vault through the existing Rust access checks.

The first install is opt-in. The CLI opens a managed bundle with `open` and refreshes it on rebuild. Upgrade and reset previews include the managed path. A refresh failure after a successful vault commit can be retried with `lares dashboard --install-app`. Quit the app before replacing it. The bundle lives outside backups of the vault and can be recreated after restore.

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
| `settings_read()` | The dashboard's own settings (a small JSON object) from the app's config folder, outside the vault. `{}` only when there is no file yet; a file that is there but can't be used is an error (v0.6.0, [Settings](#settings)) |
| `settings_write(settings)` | Replaces that settings file: the dashboard's **only** write, never inside the vault. The file also holds per-brain choices ([Settings](#settings)); no command was added |
| `open_external_link(url)` | Starts the system browser on an `https://` link from a note, after the shared link rule ([Links](#links-in-notes-lares-065)). In a self-test it checks the rule and opens nothing |
| `open_local_document(path)` | **v0.5.2** ([ADR 0024](../decisions/0024-open-linked-local-documents.md), [below](#linked-local-documents-v052)). Starts the default application on one allowed PDF, PNG, JPEG or WebP file, after the owner clicks its chip and after Rust checks the path, links, type and signature. No shell. In a self-test it checks and opens nothing. Desktop only |

Rules enforced in Rust (not in the UI). **Implemented (LARES-040)** in the std-only crate `desktop/vault-access` (`Vault::list`, `Vault::read_text`), tested with `cargo test` in CI:

- Requests are vault-relative with `/` separators. Absolute paths, drive letters, `:` (a file name containing it can't be read), backslashes, NUL, empty segments, `.` and `..` are refused before the disk is touched.
- The allow-list holds vault-relative prefixes. `.` is the whole vault **except `sources/`**. A `sources/` subfolder is served only when listed itself (`sources/<name>`); `sources` alone is refused as an entry. A narrow allow-list still lists the folders on the way to its prefixes, and nothing else in them.

- The vault root comes from the launch configuration. Every path is resolved, **canonicalized** and checked to be inside the root and inside an allow-listed prefix. Symlinks that escape are rejected, as are `.git/` and `node_modules/`.
- The allow-list comes from `manifest.yaml` `dashboard.allow`. **`sources/` is excluded by default** (raw exports often contain full account numbers) and is opt-in per subfolder.
- No vault write, delete, rename or exec commands besides the fixed `git` reads above. The one write is `settings_write`, to the app's own settings file outside the vault. The ways out are `open_external_link`, which starts the system browser on a checked https URL, and (v0.5.2) `open_local_document`, which starts the default application on one checked local document. No `shell`, `fs`, `http` or `opener` plugins.
- The main window can't navigate away from the embedded app (`on_navigation` allows only `tauri://` and `http://tauri.localhost`).

### Git reads (LARES-043)

**Implemented** in `desktop/vault-access/src/git.rs` (std only), ported to TS for web mode (`cli/src/serve/vault-git.ts`), with a shared conformance suite (`fixtures/conformance/vault-git.json`):

- **No shell, no inherited environment.** `git` runs with only `PATH` kept. `GIT_DIR` is the vault's own `.git` folder, which must be a real folder (not a symlink or a `gitdir:` file), so a repository around the vault is never read. System and global Git config are off (`GIT_CONFIG_NOSYSTEM`, `GIT_CONFIG_GLOBAL` = the null device).
  - **Windows (v0.4.7).** The canonical vault root is a verbatim `\\?\` path, which Git rejects as `GIT_DIR`. After the same real-folder check, `run_git` sets `GIT_DIR=.git` there, relative to the vault root it already runs in, so the same folder is selected and there is still no parent lookup. Other systems keep the absolute path. Windows stays experimental; this is a history compatibility fix, not a support claim. A test on a vault path with spaces inside an outer repository covers it (`vault-access/src/tests.rs`).
- **Nothing in the repository can run a program.** Plumbing commands (`diff-tree`, `cat-file`, `merge-base`) plus `log` with `--no-show-signature`, `--no-ext-diff`, `--no-textconv`, `core.fsmonitor=false` and no pager. The conformance suite appends a hostile `.git/config` (external diff, a textconv driver, `log.showSignature` with a fake `gpg.program` and a signed commit, fsmonitor, pager) and proves nothing ran. `--no-textconv` and `--no-ext-diff` repeat what plumbing already does by default.
- **Stable output.** Literal pathspecs, no replace objects, UTF-8 log output whatever `i18n.logOutputEncoding` says, full blob ids and fixed `a/` and `b/` prefixes in patches.
- **Commits:** a full lowercase hex id (40 or 64 characters) of a commit in `HEAD`'s history; refs, options and abbreviations are refused. A merge is compared with its first parent.
- **Paths:** changed paths pass the allow-list rules by name, because a path in history may no longer exist. A hidden path is only counted. Renames are not detected, so each side is judged on its own: moving a file into `sources/` shows only the deletion.
- **Limits:** a 20 s timeout and an output cap on every call; 1,000 files per commit; 1 MiB per patch, cut on a character boundary.
- **Commit messages and author names are shown as written.** Lares' own turn-end messages name the paths they commit, `sources/` included (paths, never content).
- **Git 2.32 or later** (`GIT_CONFIG_GLOBAL`).
- CSP (desktop): `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src ipc: http://ipc.localhost; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`; web mode the same with `connect-src 'self'`. No remote origins, no `unsafe-inline`, no `unsafe-eval`. This CSP forbids `eval`, which drives [0016](../decisions/0016-eval-free-validation.md) and the use of Vega's CSP-safe expression interpreter, and `<style>` elements, which shapes the component choices below.

## Links in notes (LARES-065)

**Implemented** ([ADR 0020](../decisions/0020-work-and-freelance-vaults-backup-choice-and-links.md); behaviour in [`spec/ui.md`](../../spec/ui.md), Links).

- **Refresh.** The Refresh button invalidates the history cache and notifies mounted history panels before reloading the snapshot. Automatic reloads update open records but leave Git history cached. A record with an ID must match exactly one row in the same file. On mobile, link activation closes the sidebar while a group toggle leaves it open.
- **Unreadable files.** The dashboard reports individual read failures and loads the remaining files. An area with an unreadable status note keeps its folder name and shows a warning. A failed directory listing still stops loading.
- **Internal links.** A relative link in a note to another vault page opens inside the app (`ui/src/lib/vault-links.ts`): an area's `status.md` opens the area, a note opens as a note page, a registry or dataset opens in Raw data. The target must be a file the dashboard already read through the allow-listed read API; a path that climbs out of the vault, or a file it can't show, stays plain text. Area pages, note pages and the agenda item sheet use the same resolver.
- **External links.** An `https://` link (Markdown link, `<https://…>` autolink or bare URL) becomes a chip (`ui/src/components/LinkChip.tsx`): a service icon and a short label from `core/src/external-links.ts` (Jira and Linear keys, `owner/repo#n` for GitHub, the domain otherwise; YouTube, Notion and Figma have their own icons). URL values in table, board and record views are chips too. The icons are inline SVG in the bundle: nothing is fetched, so there is no favicon, preview or other request, and the CSP is unchanged (`img-src 'self' data:`, no remote origin anywhere; `tests/dashboard-links.test.ts`).
- **The rule** (`isAllowedExternalUrl` in TS, `check_external_url` in `vault-access/src/external.rs`, shared cases in `fixtures/conformance/external-links.json`): `https://` exactly; a public DNS host name (at least two labels, alphabetic top level, so no IP address or `localhost`); no user name or password; only printable ASCII that needs no quoting, valid `%` escapes; at most 2048 bytes. Anything else (`http:`, `mailto:`, `file:`, `javascript:`, relative paths that aren't vault pages) is plain text.
- **Local documents (v0.5.2).** A link to a PDF, PNG, JPEG or WebP file in the vault is a separate chip with its own command, `open_local_document`; see [Linked local documents](#linked-local-documents-v052). The listing determines whether to show the chip. Rust checks the actual file on activation.
- **Opening.** Desktop: the chip's click calls `open_external_link`; Rust checks the rule again and runs `/usr/bin/open <url>` (macOS), `xdg-open <url>` (Linux) or `%SystemRoot%\System32\rundll32.exe url.dll,FileProtocolHandler <url>` (Windows), with the URL as one argument and no shell, without waiting. Web mode: an ordinary link with `target="_blank"`, `rel="noopener noreferrer"` and `referrerPolicy="no-referrer"`.

### Security review (LARES-065)

- **New capability:** one command that starts another program. Its input is the narrowest useful URL shape, checked in Rust whatever the UI sent; no shell parses it (no `cmd /c start`, whose `&` handling would split a URL), and it is passed after the program's fixed arguments, so it can't become an option (it starts with `https://`). Threat: a note written by a compromised agent can make a chip to a phishing page. Mitigations: the chip always shows the real domain or key (the link text can't hide it), the user must click, and the page opens in the user's own browser, outside the app and its IPC.
- **No navigation in the app window:** a link that escaped the click handler, or a redirect, is cancelled by `on_navigation`, so a remote page can never load where `window.__TAURI__` lives.
- **No requests:** no favicon or preview fetches; the self-tests check that every resource the page loaded was same-origin or IPC, in both modes.
- **Refusals proven** by the shared cases (credentials, IP hosts, `javascript:`, `data:`, `file:`, control characters, over-long URLs) in Rust and TS, and by the desktop self-test calling the command with `http:`, `file:`, credential and `javascript:` URLs.
- **Not covered:** what the browser does with the page; a Windows run of `rundll32` is a LARES-081 check.

## UI components and the CSP (LARES-062)

**Implemented.** The UI uses [shadcn/ui](https://ui.shadcn.com)'s components, copied into `desktop/ui/src/components/ui/` and adapted (MIT, listed in `THIRD-PARTY-NOTICES.md`), on Radix primitives: Dialog (prompt dialogs and the narrow-window sidebar), DropdownMenu (row and page menus), Tooltip, Collapsible (sidebar sections, budget details), Toast and Slot, with `class-variance-authority`, `clsx` and `tailwind-merge` ([dependencies](dependencies.md)). The design rules are in [`spec/ui.md`](../../spec/ui.md).

**Fonts (LARES-063):** IBM Plex Sans and IBM Plex Mono are bundled from `@fontsource/ibm-plex-sans` and `@fontsource/ibm-plex-mono` (only the latin and latin-ext `woff2` files, declared in `ui/src/fonts.css`), served by the app itself under `font-src 'self'`; `lares serve` serves `.woff2` as `font/woff2`.

**Chart theme (LARES-063):** `ui/src/lib/chart-theme.ts` adds one Vega-Lite theme to every view before it is compiled in the worker: fonts, palette, tidy gridlines, whole-number ticks for counts, horizontal labels when they fit, a maximum bar width, and a colour per category; thumbnails are the same chart without axes ([`spec/ui.md`](../../spec/ui.md), Charts). The view's own settings win.

They run under the unchanged strict CSP and the frozen intrinsics. What had to change:

- **Radix's scroll lock injects styles.** Dialog and DropdownMenu lock the page scroll with `react-remove-scroll`, which adds a `<style>` element (through `react-style-singleton`) that `style-src 'self'` refuses. `vite.config.ts` aliases the package to `src/vendor/remove-scroll.tsx`, a stand-in with the same props (`as`, `shards`, `allowPinchZoom`, `enabled`) that sets `overflow: hidden` on `<body>` through the CSSOM, which the CSP allows, and counts nested locks.
- **shadcn's toast (Sonner) injects its stylesheet** at import: toasts use Radix Toast directly, styled like shadcn's.
- **Radix Select injects a `<style>` element** for its scroll buttons: selects are native `<select>` elements styled like shadcn's (`NativeSelect`).
- **Dynamic sizes** (the sidebar width, budget bars) use React's `style` prop, which writes the CSSOM, never a `style` attribute in markup.
- **Charts** are Vega (as before) or small hand-written SVG (budget sparklines and bars), with no inline styles.

The self-tests open every page, a prompt dialog, a row menu, a tooltip and a toast, and fail on any CSP violation and on any `<style>` element added to the document. No Radix piece needed changes for the frozen intrinsics.

## Settings

**Implemented (LARES-062).** Quick UI preferences (theme, density, date format, week start, the Agenda's default view and range, source references) and the sidebar's state are kept by the app **on this computer, outside the vault**. The dashboard still never writes to the vault.

- **Where:** `settings.json` in the app's config folder (Tauri's `app_config_dir()`: `~/Library/Application Support/lares.dashboard/` on macOS, `$XDG_CONFIG_HOME/lares.dashboard/` or `~/.config/lares.dashboard/` on Linux, `%APPDATA%\lares.dashboard\` on Windows). `lares serve` uses the same file (`cli/src/serve/settings.ts`), so both modes share it. The desktop window stays incognito: nothing else is kept.
- **A closed allow-list (LARES-063):** a flat JSON object, at most 4 KiB, whose keys are only the preferences and the sidebar's state, each with one of its listed values (`theme`: `system`, `light` or `dark`, and so on). It may also hold `b.<16 hex>.hide`, `b.<16 hex>.start` and `b.<16 hex>.zoom` per brain, each with a fixed value shape (hidden sidebar pages, a start route or a zoom percentage), under the same limits and checked by the same Rust and TS code and shared cases ([sidebar settings](../operations/sidebar-settings.md) has the grammar). The list is core's `SETTINGS_ALLOW` (`core/src/preferences.ts`); Rust embeds the same list from `desktop/vault-access/src/settings-allow.txt`, and a test fails if the two differ. Rust (std only) and TS check the same shared cases (`fixtures/conformance/settings.json`); the file is written to a temporary file and renamed.
- **Web mode's one write:** `PUT /api/settings` needs the per-run token, a matching `Host` and `Origin` (when sent), no `Sec-Fetch-Site: cross-site`, and `Content-Type: application/json`: a cross-site HTML form can only send form or plain-text types, and a cross-origin `fetch` with JSON would need a CORS preflight, which the server never grants. Each rejection (401, 421, 403, 415, 400) has a test, and the file is unchanged after it.
- **Versioned preferences:** `.lares/manifest.yaml` may hold `dashboard.preferences` with the same keys ([vault and contract](vault-and-contract.md)). The dashboard only reads it. A local choice wins over the vault's, which wins over the built-in default. Settings turns any preference, or all of them, into a prompt asking the user's agent to write that block.
- **Per-brain choices (v0.5.0):** which sidebar pages a brain hides and which page it opens on, kept in the file under the keys above and **not** in the brain. A local `hide` list **replaces** the manifest's `dashboard.sidebar.hide`, and a local start page wins over `dashboard.home`; a stored start route is checked against the brain as it is now and ignored when its area, tab or view is gone (`ui/src/lib/start-route.ts`). Hidden pages leave the sidebar only; they stay reachable by address and by search.
- **Which folder local choices belong to.** `launch_info` gives the UI `brainScope` (also returned by `GET /api/launch` in web mode): a 16-character lowercase hex string or `null`. It is FNV-1a 64 over UTF-8 `lares-brain` NUL `folder` NUL plus the canonical normalized folder path, including the Windows verbatim prefix. The path is not sent to the UI or stored in settings, and Git is not consulted. This local identifier is not secret: moving the folder changes its choices, while renaming the app does not. Theme and other non-brain preferences remain global; agent settings travel with the brain.
- **Desktop zoom (v0.5.3).** The native window reads the percentage for its own folder at startup and after a successful settings write. Rust and TypeScript accept decimal percentages from 50 through 200 in steps of 10. The default is 100%. The webview scales the whole page, including charts, dialogs and the sidebar. Web mode preserves the desktop key but leaves zoom to the browser. The dashboard needs no extra window permission.
- **Limits.** The file's 4 KiB and 32 entries are unchanged; when a change would exceed them it applies only for the session and the owner sees a save error. A downgrade to a v0.4.7 dashboard ignores the per-brain keys and drops them on its next write.
- **An unreadable file is never read as empty (v0.6.0).** `settings_read` (Rust, `read_settings`) and `GET /api/settings` (`cli/src/serve/settings.ts`) return `{}` only when the file does not exist. A file that is not a regular file, is over the size limit (also when it grows during the read), is not UTF-8 text or is refused by the system is an error whose message names no path. Each save reads the file again before it writes (`createSettingsSaver`), so a read error ends the save with "The settings file couldn't be read" and no write: the file is never replaced, and no brain's choices are dropped. Tests: `vault-access/tests/settings_conformance.rs` and `cli/test/serve-settings.test.ts`.
- **Self-tests** start from the built-in defaults (they never read a user's file) and write only to their temporary HOME (desktop) or a temporary folder (`lares serve`).

## Build and launch (LARES-040)

- **`lares dashboard --build`** runs `vite build` in `desktop/ui` and `cargo build --release --locked` in `desktop/`. There is no Tauri CLI: `custom-protocol` is always on in `Cargo.toml`, `tauri.conf.json` has no `devUrl`, and the UI in `ui/dist` is embedded at compile time.
- **`lares dashboard`** starts `desktop/target/release/lares-dashboard --vault <root> --allow <prefix>…`, with the allow-list read from `manifest.yaml` `dashboard.allow` (default `.`).
- **The window is `incognito`**, so the webview keeps no cache or storage of vault data on disk. The dashboard's preferences go to its own settings file instead ([Settings](#settings)). Windows are created in `main.rs`.
- **Frozen intrinsics:** `ui/public/harden.js` is the first script, in the desktop app and in `lares serve`. It freezes the JavaScript intrinsics with SES-style override taming ([`spec/views.md`](../../spec/views.md)). Tauri's `freezePrototype` is off: it froze only `Object.prototype` and, without taming, broke d3 and Vega.
- **`--web-self-test <url>`** shows a loopback `lares serve` page in a window that no capability covers (no IPC), for `bun run selftest:web`. The UI picks desktop or web by its origin (`tauri:`), never by the presence of `window.__TAURI__`.
- **Commands are declared in `build.rs`** (`AppManifest`), so the capability ACL governs them. `capabilities/main.json` grants only `vault_list`, `vault_read_text`, the three `vault_git_*` reads, `launch_info`, `settings_read`, `settings_write`, `open_external_link`, `open_local_document` (v0.5.2) and `self_test_report`, and no `core:` permission. The Git reads run off the main thread.
- **`--self-test`** runs checks inside the built app's webview and exits 0 only if all pass:
  - embedded UI over the custom protocol;
  - `eval`, `new Function`, inline scripts and network requests blocked by the CSP;
  - the vault commands allowed and still enforcing their rules;
  - core plugin commands denied;
  - core building the snapshot through the Rust reader;
  - on the demo vault, the full walkthrough below; on any other vault (a fresh one from `/setup`, for example), the checks every vault passes: startup, every page every vault has, the local folder scope, Settings and the CSP, with a bounded worst case (LARES-067; `ui/src/self-test-scope.ts` picks by the manifest's vault name, and its test keeps the worst case inside the app's 120 s limit);
  - every page, including the Agenda's list, board and calendar, a linked note and Settings;
  - the sidebar: that it stays fixed while the page scrolls, that the Areas list matches the area cards and that it collapses and expands. The walkthrough checks the three sections, Hide brain, global and local search, composed tabs and the outline ([Testing](../quality/testing.md));
  - Raw data paging and newest-first sorting, the Budget tiles, a tooltip and a month's transactions;
  - a prompt dialog (opens from the page header, locks the scroll without a `<style>` element, closes with Escape), a row menu with "Copy reference" and its toast, and Markdown links that open inside the app with no raw path shown;
  - settings saved through `settings_write` and applied at once (the paper backgrounds in light and dark);
  - the bundled IBM Plex fonts loading and in use;
  - pointer hit tests on table cells, adjacent tabs, agenda rows, board cards and calendar controls. Record tables handle clicks on the row itself, ignoring links and buttons. A native button in the first cell supports keyboard activation. A stretched button on a positioned table row can intercept unrelated clicks in WebKit.
  - the agenda item sheet from the list, the board and the calendar, with the record, the file's Git history and a "Mark as done" prompt citing the reference, closing with Escape;
  - the chart theme on "Games by status" (whole-number ticks, horizontal labels, bars at most 48 px, palette colours, the Plex font) and thumbnails in the palette;
  - no CSP violation and no injected `<style>` element anywhere.

  A Rust unit test checks the same on the compiled context: not dev, no devUrl, `index.html` embedded, and the CSP directives.

  `bun run selftest:desktop` and `bun run selftest:web` (with `LARES_DASHBOARD_BIN` set to the built app) run it on a throwaway Git copy of the demo vault (`scripts/selftest-vault.ts`), so the Changes view has history, including an agent commit that touches `sources/`. `selftest:desktop` then runs it a second time on a fresh vault built from the template (`freshTestVault()`), which used to time out.

## Views

1. **Core views** (any vault). **Implemented in LARES-041**, following [`spec/ui.md`](../../spec/ui.md):
   - Agenda (list, a time board and a month calendar, from core's `agenda()`; the board's columns and the calendar grid are in `ui/src/lib/agenda-model.ts`), and an item sheet (LARES-063) with the item's record from the snapshot and its file's recent commits (`ui/src/lib/history.ts`: the latest 40 commits of `HEAD` through `vault_git_log` and `vault_git_commit`, so the allow-list applies as in Changes);
   - Areas (cards, and a page per `status.md` with a safe Markdown subset whose links between vault pages open inside the app; since v0.5.0 a tab can be an approved Markdown page, [below](#area-pages-v050)) and linked notes;
   - Raw data, the registry and dataset explorer, with search, value filters, sorting and paging (`ui/src/lib/table-query.ts`);
   - **Data issues**;
   - **Settings** ([Settings](#settings)).

   - **Budget** (**Implemented in LARES-050**, finance-ledger only): a built-in module page (ADR 0015 amendment) over the same snapshot, with no route or navigation entry without the module ([`spec/finance-ledger.md`](../../spec/finance-ledger.md));
   - **Changes** (**Implemented in LARES-043**): the commits of `HEAD`, agent turns marked by their `Lares-Agent` trailer (ADR 0017), each with its files and per-file diffs, through the Git reads above.
2. **Declarative views** (**Implemented in LARES-042 and LARES-064**, [`spec/views.md`](../../spec/views.md), [ADR 0019](../decisions/0019-declarative-view-kinds-and-area-tabs.md), with frozen intrinsics and a compile worker for charts): `.lares/views/*.view.yaml`. Each one has a title, a placement (a page, or an area and optionally one of its tabs), a data source (a dataset or registry) and one kind: a Vega-Lite chart, a table, stat tiles or a board, and optionally a short `badge`. Tables, stats and boards are closed schemas computed in core (`core/src/view-kinds.ts`); a stat view has up to eight tiles, and v0.6.0 adds the `per-month` aggregate, tile `tone` and `headline` ([below](#stat-tiles-page-layout-and-charts-v060)); area tabs come from `core/src/area-tabs.ts`. The UI is `ui/src/views/ViewKinds.tsx` (with the record sheet for table rows and board cards) and the tabs in `ui/src/views/Areas.tsx`. The view files are validated by a JSON Schema. "Show monthly leisure spend" is a file, not code. A view over a registry reads the rows doctor accepts and says in its header what its source left out (v0.6.0, [Registry sources](#registry-sources-v060)).
3. **Module views:** React components shipped by a module's `ui/` and registered through a small extension API (`registerView({ id, area, component })`). They receive the snapshot read-only.

## Customization prompts (J5)

**Implemented (LARES-044, decided 2026-12-08; in a dialog since LARES-062).** Page actions on the dashboard open a dialog with a **copy-paste prompt** for the user's own agent. The dashboard shows the whole prompt, copies it to the clipboard on request (or selects it for a manual copy), sends nothing anywhere and still writes nothing. The prompts come from core (`core/src/customize.ts`):

| Button | Where | The agent is asked to |
|---|---|---|
| New view | Views page | create one `.lares/views/<name>.view.yaml` with `placement: page` |
| Add a view to this area | each area page | create one view file with `placement: { area: <name> }` |
| Customize this view | each view (page or area) | edit only that view file |
| Add a date source | Agenda | add or adjust `lares:agenda` annotations in the listed schema files |
| Save to the vault / Save all to the vault | Settings | set `dashboard.preferences` in `.lares/manifest.yaml`, keeping every other key |
| Tell me more | a table row's or board card's record sheet | only read that record and explain it, cited by its reference |
| Mark as done / Postpone / Tell me more | the agenda item sheet | change only that item's status or date field in its file, cited by its reference; or only read and explain |
| Pin to sidebar / Promote in sidebar / Add to a sidebar group / Compose the sidebar / Customize this page (v0.5.0) | an area page's "⋯" menu, a view's menu on an area tab, a card on Views, Views' toolbar, Settings | propose first, then edit `dashboard.sidebar` in `.lares/manifest.yaml` (merged into the existing `dashboard` mapping), or for a page its `pages` in the area's `status.md` and its file; built in `ui/src/lib/sidebar-prompts.ts` |
| Suggest views for my sources (v0.5.0) | Views, when there are no standalone views | propose three to five views from the datasets and notes the brain already has, and create nothing until the owner agrees |

- **Contents:** the user's request (optional), the vault's real datasets and registries with their fields (enum values or types), the view format and its refused keys, and an example: an existing view of the vault (one with the same kind of placement when there is one) or one generated from its first dataset.
- **Only what an agent may write.** A prompt asks only for a view file, a schema change or the manifest's `dashboard.preferences`, the files `lares hook pre-write` lets an agent write. It never names dashboard code (`.lares/app/`) or `CUSTOM.md`. `tests/customize-demo.test.ts` (demo vault) and `cli/test/customize.test.ts` (a vault with no views) send every path every prompt names through the real pre-write hook. That covers the prompts of `core/src/customize.ts`; the v0.5.0 sidebar and explore prompts (`ui/src/lib/sidebar-prompts.ts`) name the manifest, the personalize and lares-views skills, a view file or an area's `status.md`, and their wording is unit-tested (`ui/test/sidebar-prompts.test.ts`), but **their paths are not yet sent through the real pre-write hook**. The prompts treat the page's route and label as untrusted data: the route must match the sidebar's route pattern, the label is flattened to one short line and presented as data.
- **No workarounds.** When a request can't be met with a view file or a schema change, the prompt tells the agent to say so plainly and stop, never to work around it.
- **Code customization by agents.** Agents can't write `.lares/app/` directly, because that folder is excluded from the secret scan. Q-019 was resolved in [ADR 0018](../decisions/0018-release-authenticity-and-review.md). Since v0.4.6 an agent can prepare reviewed local copies of selected presentation files under `custom/ui/` and the owner applies them with `lares ui` ([Reviewed interface source](#reviewed-interface-source-v046)). **Humans can still edit the app code by hand**; `lares doctor` reports such a change as `safety.framework-modified` unless `.lares/app/CUSTOM.md` declares it (then a warning, [distribution](distribution.md)).

## Web mode (`lares serve`, opt-in)

**Implemented (LARES-045):**

- **Code:** `cli/src/serve/` (`vault-access.ts` and `vault-git.ts`, ports of the Rust crate; `server.ts`; `command.ts`). The UI's `ipc.ts` uses the local API unless the page's origin is the desktop app's (`tauri:`).
- **Conformance suites:** `fixtures/conformance/vault-access.json` and `vault-git.json` run unchanged against the Rust crate (`cargo test`), the TS modules and the HTTP API (`bun run test`). Results, error kinds and messages must be identical.
- **Hardening tests:** loopback-only binding, token, `Host`, `Origin`, GET only in normal mode (except `PUT /api/settings`, the settings file outside the vault, with the same checks as the desktop app), and the headers on every response.
- **Token:** it arrives once in the URL fragment (`#token=…`, never sent to the server), moves to `sessionStorage`, and is sent as `X-Lares-Token`.
- **Without a token:** the UI bundle is public; the API is not.
- **Startup:** `lares serve` prints why the desktop app is the safer default before printing the address.

For machines where the desktop build is blocked (antivirus, locked-down Windows). Hardened by default:

- Binds `127.0.0.1` only, on a random port. The bind address is not configurable.
- A random 256-bit per-run token is required on every request (shown in the URL once, then kept in `sessionStorage` and sent as a header; no cookies).
- A `Host` header check (`127.0.0.1:<port>` / `localhost:<port>` only) blocks DNS rebinding. `Origin` is checked on every request.
- Read-only vault API mirroring the Rust commands, with **the same allow-list semantics**. The self-test harness alone accepts `PUT /api/self-test-report` with the same authentication and origin checks. It validates the bounded JSON report in memory and never persists it. The one disk write, `PUT /api/settings`, needs the token like every API call and writes only the dashboard's settings file outside the vault. A shared conformance test suite runs against both the Rust and the TS implementations.
- Everything is bundled, with no CDN. Strict CSP and security headers (`X-Content-Type-Options`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: same-origin`).
- It runs in the foreground and stops when the terminal closes. There is no daemon mode.
- The onboarding explains why the desktop app is the safer default (any local process can reach localhost, and the browser and its extensions see vault data).

## UI quality

The UI follows STYLE-001 to STYLE-010 and A11Y-001 to A11Y-006. The design reference is [`spec/ui.md`](../../spec/ui.md) (STYLE-007). Every async view models loading, empty, success and failure states.

## Daily and Knowledge

Both entry points open Daily. Existing Agenda hashes keep their meaning. See the [UI contract](../../spec/ui.md) and [recall decision](../decisions/0022-durable-recall.md). Capture, Review with agent and Record outcome prepare text for the owner to send. There is no model connection or direct vault mutation.

The provider rechecks visible windows every minute, on focus, when visibility returns and on manual refresh. It reads through the existing port, reuses an unchanged snapshot and recalculates the date: core's `vaultDay` uses `vault.timezone` when it is a known zone, else the system zone (UTC only if that fails too), as the CLI does. The timezone, and nothing else, is also read from a manifest the schema rejects (`snapshot.timezone`). A refresh never carries over data it could not read, so access taken away removes that data from the page:

- A folder below the root that can't be listed, on the first load or on a later one, is left out with everything under it. A warning above the page names it. The rest of the brain and the date keep refreshing, and the folder returns on the first refresh after access is restored.
- A file that can't be read is left out and reported in Data issues.
- If the root can't be listed (or, in web mode, `lares serve` can't be reached), no brain data is shown, only the error, until a later refresh succeeds. The same applies if the snapshot can't be built.

A folder that can be listed but not entered is a failed listing, not an empty one, in the desktop app and web mode, and is named in the warning. Web mode's permission errors name the vault-relative path only.

Web mode on macOS cannot resolve a file or folder without read permission, so its parent's listing leaves it out. The `/api/list` response then carries `X-Lares-Listing-Incomplete: permission`, and the shell says which listed folders have items that can't be read, apart from folders that can't be read at all; the rest of each is shown, and the warning clears on the next complete refresh. The JSON body is unchanged, and the header holds no names, counts or paths. Only an entry the path rules allow sets it, and never a symlink that can't be resolved, whatever it points to. The desktop app sends no such signal: it lists these files, and opening one is reported in Data issues (tests: `cli/test/listing-permissions.test.ts`, `ui/test/permissions.test.ts`, `vault-access/tests/permissions.rs`).

Limits (LARES-119): a denied symlink or its denied target is left out with no warning. The warning does not name the items, so a denied dataset or registry looks absent in its own views, with no Data issues entry. A denied folder the dashboard does not read (such as `derived/`) still marks its parent.

A changed item file closes its detail sheet to prevent actions against an old line number.

The root private directory is denied by both access layers, even with an explicit prefix. **Hide brain** (Cmd/Ctrl+Shift+H or the sidebar button; "Hide vault" through v0.4.7) replaces the whole interface, including open sheets and, since v0.5.0, the search, the find bar and the page outline, until **Show brain** is selected. It does not lock the machine or clear history.

## Note collections (v0.3.0)

[Typed views](../../spec/views.md#typed-notes) use the existing read path. Core projects frontmatter into rows with a stable note path. The dashboard renders lists and safe links, and opens the originating note. Daily includes active ticket notes. Other note types can have their own boards, project tabs and annotated dates. Workspace paths are denied by both backends. The snapshot reader skips replaceable mirrors.

## Personal dashboard

[Personalization](../operations/personalization.md) separates vault content, agent memory and the owner's interface. An empty route uses the manifest home after loading. Explicit hashes win. The optional top menu maps labels to internal routes only. Settings and diagnostic tools stay available in the stock shell. The personal React surface receives the stock page and can render or replace it; selected presentation files can also be edited through reviewed drafts ([below](#reviewed-interface-source-v046)). The launch, settings and vault providers remain outside this component. CSS is bundled locally. No new IPC commands, runtime plug-in loader or read permissions are required.

## Grouped charts and Agenda (v0.4.5)

The frozen page realm extends SES severe override handling for Array.prototype.forEach (Vega Facet) and values (Impute). Only derived objects can define their own values. Both shared properties remain protected. The desktop and web walkthroughs count SVG lines after worker compilation. The isolated renderer test also covers areas, bars, facets and layers.

List, Board and Calendar share an in-page Show closed checkbox. It starts off. Date windows and board recurrence grouping are unchanged.

## Chart labels and size (v0.4.6)

The theme sets Vega-Lite's text colour to the dashboard foreground in both full views and thumbnails. Before compilation it resolves palette tokens, including `foreground` and `muted`, in `mark.color` and `encoding.color.value` at the root and in nested layers. Data fields and label strings are left intact.

A thumbnail (`simplifyThumbnail`) removes a view's interaction parameters, so it also removes what refers to them, or Vega's parser rejects the spec with a dangling signal (v0.5.1; the Vega-Lite compiler accepts it, so only parsing shows it). A conditional channel whose test uses a parameter (`param`, `selection`, or either one inside `and`, `or`, `not` or `test`) loses that condition and keeps its fallback; data-only conditions stay, in order. A `filter` transform that uses a parameter is dropped; the conjuncts of an `and` that do not use one stay as separate filters, in place, because they still restrict the rows. An `or` or `not` that depends on a parameter can't be split and is dropped whole. Field names, literal data and expression strings are opaque and never read. The view's own spec is not changed.

A chart view may set top-level `size: normal | wide` (the schema requires `chart` with it). On an area tab a `wide` chart spans both columns on large screens; the default `normal` keeps two per row, so existing views are unchanged. Standalone pages ignore it.

## Chart tooltips (v0.4.7)

Vega's default tooltip handler writes a native `title` attribute, which can't follow the theme. Charts now pass their own handler (`desktop/ui/src/lib/chart-tooltip.ts`) to the Vega `View`; thumbnails pass a no-op handler, so they show no tooltip and no native `title`. Vega calls the handler on `pointermove` and `mouseout`, and once with nulls from `view.finalize()`.

- **Text only.** Content is set with `textContent`, never as markup. A scalar is one line; an object (what Vega-Lite compiles `encoding.tooltip` to) is a title/value list. Dates, arrays and nested objects are shown as short text. Titles are cut after 40 characters and values after 120, at most 12 rows are listed and the rest summarised as "… N more", and rows are dropped further when the window is too short.
- **Series colours (v0.5.2).** A tooltip row can use a decorative swatch from the live Vega ordinal scale used for a mark's fill or stroke. A missing or ambiguous match leaves the row uncoloured. The theme and series order come from the rendered chart. The tooltip measures its content up to 22rem and the available viewport width.
- **Placement.** `position: fixed` through CSSOM properties, which `style-src 'self'` allows, beside the pointer and clamped to the viewport. `pointer-events: none` keeps the pointer on the chart, so the tooltip never flickers. The element uses the foreground and background tokens, so it follows the light and dark theme (`[data-chart-tooltip]` in `styles.css`).
- **Dismissal.** Escape hides it until the pointer leaves the mark. Scroll and window blur hide it. The listeners exist only while it is visible. Re-rendering a chart or leaving the page finalizes the view and destroys the handler, so no element or listener is left.
- **No new capability.** No dependency, no network, no write path, no IPC. A chart's data still reaches the page only through the existing validated spec and `lares_rows`.

The pure parts (content and placement) and the handler against a stand-in document are covered by `desktop/ui/test/chart-tooltip.test.ts`. A dashboard shows tooltips only after a rebuild.

### Expand links and contextual back (v0.4.7)

- **Expand link.** The header of every `AreaView` (each view on an area tab, whatever its kind) has an icon link beside the "⋯" menu, labelled "Open <title> on its own" with a tooltip. It is a plain hash link to the view's own page (`#/views/<name>`), so it needs no new route, state or capability. In v0.4.7 the menu kept an "Open on its own" item; **v0.5.0 replaced that item with "Pin to sidebar" and changed the tooltip to "Expand view"** (the link, its accessible name and `data-expand-view` are unchanged). A view's own page and thumbnails have no expand link. The change is in `views/Areas.tsx`.
- **Contextual back.** `PageHeader`'s back arrow (`components/common.tsx`) on app routes (`router.ts`) returns to the page the visitor came from inside the app: for an expanded view, the exact area tab. Opened by a direct link or after a reload, it goes to the parent page, as before.
- **Checks.** The dashboard self-test on the demo vault follows the expand link from Car › Costs and checks the link target, the view's page and that Back returns to `#/areas/car/costs`. Both changes need a rebuild.

Escape returns to the area tab only after an explicit expansion. Editing controls, menus, tooltips and dialogs get the first chance to handle it. Desktop mouse buttons 3 and 4 use verified history entries when the webview delivers those events. Browsers retain native navigation.

### Area order and grouped Views (v0.4.7)

`.lares/manifest.yaml` may hold `dashboard.area_order`, an optional list of area folder slugs ([views](../../spec/views.md#area-order-v047)). The dashboard only reads it, like `dashboard.preferences`; an agent changes it by merging into the existing `dashboard` mapping and preserving every sibling key. This optional schema addition requires no edits to existing manifests.

- **Order.** Listed areas come first, followed by unlisted areas alphabetically by title. Doctor warns about repeated names and missing status files. The first occurrence wins. The sidebar, Areas page and Views groups use `areas()` in `lib/vault-model.ts`, which calls `orderAreas` in core. Daily's recent list stays by date.
- **Views grouping.** Standalone views first, then one group per area with at least one view, in the same order, each with a heading linking to the area. Within a group, views follow the area's tabs, including an explicitly positioned Overview. Every view lands in exactly one group, so every view is reachable.
- **View order.** `view_order` in an area's `status.md` ([views](../../spec/views.md#view-order-v047)) maps a tab label to view names. `areaTabs()` in `core/src/area-tabs.ts` puts the listed views first, then the rest by file name; unknown, misplaced and repeated names are ignored and `viewOrderIssues` reports them as doctor warnings. The area page, the tab strip counts and the Views groups all read `AreaTab.views`, so they share one order (`desktop/ui/test/view-groups.test.ts`). On Overview, `views/Areas.tsx` shows one ordered grid after the status text when `areaViewOrder()` lists at least one view of that tab; otherwise the stat tiles stay above the text and the other views follow it, as before. `view_order` is hidden from the status note's field list. The customization prompt for a new view names `status.md` and asks for the new name to be appended only when a list for that tab exists (`core/src/customize.ts`).
- **Area identity.** The optional `icon` and `color` fields of an area’s `status.md` select a static Lucide icon and a theme-aware tint. The sidebar, area cards and headers, grouped Views and recent areas share `AreaIcon`. Without a recognized icon, only the original label appears.

### Stat tiles, page layout and charts (v0.6.0)

None of this adds an IPC command, a capability, a dependency, a network request, a write path or a read beyond the existing allow-list. The format is in [`spec/views.md`](../../spec/views.md), the look in [`spec/ui.md`](../../spec/ui.md) and the upgrade notes in the [migration guide](../../migrations/v0.6.0.md). Dimensions (widths, breakpoints, sizes) are tuned in the stylesheet and the self-tests, so this document does not repeat them.

- **Stat tiles.**
  - *Core:* `core/src/view-kinds.ts` computes the tiles, including `per-month` (calendar months from `since` to `until`, both included, so a partial or empty month counts as a whole month; the total divided by the months, no `compare`). `core/src/views.ts` holds the limits (`MAX_STAT_TILES`, `MAX_VIEW_BADGE`) and the tones. The view schema is the gate; doctor reports an invalid combination as `view.invalid`.
  - *UI:* `ui/src/lib/stat-tiles.ts` holds the pure rules (the format a tile gets, which tile is the headline, the tone, how a `per-month` range is worded); `views/ViewKinds.tsx` draws them. The tone and headline become data attributes (`data-stat-tone`, `data-stat-headline`), which the stylesheet selects on, so a tone is a palette token and never a colour from the view.
  - *Layout* is container queries in `styles.css`: the number of columns follows the room the view is given, not the window, so a tile grid in a column or a card adapts too. The headline sits in the view's header beside the title and badge (`ViewHeader`, paired with `ViewBody hoistHeadline`), and a headline drawn without such a header takes the first row of the grid.
- **Page layout.** `core/src/area-pages.ts` parses `lares-columns` (two columns split by a `:::` line, with the widths `1:1`, `1:2` and `2:1`) and `lares-card` next to `lares-view`, with the same rules: only views already placed on that tab, each once, and a block that cannot be placed is skipped with `framework.page-block-invalid`, so no view is lost. Columns do not nest, and text in a column is ordinary Markdown through the safe renderer. `components/AreaPageBlocks.tsx` draws the blocks: columns are side by side when their own container is wide enough (a container query, so a narrow pane stacks them too), and the DOM keeps the reading order, first column first. `lares-view 2` puts two views side by side whatever their kind; no number keeps the automatic widths, which is what every page before v0.6.0 reads. `lares-card` is drawn by `StatTableCard` (`views/ViewKinds.tsx`): the stat's title heads one card, its tiles come first and the table follows as a second section. A card is one block for the page outline, and the blocks inside a column are listed in reading order.
- **Charts.** Four corrections:
  - *One bar per month.* The colour channel the theme adds to a single-series bar chart carries the axis's `timeUnit`, so it groups as the axis does. A colour per date used to split a month into stacked bars, and a mean or a count was drawn as the sum of its parts (`lib/chart-theme.ts`; a time unit written as an object, `{ unit, step }`, is read too).
  - *Local dates.* A date-only value in a temporal field (`2026-03-01`) is given a local midnight before the rows reach Vega (`lib/chart-rows.ts`). Vega reads a date without a time as UTC while every time unit and label is local, so west of UTC a row of the 1st fell in the previous month. Rows and specs are not changed.
  - *Redraw on a new theme.* The theme's colours are read when a chart is drawn. `lib/chart-appearance.ts` watches `data-theme` (Settings) and the operating system's colour scheme (the System theme) and asks for a new drawing; before, only Settings did.
  - *A clean redraw.* `chart-pipeline.ts` holds what turns a chart and rows into a Vega view (the themed spec, the dated rows, the CSP-safe view); `chart.tsx` and the tests use the same functions. An error belongs to the drawing that caused it: the next drawing clears it and the old marks are removed beside the message.
- **Registry sources.** See [below](#registry-sources-v060).
- **Markdown.** Inline code is drawn with the `--code` accent on a faint tint (`.md-code` in `styles.css`; fenced code and chips keep their own styles). An ordered list keeps the number it starts with (`start`) and continues across blank lines. A link target or bare URL keeps balanced parentheses. The columns and cards of a page hold the same safe subset: no raw HTML, no style, no script.
- **Refresh.** See [Links in notes](#links-in-notes-lares-065) and `lib/open-record.ts`: an open record is found again after a refresh by its `id` (every registry row has one) or by its unchanged row, and closes when it can't be told from its neighbours.
- **Tab addresses.** `core/src/area-tabs.ts` gives a label that loses letters or digits when it is made ASCII (`Идеи`, `Расходы`, a label of symbols only) its own address, an ASCII prefix plus a suffix derived from the label ([`spec/views.md`](../../spec/views.md#tab-addresses-v060)), so the page mapping, the view order, routes and the sidebar agree on one tab. A saved link to such a tab needs the new address.
- **Self-tests** (desktop and web, on the built dashboard): `stat-layout-self-test.tsx` (the measured tile layout, headline and badge at several container widths), `fleet-self-test.tsx` (a page with two cards side by side), `chart-lifecycle-self-test.tsx` (a theme change and a failed drawing), `refresh-self-test.tsx`, `resilience-self-test.tsx` (a view that throws beside healthy ones, and where the missing-data warning sits) and `markdown-code-self-test.tsx`. Unit tests: `ui/test/{stat-tiles,stat-view-render,chart-appearance,chart-rows,chart-render,chart-theme,area-page-model,area-page-blocks,open-record}.test.*`, `core/test/{view-kinds,view-sources,area-pages,area-tabs}.test.ts`.

#### Registry sources (v0.6.0)

A view over a registry reads the rows doctor accepts, by the same rules (`core/src/views.ts`, [`spec/views.md`](../../spec/views.md#rules)):

- a row that breaks the registry's schema or repeats an id is left out, each row once; a file with no value for a required column is not read at all;
- every file of one registry schema is one source, with the union of their columns;
- a column whose every filled cell is a plain number is a number, so `sum`, `average`, `per-month` and chart axes work on it, unless its schema declares text (an id like `007` stays text);
- **Health.** `viewSourceHealth` returns what the source left out. A view's header shows "N invalid rows skipped" and "N files can't be read", linking to Data issues, and an empty view says why (the source can't be read, every row is invalid, or the source is empty). The Views thumbnail says the same in short. A typed-notes view reports nothing, because a note the privacy rules withhold is never counted.

## Sidebar, area pages, search and outline (v0.5.0)

None of this adds an IPC command, a capability, a dependency, a network request, a write path or a read beyond the existing allow-list. The behavior is in [`spec/ui.md`](../../spec/ui.md); this section records where it lives and what bounds it.

### Sidebar

The stock sidebar is General (Daily, Agenda, Views), Workspace (Areas, Budget with finance-ledger, and what the owner pins) and Brain (Knowledge, Raw data, Data issues, Changes), with Hide brain, Settings and the collapse button in a fixed footer. It is read from the manifest and never written ([`spec/sidebar.md`](../../spec/sidebar.md)).

- **Core** (`core/src/sidebar.ts`) reads `dashboard.sidebar` leniently (the manifest schema is the strict gate) and reports unknown routes, areas, tabs and views, Budget without its module and repeats as the doctor warnings `framework.sidebar-unknown-route` and `framework.sidebar-duplicate`. A bad entry is skipped; a section the schema rejects is a manifest error and the default sidebar applies.
- **UI:** `ui/src/lib/sidebar-model.ts` builds the sidebar as data (pins, groups, one current entry, legacy links, hidden pages), unit-tested without a DOM (`ui/test/sidebar-model.test.ts`); `components/Shell.tsx` only draws it. `dashboard.navigation` keeps working while neither `general` nor `workspace` is set.
- **Local choices** (hidden pages, start page) come from the settings file ([Settings](#settings)) and replace the manifest's `hide` and `home`.
- **Prompts** for pinning, promoting, grouping and composing are copy-paste text ([Customization prompts](#customization-prompts-j5)); the dashboard changes nothing.

### Group pages (v0.5.1)

Every group of `dashboard.sidebar.workspace` with a place that exists has its own page at `#/groups/<slug>`, derived from the group's label with no new field ([`spec/sidebar.md`](../../spec/sidebar.md#group-pages-v051)). It adds no IPC command, capability, dependency, network request, write path or read.

- **Core** (`core/src/sidebar.ts`): `groupSlug` derives the address from the label (ASCII letters and digits, one hyphen between runs, at most 64 characters, `group` when nothing is left) and `sidebarGroupPages` returns the groups that have a page: each with its address, whether it owns it and its members. Pins and groups claim their places in order, so a place belongs to its first place (an area's Overview tab is the area itself). A group with no member takes no address; when two groups share one, the second is not the owner and Doctor warns with `framework.sidebar-duplicate` on its `dashboard.sidebar.workspace[n]`. `GROUP_ROUTE` (`groups/<slug>`) is accepted only for `dashboard.home` (the manifest schema) and a start route (`brain-settings.ts`, `desktop/vault-access/src/settings.rs`, the shared cases of `fixtures/conformance/settings.json`). `groups` is not a sidebar page, so it can't be hidden.
- **UI:** `groupPages` in `lib/sidebar-model.ts` resolves the members with the same function as the sidebar's pins (label, icon, colour), so the sidebar's group and its page list the same places in the same order; the group's node links to the page when the group owns its address and only opens and closes otherwise. `views/Groups.tsx` draws the page: an area as the Areas page's own card (`AreaCard`, now exported from `views/Areas.tsx`), any other place as a card with its icon, label and origin, and "No such group" for an unknown address. `router.ts` has the `groups` route (`#/groups` alone is the Areas page); `lib/route-label.ts` names it for Back; `lib/dashboard-search.ts` offers it, first in the results; `lib/start-route.ts` offers it in Settings (Groups) and `homeRoute` falls `dashboard.home` back to Daily when its group is gone.
- **Back** needs nothing new: the cards are ordinary links on a page, so the navigation history that already returns Back from a view to its area tab returns from a member to the group.

### Area pages

An area's `status.md` can opt a tab into a Markdown page with `pages`, a mapping from tab label to a file in `areas/<area>/pages/` ([`spec/views.md`](../../spec/views.md#area-pages-v050-layout-v060)). Since v0.6.0 a page can also hold `lares-columns` and `lares-card` blocks and an explicit `lares-view 2` ([Stat tiles, page layout and charts](#stat-tiles-page-layout-and-charts-v060)); the rules below (only views of that tab, each once, fail closed) apply to them unchanged.

- **Core:** `core/src/area-tabs.ts` reads `pages` (`readPages`, a file name `[A-Za-z0-9][A-Za-z0-9_-]{0,63}.md`, Data reserved, labels of at most 40 characters, and a tab, address or file named twice resolved to the first entry with a warning that names both tabs) and sets `AreaTab.page` only when the file is in the snapshot (the set of paths is built once per snapshot); `core/src/area-pages.ts` splits the body into text and `lares-view` fences (`parsePageBody`; a fence closes only on a line of the same mark at least as long as its opening, so a `lares-view` inside other fenced code is an example) and composes the blocks (`composePage`). Each fence names one or two views **already placed on that tab of that area**: it never adds, moves or hides a view, a view shows once, and the views no fence names follow in the tab's order. **Fail closed:** the only reader of a page is `readPageFile`, which refuses a path that is not `areas/<area>/pages/<file>.md`, a hidden one (`visiblePath`), a page marked private or restricted (`withheld`) and frontmatter that is invalid, never closed or not a mapping; a refused page is not parsed for fences and the tab falls back to its usual layout. Problems are warnings (`framework.page-invalid`, `page-missing`, `page-withheld` (one generic warning on the status note, with nothing from the page), `page-block-invalid`, `page-view-unknown`, `page-view-misplaced`, `page-view-duplicate`) and the page that can be composed is composed.
- **UI:** `ui/src/lib/area-page-model.ts` reads the file from the files the dashboard already read through the allow-list and through `readPageFile` (a file it may not show, or a missing one, gives the tab as it was without `pages`; a text-only tab then shows an empty state that says its page can't be shown), `components/AreaPageBlocks.tsx` draws text with the safe Markdown renderer (no raw HTML) and the views with the area page's own grid, and `views/Areas.tsx` places it, keeping the status note in a disclosure on a page-backed Overview. Every block carries `data-page-block` and `data-page-kind` for the outline.
- **No new trust:** a page is a note. Writing one is the agent's job through the normal hooks, and the page's views are the validated view files, so a page cannot add data, a request or an action.

### Search, find, outline and fades

- **Search and find** (`components/DashboardSearch.tsx`, `lib/dashboard-search.ts`, `lib/page-find.ts`, `lib/knowledge-link.ts`, `lib/knowledge-memory.ts`, [dashboard search](../operations/dashboard-search.md)). Places come from the snapshot (pages, areas and tabs, views); notes and records come from **core's context index**, the same privacy-filtered entries as Knowledge and `lares search` (never raw `sources/`, the private root folder or withheld notes). Find reads the rendered text, draws matches as DOM ranges with the CSS Custom Highlight API and never edits the page. The last query and the last find text live in memory only. The stylesheet (`dashboard-search.css`) is bundled, so the CSP is unchanged.
- **Page outline** (`components/PageOutline.tsx`, `lib/page-outline.ts`) lists the headings, view titles, stat groups and marked blocks of a long page. It reads the page's DOM, changes nothing and stores nothing.
- **Scroll fades** (`lib/scroll-fade.ts` and the hooks in `lib/use-scroll-fade.ts`, used by the sidebar, menus, wide tables and the outline) set data attributes only; `styles.css` draws the fade.
- **Keys and web differences.** Cmd/Ctrl+K opens the search in both modes. Cmd/Ctrl+F focuses the page's own search box (Views, Knowledge) and otherwise leaves the browser or desktop host's existing find dialog open. Mouse buttons 3 and 4 (Back and Forward) are handled in the desktop app only. The Hide brain shortcut works in both.

**Verification status.** Pure parts have unit tests: `core/test/{sidebar,area-pages,brain-settings}.test.ts`; `ui/test/{sidebar-model,sidebar-prompts,start-route,local-settings,brain-scope,digest,area-page-model,dashboard-search,page-outline,scroll-fade,route-label,group-route}.test.ts` (group pages, v0.5.1: addresses, members, owners, start page and home fallback, search, route and schema). The built dashboard walkthrough exercises the integrated controls ([Testing](../quality/testing.md)).

## Linked local documents (v0.5.2)

**Implemented in v0.5.2** after the [release checklist](../quality/testing.md#release-checklist) passed for the release commit. Decision: [ADR 0024](../decisions/0024-open-linked-local-documents.md). Tracked as LARES-110.

- **Chip.** In the desktop app, a relative Markdown link in a note, a status page, a composed area page or a table cell whose target is an existing PDF, PNG, JPEG or WebP file in an allowed place becomes an accessible chip. Its label is the real file name and its accessible name is `Open <filename>`. The decision comes from the directory metadata the dashboard has already read through `vault_list`. It reads, decodes, thumbnails and previews no content, before or after the click, and a hover, focus, search or page load calls no command. Unlisted files, unsupported extensions, web-mode documents and `file:` links stay plain text. A listed symlink or a file with the wrong signature can have a chip but fails on activation. Note links, table links and `https://` chips are unchanged.
- **Command.** `open_local_document({ path })` is called only from the chip's activation. In Rust (`desktop/vault-access`, same crate and tests as the readers) it requires a vault-relative path that is already clean and normalized, then checks, whatever the UI sent: the launch allow-list (`sources/` only for an opted-in subfolder); no protected name (any hidden segment, so `.git` and `.lares` too, `node_modules`, `private`, `restricted`, `local-only`, a top-level `workspaces`, an application or package bundle folder, or a name unsafe on Windows); no symbolic link from the vault root down, with the canonical path equal to the requested one; a regular file; and an extension from the closed list whose leading signature matches (PDF `%PDF-`, PNG, JPEG, WebP). The whole check runs a second time immediately before the launch, and the file's identity and length must not have changed. Only then does the system's launcher for default applications start (`/usr/bin/open` on macOS, `xdg-open` elsewhere, `rundll32` on Windows), with no shell, the canonical absolute path as a single argument and no waiting. Reading the first bytes for the signature is the only content read and never leaves Rust. The command returns the same generic error for all refusals and starts nothing.
- **Self-tests never launch.** `--self-test` runs every check and returns the outcome without starting an application. The tests use fictional fixtures (a throwaway vault with one file of each type, disguised and truncated files, links, folders and a protected folder) and a stub launcher that records calls, so a test can assert that a valid chip click calls it exactly once and that each refusal calls it never. `lares serve` has no counterpart, so the web self-test asserts the chips are plain text.
- **Link base for composed pages.** A relative link in a composed area page (`areas/<area>/pages/<name>.md`) resolves from that file's own folder, not from the area's `status.md` as before. A status page and an ordinary note keep their existing base. This applies to the links the dashboard already follows (notes, areas, registries and datasets) as well as documents, so a link written for the old base in a composed page needs adjusting ([migration](../../migrations/v0.5.2.md)).
- **Limits (the same ones as in the [threat model](../security/threat-model.md#opening-local-documents-v052)).** Check and open are not atomic, so a local process that can write inside the vault can still replace the file in between. A signature and extension prove the kind of file, not that its content is harmless, and the viewer runs outside Lares' hardening. The command does not choose the application, and a type may open in an unexpected one on a misconfigured system.

### Readable Markdown pages (v0.5.2)

- **Width.** A paragraph, list or quotation in rendered Markdown never runs wider than about 72 characters (`72ch`), so lines stay readable on a wide window. A table or a code block is not held to that measure: it uses the width the page offers and, when its content is wider, scrolls inside its own box (`overflow-x: auto`, with the existing scroll fade) instead of widening the page or being clipped. The change is presentation in `ui/src/markdown.tsx` and `styles.css` and adds no component, dependency or permission.
- **Page outline.** A view placed on a composed area page or tab owns its heading, so the outline lists each such view once. Two charts with the same title on one row are two destinations. A stat group inside a view is no separate block. Other repeated labels on the same line are still merged (`lib/page-outline.ts`, `components/PageOutline.tsx`). The shell keys the outline by the route, so a page change drops the previous page's outline and bottom fade at once instead of listing the old page until the next scan, and a line can't point at a block that is gone.
- **Area and group titles.** The header title of an area and of a group page puts its icon and its text in separate flex children (`AreaTitle` in `components/AreaIcon.tsx`), so WebKit's balanced line breaking and a reused heading during sidebar navigation can no longer move the icon off the first line or wrap a short name. A self-test measures the icon, Back arrow and first letter after consecutive sidebar clicks.

## Upgrade to v0.5.0

The release ships the interface and settings checks as code, so the upgrade plan names them for review. The release changes files the planner classes as **security-relevant**, so the plan is applied with `--terminal` confirmation, not chat approval ([distribution](distribution.md), [migration](../../migrations/v0.5.0.md)):

- `core/src/index.ts` (it exports the new sidebar, area-page and brain-settings modules and the core version), under "Hooks and agent integrations";
- `desktop/vault-access/` (`src/settings.rs` and its conformance test, which check the per-brain settings keys) and `cli/src/serve/settings.ts` (the same check for web mode), under "Dashboard access, capabilities and permissions".

The other files (the interface, `core/src/sidebar.ts`, `area-pages.ts`, `brain-settings.ts`, `area-tabs.ts`, schemas, skills, the stock modules' `lares` ranges) are ordinary. Changes to `.lares/app/` files declared in `CUSTOM.md` are reported as overlaps ([Reviewed interface source](#reviewed-interface-source-v046)); the interface files most likely to overlap are the shell, the area, Views and Settings pages, `settings.tsx` and `styles.css`. The upgrade does not edit `dashboard` in the manifest. Rebuild the dashboard after upgrading.

## Upgrade to v0.5.1

The release fixes the small chart previews that failed on hover bands (`ui/src/lib/chart-theme.ts`, see the chart theme above) and adds [group pages](#group-pages-v051). Its plan needs `--terminal` confirmation, like v0.5.0's ([distribution](distribution.md), [migration](../../migrations/v0.5.1.md)):

- `core/src/index.ts` (the core version only), under "Hooks and agent integrations";
- `desktop/vault-access/src/settings.rs` (a start route may begin with `groups`), under "Dashboard access, capabilities and permissions".

The rest (the interface, `core/src/sidebar.ts`, `brain-settings.ts`, `issues.ts`, the manifest schema's `home` pattern, the skills) is ordinary. The upgrade does not edit `dashboard` in the manifest. Rebuild the dashboard after upgrading.

## Upgrade to v0.5.2

The release adds [linked local documents](#linked-local-documents-v052) and readable Markdown pages. Its plan needs `--terminal` confirmation, as v0.5.0's and v0.5.1's ([distribution](distribution.md), [migration](../../migrations/v0.5.2.md)). The installed planner gives the final list; the files it flags are:

- `core/src/index.ts` (the core version), under "Hooks and agent integrations";
- `desktop/vault-access/` (the new document check), `desktop/src-tauri/` (`build.rs`, `main.rs`, `capabilities/main.json` and the permission files: a new command in the capability list), under "Dashboard access, capabilities and permissions".

The interface (Markdown rendering, link chips, composed pages, outline, area and group titles, styles) and the skills are ordinary files, and the upgrade does not edit `dashboard` in the manifest. Rebuild the dashboard after upgrading, because the Rust command and the interface are compiled in.

## Reviewed interface source (v0.4.6)

The personal interface is **trusted UI code**, distinct from the protected core. It runs inside the dashboard's own webview, under the same CSP, frozen intrinsics, read-only vault port and capability list, and adds no IPC command, plug-in loader or permission. Two reviewed routes copy source into `.lares/app/desktop/ui/src/`:

- the fixed pair `personal/Surface.tsx` and `personal/surface.css` from `custom/ui/` (`lares ui plan` and `apply`, as in v0.4.0);
- selected presentation files, edited as local copies. `lares ui draft <relative-path>...` copies the active file to `custom/ui/edits/<base-content-hash>/<relative-path>`, never overwriting. `lares ui plan <relative-path>...` prints diff commands and binds a digest to the active source and drafts. A draft whose base hash no longer matches the active file is stale and needs a new draft. `lares ui apply <relative-path>... --approve ordinary:<digest>` copies only the reviewed files and declares each in `.lares/app/CUSTOM.md`. It never builds, launches or commits.

**Selectable paths** (relative to `desktop/ui/src/`, existing files only): presentation `.tsx` under `views/`; `components/` including `components/ui/`; the display models `lib/chart-theme.ts`, `lib/agenda-model.ts`, `lib/daily-model.ts`, `lib/table-query.ts`, `lib/status.ts` and `lib/utils.ts`; `styles.css`; `fonts.css`. Everything else is refused: the vault reader and IPC adapters, providers, settings, `public/harden.js`, the Rust layer, tests, configuration, new files, absolute or climbing paths and symlinks. The checks in `lares ui plan` (allowed paths, base hash, secret scan, new imports limited to presentation code, and no more network, storage, dynamic-code or HTML-injection patterns than the stock file) are heuristic text matching. They catch honest mistakes. They are not a sandbox and can miss obfuscated code. The real controls are the dashboard's CSP, frozen realm, read-only vault port and Rust layer, so UI code that tries to write or fetch still fails there, and the owner's review of the printed diff looks for the attempt.

A named file is therefore reviewable code the owner approves, not a blanket right to edit the application. Review covers imports, assets, any use of storage or the network, and narrow layouts.

**Upgrade interaction.** Declared files stay in the three-way upgrade. The plan flags any release change that overlaps a declared file, including one that converges on the same fix. The agent compares the semantics of both sides with the owner. Overlap reports cover `.lares/app/` files and appear only once v0.4.6 is installed. No overlap is discarded or overwritten automatically. A `conflict` stops the upgrade and follows the recovery route in [distribution](distribution.md#reviewed-interface-source-v046): recoverable commit, ref and draft, owner choice, an approved `reset-app --path` for the named files only (all their local edits are lost until reapplied; the `CUSTOM.md` declaration stays), upgrade, a fresh draft on the new release, and the edits still needed reapplied. `--feature "Dashboard source edits"` resets every file edited through `lares ui` and is never used for one edit. Drafts are kept.

**Security-sensitive upgrade.** The release that introduces this route (v0.4.6) changes `cli/src/ui.ts`, `cli/src/main.ts`, `cli/src/upgrade.ts` and `core/src/index.ts`. Upgrading to it from v0.4.5 therefore requires `--terminal` confirmation, not chat approval, and those files are reviewed as code.


## Rich Markdown (v0.5.3)

The inline parser handles nested marks and protects code spans and URL targets. It limits nesting to four levels and leaves excess delimiters literal. The same parsed text determines compact table cells. Consecutive lines beginning with `>` form a quotation. A quotation can contain lists, tables and code.

### Wrapped list items (v0.5.4)

`ui/src/lib/markdown-blocks.ts` reads a list item as its marker line plus the lines that wrap it. In the list branch of `parseBlocks`, a non-blank line that is not itself an item and does not start another block (`startsBlock`, shared with the paragraph branch: a heading, a table row, an opening fence, and a `>` line while quotations may still start) is appended to the last item with one space, after trimming its indent and trailing spaces. Indented and lazy lines are treated the same, since CommonMark accepts both. The first line always matches the list marker, so every pass still moves forward and malformed input cannot loop. The inline parser then reads the joined text, so a mark, strike, code span or link that spans the line break renders as one run, and a task item's `[ ]` or `[x]` is read from the joined text. A blank line, a heading, a table row, a fence and an unquoted line inside a quotation still end the list or the quotation. Nested lists and loose lists stay out of scope: sub-items share one flat list, each joined with its own wrapped lines. Tests: `ui/test/markdown-blocks.test.ts`, `ui/test/markdown-render.test.tsx`, and the built-app check in `ui/src/markdown-rich-self-test.tsx`. No dependency, permission or CSP change.

Registry table cells and detail panels resolve relative links from the registry file. In the first column of an interactive row the button owns the click, so formatting survives but links render as labels. In other cells the link handles its own click. CSV fields stay literal. Sorting and filtering use original values.

## Upgrade to v0.5.3

The [upgrade guide](../../migrations/v0.5.3.md) covers the desktop settings change and Markdown rendering. Review the core entry point, desktop settings validator and window startup code with the installed planner. Rebuild the app to pick up both the native window changes and the embedded UI. There is no automatic conversion of status notes or registry values.
