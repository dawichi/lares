# Sidebar, start page and zoom settings

**Status:** Implemented for v0.5.0 (settings channel, scope, Settings section, startup route). **Desktop zoom** is implemented in v0.5.3: it ran in the built macOS app, see [Desktop zoom](#desktop-zoom) and [Gaps](#gaps).

The dashboard lets an owner, on one computer, hide built-in pages from the sidebar, choose the page it opens on and (desktop app, v0.5.3) zoom the window, separately for each brain. These are local choices: they never enter the brain, are not versioned with it and do not change what the brain's own manifest says. They use the dashboard's existing settings file and its existing checks; there is no new command, capability, permission or file.

## What the owner can choose

| Choice | Values | Where it shows |
|---|---|---|
| Pages in the sidebar | any of `daily`, `agenda`, `views`, `areas`, `budget`, `knowledge`, `data`, `issues`, `changes` | Settings, "Sidebar and start page" |
| Start page | a built-in page, an area, an area's tab, a sidebar group's page (v0.5.1) or one view | the same section |
| Restore defaults | forgets both choices for this brain; it keeps the zoom | the same section |
| Zoom (desktop app only) | 50% to 200% in steps of 10; 100% is the default | Settings, Appearance, and the keyboard ([Desktop zoom](#desktop-zoom)) |

- **Settings and Hide brain are not in the list**, so they can't be hidden. Hiding a page only removes it from the sidebar: it stays reachable by its address and by search.
- **Precedence.** A local list of hidden pages replaces `dashboard.sidebar.hide` in the brain's manifest (the replacement is total: an empty local list shows every page). A local start page wins over `dashboard.home`. With no local choice the manifest applies, then the built-in default.
- **A start page that no longer exists** (an area, tab or view that was removed, a group that was renamed, emptied or removed, or Budget without the finance-ledger module) is ignored: the brain's own start page opens. A group's address comes from its label, so renaming the group in the manifest stops matching a stored `groups/<old>` choice. The choice stays stored, so it works again if the page returns.
- The start page applies when the dashboard opens at its root address. Reloading on another page keeps that page.
- The section's **Customize sidebar** button (`<SidebarAction route="settings" label="Sidebar" action="customize" />`) is the separate prompt for the owner's agent that changes the brain's own sidebar. It writes nothing itself.

## Where it is stored

The dashboard's own settings file, `settings.json`, in the app's config folder, outside the brain. Desktop and `lares serve` share it ([dashboard](../architecture/dashboard.md#settings)). It is a flat JSON object of short lowercase strings. Besides the fixed keys of core's `SETTINGS_ALLOW` (the preferences and `sidebar`), it may hold three keys per brain:

```json
{
  "theme": "dark",
  "sidebar": "expanded",
  "b.3f9c0a7d51e2b684.hide": "agenda,views",
  "b.3f9c0a7d51e2b684.start": "areas/health/charts",
  "b.3f9c0a7d51e2b684.zoom": "130"
}
```

| Key | Value |
|---|---|
| `b.<scope>.hide` | `none` (an explicit empty list), or distinct page keys from the list above, separated by commas, with no spaces |
| `b.<scope>.start` | a route without `#/`: first segment one of the page keys above, or `groups` (v0.5.1, `groups/<slug>`), then at most two more segments, each 1 to 64 characters of `[a-z0-9_-]`, 160 characters at most. `groups` is not a page key, so it can never be in `hide` |
| `b.<scope>.zoom` | (v0.5.3) the window zoom in percent: plain decimal text, 2 or 3 digits with no sign, space or leading zero, from `50` to `200` in steps of 10 (`50`, `60`, … `200`). The dashboard never writes `100` (no entry is the default), but an entry that holds `100` is valid and is kept as it is |

`<scope>` is exactly 16 lowercase hexadecimal characters. Anything else is refused, in the same places as every other settings write:

- **Rust** (`desktop/vault-access/src/settings.rs`, `check_brain_entry` and `parse_zoom`, standard library only) before `settings_write` replaces the file.
- **`lares serve`** (`cli/src/serve/settings.ts`, using core's `brain-settings.ts`) for `PUT /api/settings`, behind the unchanged token, `Host`, `Origin` and `Content-Type` checks.
- **The dashboard** when it reads the file: an entry that breaks the rules is ignored, not applied.

The two implementations run the same cases (`fixtures/conformance/settings.json`: valid lists and routes, `settings` as a hidden page, repeats, empty and malformed lists, a fourth segment, empty segments, `..`, uppercase, `%`, a leading `/`, scopes of the wrong length or case, unknown per-brain settings, non-string values, 64 and 65 characters per segment, and for zoom the ends of the range, values outside it or off its steps, signs, spaces, leading zeros, `%`, fractions, numbers instead of strings and a zoom key without a brain). The fixed list of keys (`settings-allow.txt`) is unchanged, so the parity test between it and core's `SETTINGS_ALLOW` still holds.

**Limits are unchanged:** 4096 bytes and 32 entries for the whole file. With the eight fixed keys, that leaves 24 entries: eight brains if each has all three choices, more if they have fewer. If a change would exceed either limit, it applies only in this session, except a zoom change, which doesn't apply at all ([Desktop zoom](#desktop-zoom)). The dashboard reports the failed save and keeps the existing entries.

**A file that can't be read is not an empty one.** Only a missing file reads as `{}` (nothing saved yet). A file that is there but over 4096 bytes, not UTF-8 text, not a regular file, or refused by the system is an error in both readers (`read_settings` in Rust, `readSettings` in `lares serve`), with the message "the settings file can't be read: …" and no path in it. Valid JSON that isn't an object, or text that isn't JSON, is refused by the dashboard's saver in the same way. A save always reads first and refuses to write after an error, so the file, every brain's choices and its zoom included, stays as it is and the dashboard shows the message in a toast. Until the file can be read again the dashboard starts with its defaults and the desktop window starts at 100%, and the first change that can be saved after the file is fixed builds on what it holds. Fix or move the file by hand: the dashboard never deletes or truncates it.

Saves are queued in each window. Before writing, the dashboard reads the current file and applies only the changed keys. This keeps changes already saved by another window. Two processes that both read before either writes can still overwrite each other's changes.

Other keys in the file are preserved as the dashboard preserves them today: every known preference and the sidebar state are read and written back unchanged, and another brain's entries are written back as they were. Changing the sidebar, the start page or a preference keeps the brain's zoom, and changing the zoom keeps everything else.

## How a brain is identified (the scope)

The dashboard receives a local identifier from `launch_info` at startup, also exposed by `GET /api/launch` in web mode. `brainScope` is either `null` or 16 lowercase hexadecimal characters. It is the first 16 hex characters of FNV-1a 64 over the UTF-8 bytes of `lares-brain` NUL `folder` NUL plus the canonical normalized folder path (with the Windows verbatim prefix). The path is never sent to the dashboard or stored in settings; Git is not consulted. This identifier is local and is not a secret.

Properties:

The identifier distinguishes folders on this computer. Moving a folder changes its local choices; renaming the app does not. Other local settings such as theme remain global. Agent settings and defaults remain in the brain and travel with it.

Cases that are not the normal one:

| Case | Scope | Effect |
|---|---|---|
| Folder cannot be identified | `null` | The per-folder choices are unavailable; global preferences remain usable |

The launch identifier is available at startup. `useSettings().hiddenPages` is `undefined` when there is no local choice, so the manifest's `dashboard.sidebar.hide` applies.

## Desktop zoom

The desktop app can zoom its window from 50% to 200% in steps of 10, separately for each brain on this computer. Web mode (`lares serve`) has none: its keys and its page zoom belong to the browser, the shortcuts below are not claimed there, and Settings shows no zoom row.

- **Keyboard.** Command (macOS) or Ctrl (Linux, Windows) with `+` or `=` zooms in, `-` zooms out and `0` goes back to 100%. The key is read by what it types, so a layout where `+` is a key of its own (Spanish) works the same as one where it is Shift and `=`; the keypad's `+` and `-` work by position, and its `0` when it types `0`. Alt is never allowed (AltGr is Ctrl and Alt on Windows and Linux), nor are Command and Ctrl together, an input method's composition or a key something else already handled. The keys work wherever the focus is, as in a browser. A held key repeats.
- **Indicator.** After every change, including a press at either end of the range, the percentage shows for about a second at the bottom of the window. It is a polite live region.
- **Settings.** Appearance has a Zoom row with zoom-out and zoom-in buttons, the current percentage and Reset, and a "Set on this computer" badge when the zoom isn't 100%. It is off, with a note, while the brain can't be told apart (no scope), and absent in web mode.
- **Reset** removes the entry instead of storing `100`. Restore defaults in "Sidebar and start page" doesn't touch the zoom.

**How it is applied.** The page cannot zoom itself: the window's capability has no webview permission, and no command exists for it. The app applies the zoom in Rust, from the settings file: `settings_write` (the existing command) sets the calling window's zoom from this brain's entry right after the file was written, and the same rule runs once at start, before the page loads. Only this brain's `b.<scope>.zoom` counts. At start the file is read entry by entry (`brain_zoom`): a value outside the grammar, another brain's entry or a file that can't be read leaves 100%. The zoom is always the one in the file, so a write that doesn't change the zoom (a theme change) sets the same zoom again. The webview's zoom is a page zoom: the window's width in CSS pixels shrinks as the zoom grows, so the responsive layout follows.

**What this means for saving.** A zoom is a choice made by saving it, so it can't "apply until the dashboard closes" the way the other choices do. The dashboard keeps the zoom it last asked for and the last one that was saved (`lib/zoom.ts`):

- Every press starts from the zoom last asked for, so five quick presses are five steps even before the first save returns. One save runs at a time and always carries the latest ask: presses that arrive during a save are folded into the next one, so the window catches up in at most one more write.
- A save that fails (the file can't be read, is full or can't be written) leaves the window where it was, puts the percentage back at the saved zoom, drops the presses made meanwhile and shows a toast. The next action starts again from the saved zoom.
- Zoom saves go through the same queue as every other settings save, read the file again and change only their key. Two processes writing within the same few milliseconds can still lose a change.

**Charts.** The theme chooses some things from the container's width when a chart is drawn (the cap on a bar, flat or angled labels, the number of ticks), and Vega only stretches the finished chart. A chart that was open when the zoom (or the window, or the sidebar) changed the container's width by 8 CSS pixels or more is drawn again once the width has been still for 150 ms. Without it, a bar chart opened at 100% and zoomed to 200% kept 48 px bars in slots of 43 px. Tables and code keep scrolling inside their own boxes, and the page doesn't scroll sideways.

## What the dashboard exposes

`useSettings()` (`ui/src/settings.tsx`) gains:

| Name | Meaning |
|---|---|
| `hiddenPages` | `readonly string[] \| undefined`: the local list of hidden page keys; `undefined` is no local choice (use `dashboard.sidebar.hide`); `[]` is "show every page" |
| `startPage` | the stored start route text, or `undefined` |
| `brainScope` | the 16-character local folder identifier, or `null` |
| `setHiddenPages`, `setStartPage`, `restoreBrainDefaults` | changes for the current brain; no-ops until the scope is ready |
| `zoom`, `zoomAvailable`, `setZoom`, `zoomBy`, `zoomNotice` | (v0.5.3) the zoom asked for in percent (100 when there is no choice); whether it can be used (desktop app and a ready scope); a step of the range; `in`, `out` or `reset`; and the last ask with a counter, which the indicator shows |

`App.tsx` resolves the start page against the brain as it is now (`lib/start-route.ts`) and passes it to the router as the home route, ahead of `dashboard.home`.

## Why this is not a larger boundary

- **No new IPC or capability.** The folder identifier comes from the existing launch information. The only write is the existing `settings_write` (desktop) or `PUT /api/settings` (web), with a wider but still closed grammar. In the desktop app `settings_write` also sets its own window's zoom from the checked entry (Rust, no webview permission for the page): its one effect beyond the file, bounded to the 16 values of the grammar.
- **Still outside the brain.** Nothing is written to the brain; the dashboard stays read-only.
- **Bounded.** The entry count and size limits are unchanged, every value has a fixed shape of at most 160 characters from a small alphabet, and none can name a file, a URL or a command. A stored route is only ever compared with the pages the brain actually has.
- **Not a secret.** The file holds preferences. Settings can restore the sidebar, start page and zoom independently of the files in the brain.

## Tests

- Rust: shared cases and direct checks in `desktop/vault-access/tests/settings_conformance.rs`, including the unreadable-file cases (missing, empty, exactly 4096 and 4097 bytes, not UTF-8, a folder in its place, a config folder that is a file, no permission) and that a brain's zoom survives a read.
- `lares serve`: the same cases in `tests/serve-settings-conformance.test.ts`, including that the fixture lists every hideable page; the API and that the file limits match core's in `cli/test/serve-settings.test.ts`. The same unreadable-file cases run on the real storage, and `GET /api/settings` answers with the error, not `{}`. `tests/settings-storage.test.ts` runs the dashboard's saver on that real storage (temporary folder, invented choices): an absent file is created, other brains' zoom, start page and hidden pages are kept, and an oversized, non-text or non-file settings file is never saved over.
- Core: `core/test/brain-settings.test.ts` (key and value shapes).
- Dashboard: tests cover local folder scope, settings read/write order and limits, and start-route options and fallbacks.
- Zoom (v0.5.3): `core/test/brain-settings.test.ts` (grammar, the default is never stored); `fixtures/conformance/settings.json`, run in Rust and in `lares serve`; Rust `settings_conformance.rs` (`parse_zoom`, `brain_zoom`) and `zoom_follows_the_settings_of_this_brain_only` in the desktop crate (the factor the window takes, other brains and bad values); `desktop/ui/test/zoom.test.ts` (the keys on US and Spanish layouts, the keypad, Alt, AltGr, composition, `Ctrl+Insert`; the steps and the ends; fast repeats, folded saves, failure and recovery); `desktop/ui/test/local-settings.test.ts` (zoom kept by other edits, the default removed, the 32-entry limit).
- Built app: `ui/src/zoom-self-test.tsx` (desktop and web) presses the real keys at the window and reads the window's zoom from its layout, the settings file through `settings_read` and the indicator. It covers every layout and keypad key, Reset, fast repeats and both ends, keys that are not zoom, the Settings row, the entry under the opaque key beside other edits, Restore defaults and another brain's entry, a save that fails (a full file: toast, file unchanged, window unchanged), and a chart, wide and short Markdown tables, the page and a menu at 200%, 50% and 100% with the chart and tables already on screen. In web mode it checks that the keys are not claimed and there is no row. It starts from a fresh HOME and puts the file back.
- Desktop self-test: one check in `ui/src/self-test.ts` toggles a page, reads the file back (an opaque `b.<16 hex>.hide` key, no path) and restores the defaults.

## Gaps

- Desktop and web self-tests save and restore sidebar choices and the start route. They use a temporary home.
- **Zoom** ran in the built macOS app (WKWebView page zoom) and in the web-mode self-test. Linux (WebKitGTK) and Windows (WebView2) are not verified: the same call is used and its result is ignored if it fails, so the choice stays saved and the next start applies it. Pinch and Ctrl-scroll zoom of the webview are not handled.
- That a saved zoom is applied at start is covered by Rust unit tests and by a manual run of the built app with a seeded settings file (a saved 90% opened the window at 1222 CSS px from 1100, and another brain's entry was ignored); the walkthrough itself needs a fresh HOME and refuses a saved zoom. The release checklist asks for a check after reopening the app.
- A zoom that was saved but couldn't be applied to the window (the call to the webview failed) shows as saved and is applied at the next start. Another process editing the file doesn't change an open window until the dashboard next saves or restarts.
- The rest of the self-test assumes the default zoom. With a zoom saved before it starts (a seeded 150% or 200%), the full walkthrough stalls at the narrower width, and at 90% its measure checks fail. The zoom checks themselves go to 200% and 50% and put the window back.
- The folder identifier is local and can change when the folder moves. Agent settings remain in the brain and travel with it; theme and other non-brain preferences remain global.
- A downgrade to an earlier dashboard ignores the per-brain entries and drops them on its next write.
