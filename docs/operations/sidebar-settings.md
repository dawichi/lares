# Sidebar and start page settings

**Status:** Implemented for v0.5.0 (settings channel, scope, Settings section, startup route). Not yet run in the built desktop app or in a browser: see [Gaps](#gaps).

The dashboard lets an owner, on one computer, hide built-in pages from the sidebar and choose the page it opens on, separately for each brain. These are local choices: they never enter the brain, are not versioned with it and do not change what the brain's own manifest says. They use the dashboard's existing settings file and its existing checks; there is no new command, capability, permission or file.

## What the owner can choose

| Choice | Values | Where it shows |
|---|---|---|
| Pages in the sidebar | any of `daily`, `agenda`, `views`, `areas`, `budget`, `knowledge`, `data`, `issues`, `changes` | Settings, "Sidebar and start page" |
| Start page | a built-in page, an area, an area's tab, a sidebar group's page (v0.5.1) or one view | the same section |
| Restore defaults | forgets both choices for this brain | the same section |

- **Settings and Hide brain are not in the list**, so they can't be hidden. Hiding a page only removes it from the sidebar: it stays reachable by its address and by search.
- **Precedence.** A local list of hidden pages replaces `dashboard.sidebar.hide` in the brain's manifest (the replacement is total: an empty local list shows every page). A local start page wins over `dashboard.home`. With no local choice the manifest applies, then the built-in default.
- **A start page that no longer exists** (an area, tab or view that was removed, a group that was renamed, emptied or removed, or Budget without the finance-ledger module) is ignored: the brain's own start page opens. A group's address comes from its label, so renaming the group in the manifest stops matching a stored `groups/<old>` choice. The choice stays stored, so it works again if the page returns.
- The start page applies when the dashboard opens at its root address. Reloading on another page keeps that page.
- The section's **Customize sidebar** button (`<SidebarAction route="settings" label="Sidebar" action="customize" />`) is the separate prompt for the owner's agent that changes the brain's own sidebar. It writes nothing itself.

## Where it is stored

The dashboard's own settings file, `settings.json`, in the app's config folder, outside the brain. Desktop and `lares serve` share it ([dashboard](../architecture/dashboard.md#settings)). It is a flat JSON object of short lowercase strings. Besides the fixed keys of core's `SETTINGS_ALLOW` (the preferences and `sidebar`), it may hold two keys per brain:

```json
{
  "theme": "dark",
  "sidebar": "expanded",
  "b.3f9c0a7d51e2b684.hide": "agenda,views",
  "b.3f9c0a7d51e2b684.start": "areas/health/charts"
}
```

| Key | Value |
|---|---|
| `b.<scope>.hide` | `none` (an explicit empty list), or distinct page keys from the list above, separated by commas, with no spaces |
| `b.<scope>.start` | a route without `#/`: first segment one of the page keys above, or `groups` (v0.5.1, `groups/<slug>`), then at most two more segments, each 1 to 64 characters of `[a-z0-9_-]`, 160 characters at most. `groups` is not a page key, so it can never be in `hide` |

`<scope>` is exactly 16 lowercase hexadecimal characters. Anything else is refused, in the same places as every other settings write:

- **Rust** (`desktop/vault-access/src/settings.rs`, `check_brain_entry`, standard library only) before `settings_write` replaces the file.
- **`lares serve`** (`cli/src/serve/settings.ts`, using core's `brain-settings.ts`) for `PUT /api/settings`, behind the unchanged token, `Host`, `Origin` and `Content-Type` checks.
- **The dashboard** when it reads the file: an entry that breaks the rules is ignored, not applied.

The two implementations run the same cases (`fixtures/conformance/settings.json`: valid lists and routes, `settings` as a hidden page, repeats, empty and malformed lists, a fourth segment, empty segments, `..`, uppercase, `%`, a leading `/`, scopes of the wrong length or case, unknown per-brain settings, non-string values, 64 and 65 characters per segment). The fixed list of keys (`settings-allow.txt`) is unchanged, so the parity test between it and core's `SETTINGS_ALLOW` still holds.

**Limits are unchanged:** 4096 bytes and 32 entries for the whole file. With the eight fixed keys, that leaves room for about a dozen brains. If a change would exceed either limit, it applies only in this session. The dashboard reports the failed save and keeps the existing entries.

Saves are queued in each window. Before writing, the dashboard reads the current file and applies only the changed keys. This keeps changes already saved by another window. Two processes that both read before either writes can still overwrite each other's changes.

Other keys in the file are preserved as the dashboard preserves them today: every known preference and the sidebar state are read and written back unchanged, and another brain's entries are written back as they were.

## How a brain is identified (the scope)

The dashboard receives a local identifier from `launch_info` at startup, also exposed by `GET /api/launch` in web mode. `brainScope` is either `null` or 16 lowercase hexadecimal characters. It is the first 16 hex characters of FNV-1a 64 over the UTF-8 bytes of `lares-brain` NUL `folder` NUL plus the canonical normalized folder path (with the Windows verbatim prefix). The path is never sent to the dashboard or stored in settings; Git is not consulted. This identifier is local and is not a secret.

Properties:

The identifier distinguishes folders on this computer. Moving a folder changes its local choices; renaming the app does not. Other local settings such as theme remain global. Agent settings and defaults remain in the brain and travel with it.

Cases that are not the normal one:

| Case | Scope | Effect |
|---|---|---|
| Folder cannot be identified | `null` | The per-folder choices are unavailable; global preferences remain usable |

The launch identifier is available at startup. `useSettings().hiddenPages` is `undefined` when there is no local choice, so the manifest's `dashboard.sidebar.hide` applies.

## What the dashboard exposes

`useSettings()` (`ui/src/settings.tsx`) gains:

| Name | Meaning |
|---|---|
| `hiddenPages` | `readonly string[] \| undefined`: the local list of hidden page keys; `undefined` is no local choice (use `dashboard.sidebar.hide`); `[]` is "show every page" |
| `startPage` | the stored start route text, or `undefined` |
| `brainScope` | the 16-character local folder identifier, or `null` |
| `setHiddenPages`, `setStartPage`, `restoreBrainDefaults` | changes for the current brain; no-ops until the scope is ready |

`App.tsx` resolves the start page against the brain as it is now (`lib/start-route.ts`) and passes it to the router as the home route, ahead of `dashboard.home`.

## Why this is not a larger boundary

- **No new IPC or capability.** The only reads are the existing `vault_git_log` calls, 64 commits at a time. The only write is the existing `settings_write` (desktop) or `PUT /api/settings` (web), with a wider but still closed grammar.
- **Still outside the brain.** Nothing is written to the brain; the dashboard stays read-only.
- **Bounded.** The entry count and size limits are unchanged, every value has a fixed shape of at most 160 characters from a small alphabet, and none can name a file, a URL or a command. A stored route is only ever compared with the pages the brain actually has.
- **Not a secret.** The file holds preferences. Someone who can write it can only hide sidebar pages or pick a start page, which the Settings page undoes.

## Tests

- Rust: shared cases and direct checks in `desktop/vault-access/tests/settings_conformance.rs`.
- `lares serve`: the same cases and the API in `cli/test/serve-settings.test.ts`, including that the fixture lists every hideable page and that the file limits match core's.
- Core: `core/test/brain-settings.test.ts` (key and value shapes).
- Dashboard: tests cover local folder scope, settings read/write order and limits, and start-route options and fallbacks.
- Desktop self-test: one check in `ui/src/self-test.ts` toggles a page, reads the file back (an opaque `b.<16 hex>.hide` key, no path) and restores the defaults.

## Gaps

- The desktop self-test and the browser flow have not been run for this change. The Rust, TypeScript and unit tests have.
- `lares serve` shares the file but this change has no web-mode browser test of the new section.
- The folder identifier is local and can change when the folder moves. Agent settings remain in the brain and travel with it; theme and other non-brain preferences remain global.
- A downgrade to an earlier dashboard ignores the per-brain entries and drops them on its next write.
