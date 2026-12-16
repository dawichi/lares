# The owner's dashboard

Start with the outcome the owner wants. A quick change can be direct. For a redesign, agree on the experience and scope together. The examples below are starting points. The owner can replace the whole layout.

## Identity and navigation

Merge individual properties into the existing `dashboard` mapping in `.lares/manifest.yaml`. Preserve the allow-list, preferences, backup record and other keys. Example for an existing area and view:

```yaml
dashboard:
  app_name: Studio
  home: views/waiting-on-others
  navigation:
    - { label: Waiting, route: views/waiting-on-others }
    - { label: Projects, route: areas/projects }
    - { label: Calendar, route: agenda/calendar }
    - { label: Search, route: knowledge }
```

- The local name defaults to Lares. Use 1–48 letters, digits, spaces, underscores or hyphens, starting with a letter or digit, no trailing spaces. Treat the name as a label. Keep `lares`, `.lares/`, the vault identifier, skill names, executable and upstream repository in `.lares/upstream.lock` intact. Use that repository for releases and issue searches. Never send or publish anything without permission.
- Home defaults to `daily`. Explicit links take priority. Navigation replaces the top sidebar group in order, leaving data tools and settings available. Use real local routes without the leading hash and slash. Other examples include `agenda/list`, `agenda/board`, `areas`, `areas/projects/overview` (use a real tab slug), `views` and `budget` with finance-ledger. Validate with `lares doctor`, then open the links. Remove the options for stock defaults.
- Quit and reopen to try a new home. After a rename, refresh a managed macOS bundle with `lares dashboard --install-app`. Never replace an unrelated app. Only if the owner asks for an icon, put their trusted ICNS file at `custom/ui/App.icns` (8 MiB maximum), set `dashboard.custom_icon: true`, then reinstall. The web and sidebar graphics can be restyled with the UI below.

## Custom source

1. Inspect the active `.lares/app/desktop/ui/src/personal/Surface.tsx` and `surface.css` and any drafts under `custom/ui/`. Reconcile older drafts first. Prepare the desired files as `custom/ui/Surface.tsx` and/or `custom/ui/surface.css`. Both files present are considered together. Never write directly to the framework.
2. A named React export `Surface` receives `{ children: ReactNode }`. Render children anywhere to keep the stock pages or replace them entirely. It runs inside the existing vault and settings providers. Use imports relative to the installed destination, for example `import { useVault } from "../vault.tsx"`. Handle loading, failed and ready states. Use the existing read-only snapshot and local components. Keep styling in the CSS file. No runtime plug-ins, dependencies, imports of arbitrary files, external requests or changes to permissions. Treat these files as trusted code with dashboard access. Never run unreviewed examples or include private content.
3. Run `lares ui plan`. Review the actual source and diff against the destination with the owner, including imports and assets. After approval in chat use `lares ui apply --approve ordinary:<digest>` with the exact returned digest. A changed plan requires fresh review. This copies only the reviewed presentation files and records them in `.lares/app/CUSTOM.md`. It never builds, launches or commits.
4. Typecheck and build the UI in `.lares/app/desktop/ui` with the installed Bun tools. Check the actual result, dates, links, focus, privacy and narrow layouts. Use `lares serve --build` for web or `lares dashboard --build` for desktop. Run `lares doctor`. Declared customizations may produce warnings. Commit only the reviewed drafts, changed destination files and declaration through normal Git hooks. Do not use `lares record` on framework code.
5. On upgrade, inspect the merge and rebuild. Resolve overlaps with the owner. To undo, revert the isolated commit or use the reset-app skill for the relevant feature. Reset leaves owner drafts available, so reconcile before applying again. Stored records and agent workflows remain independent of the dashboard.
