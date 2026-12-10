# ADR 0020: Personal, freelance and work vaults; a backup choice; links in notes

- **Status:** Accepted by the maintainer for LARES-065 (requested 2026-12-10)
- **Date:** 2026-12-10
- **Supersedes:** the scope line of [ADR 0003](0003-upstream-repository-and-demo-vault.md) ("Lares' scope is strictly personal data…"). The rest of ADR 0003 stands.
- **Superseded by:** None

## Context

ADR 0003 limited Lares to strictly personal data. The same mechanics (plain files, agents that write, a contract, a read-only dashboard, no remote) serve a freelancer's practice and a person's own work notes just as well, and people keep those next to, or instead of, a personal vault. Three gaps showed up when looking at those uses:

- `/setup` assumed a personal vault and asked about modules as a step.
- Backups were mandatory in spirit: doctor reported errors until a Restic target existed and verified, with no way to record a deliberate "no backup" choice, which some work machines need (company backup policies, managed devices).
- Notes in every use are full of links to tickets, repositories, documents and videos, and the dashboard showed external links as bare text, and links to other notes only in some places.

## Decision

1. **Scope.** Lares serves personal, freelance and work vaults, and a mix. A vault still has **one owner** and holds the owner's own notes and records: no shared multi-user vaults, no sync between people, no team features. Data from external systems (ticket trackers, for example) enters only through the owner's agent, on request, with the tool's own CLI and the owner's own sign-in; credentials never go into the vault. Whether a given employer allows work notes in such a tool, or sending them to an agent's model provider, is the owner's responsibility; `/setup` reminds them. The upstream repository stays impersonal (no real company names), and the demo vault stays personal: work-flavoured material is limited to fictional fixtures and examples.
2. **Setup adapts to the use.** The interview asks first what the vault is for (`personal`, `freelance`, `work`, `mix`), then only what agents need to work: names, language, timezone, agents and the backup choice. `lares setup` records `vault.use` and `vault.language` in `manifest.yaml` (optional fields; a vault without them is unchanged) and fills the router's opening line, an example fact and a list of suggested areas from the use (`core/src/vault-use.ts`). Suggested areas are created when their first fact arrives, not up front. **Modules are opt-in:** none is installed unless the owner asks; the guide mentions the ones that fit the use once.
3. **Backups become a choice,** recorded as `backup.mode`:
   - `offsite`: encrypted Restic backups with at least one copy off the machine (the recommendation, and today's behaviour);
   - `local`: encrypted Restic backups to a local or external disk only;
   - `none`: no backup. It needs an explicit typed confirmation in the owner's own terminal (`this machine is the only copy`, through `lares backup none` or `lares setup --backup none`), never from a pipe or an agent, and records the date in `backup.confirmed`. Doctor then reports a single **warning**, `backup.none`, that stays for as long as the choice stands, instead of the `backup.*` errors. `lares backup init` ends the choice (the mode becomes `local` or `offsite`), and `none` is refused while targets exist.

   "Real data only after a verified backup" applies to `offsite` and `local`. ADR 0004 is unchanged: when data leaves the machine, it leaves only as Restic ciphertext. The mode is the owner's stated intent: doctor does not try to guess whether a local path is in fact off the machine (a mounted network share or a synced folder of ciphertext). A vault from before this ADR has no mode and behaves exactly as before.
4. **Links in the dashboard's Markdown.**
   - A relative link to a vault page (a note, an area's status, a registry or dataset) navigates inside the app, through the existing allow-listed read API, with no path escapes (`..` beyond the root is plain text). The record sheet of an agenda item follows the same rule.
   - An `https://` link (a Markdown link, an `<https://…>` autolink or a bare URL) is a **chip**: a bundled icon for the service and a short label, the ticket key for Jira and Linear (`ABC-123`), `owner/repo#n` for GitHub, and the domain otherwise. YouTube, Notion and Figma have their own icons. The chip always shows the real destination; an author's link text stays in front of it. URL values in table, board and record views are chips too.
   - **Nothing is fetched:** no favicon, no preview, no third-party request. The icons are drawn in the bundle (or come from the bundled Lucide set). The CSP is unchanged.
   - The rule for what may open is narrow and identical in TS and Rust (shared cases in `fixtures/conformance/external-links.json`): `https://`, a public DNS host name (no IP address, no single-label host), no user name or password, no whitespace, control or quoting characters, valid percent-encoding, at most 2048 bytes. Anything else, including `http:`, `mailto:` and `file:`, is plain text.
   - **Desktop:** a click calls a new app command, `open_external_link`, granted by the capability file. It checks the URL again and starts the system browser with the URL as a single argument and no shell (`/usr/bin/open`, `xdg-open`, or `rundll32 url.dll,FileProtocolHandler`). It is std-only Rust in `vault-access`, **not** Tauri's opener plugin: one command with one rule is easier to review than a plugin with its own scopes, and it adds no dependency. The main window refuses every navigation outside the embedded app (`on_navigation`), so a link can never load a page inside the dashboard. **Web mode:** a plain link with `target="_blank"`, `rel="noopener noreferrer"` and no referrer.
5. **Trackers by hand.** Keeping tickets from an external tracker in the vault is a documented pattern (the `lares-trackers` skill), not a feature: on request, the agent checks each ticket with the tracker's own CLI and updates a vault-owned CSV dataset, which a table or board view shows. No sync service, schedule or stored credential.
6. **Sidebar.** "Views" is a single link to the views grid; views stay reachable from their area tabs. The expanded list grew with every view.

## Consequences

- Upgrading vaults need no change: every new manifest field is optional (`migrations/unreleased.md`).
- The dashboard gains one capability that leaves the app (starting the system browser on a checked https URL). The threat model and `architecture/dashboard.md` describe it; the self-tests prove the refusals, and that no request leaves for another host.
- A vault with `backup.mode: none` can lose everything with its disk. Lares states this once at setup and keeps one warning in doctor; it does not nag in every session.

## Alternatives considered

- **Tauri's opener plugin** with an `https://*` scope: more surface (paths, other schemes, its own permission set) and a new dependency for one call.
- **Favicons or link previews:** a request to a third party for every note opened, which would tell those services what the owner reads. Rejected by the no-network rule of the dashboard.
- **A tracker sync built into Lares:** stored credentials, network access from Lares itself and a moving target per tracker. The agent with the tracker's own CLI does the same job on request.
- **Treating `none` like an unconfigured vault** (the old warning): it hides the difference between "not yet" and "decided", and the errors once a target is gone. A recorded, dated choice is clearer.
