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

- Area order: to reorder areas, add `area_order: [car, work]` (area folder slugs) to the same `dashboard` mapping, merging and keeping every sibling setting. Listed areas come first in that order, the rest alphabetical by title; a slug with no area folder is skipped with a warning. It orders the sidebar's Areas list, the Areas page and the Views groups (standalone views first, then each area that has views, with a heading linking to it). Daily's recent list stays by date. Run `lares doctor` afterwards.
- In an area's `status.md`, use `tabs` to order tabs and `view_order` to order views within a tab. For example, `view_order: { Costs: [cost-by-year, cost-by-month] }` puts those two first without changing any file names or links. Keep other tab lists intact. See `lares-views` for details.
- The local name defaults to Lares. Use 1–48 letters, digits, spaces, underscores or hyphens, starting with a letter or digit, no trailing spaces. Treat the name as a label. Keep `lares`, `.lares/`, the vault identifier, skill names, executable and upstream repository in `.lares/upstream.lock` intact. Use that repository for releases and issue searches. Never send or publish anything without permission.
- Home defaults to `daily`. Explicit links take priority. Navigation replaces the top sidebar group in order, leaving data tools and settings available. Use real local routes without the leading hash and slash. Other examples include `agenda/list`, `agenda/board`, `areas`, `areas/projects/overview` (use a real tab slug), `views` and `budget` with finance-ledger. Validate with `lares doctor`, then open the links. Remove the options for stock defaults.
- Quit and reopen to try a new home. After a rename, refresh a managed macOS bundle with `lares dashboard --install-app`. Never replace an unrelated app. Only if the owner asks for an icon, put their trusted ICNS file at `custom/ui/App.icns` (8 MiB maximum), set `dashboard.custom_icon: true`, then reinstall. The web and sidebar graphics can be restyled with the UI below.

## Area icon and color

An area's `status.md` may set an optional `icon` and `color`; the dashboard shows them beside the area's name (sidebar, Areas page, area page).

- `icon` is one of these names: `briefcase`, `wallet`, `piggy-bank`, `house`, `car`, `gamepad-2`, `book-open`, `notebook-pen`, `folder-kanban`, `heart-pulse`, `dumbbell`, `graduation-cap`, `plane`, `users`, `baby`, `paw-print`, `utensils`, `music`, `camera`, `code`, `landmark`, `shopping-cart`, `sprout`, `palette`, `bike`, `laptop`, `monitor`, `globe`, `map-pin`, `calendar`, `clock`, `file-text`, `receipt`, `folder`, `star`, `target`, `trophy`, `mountain`, `coffee`, `gift`, `wrench`, `lightbulb`, `building-2`, `languages`, `trees`.
- `color` is one of `blue`, `amber`, `green`, `rose`, `violet`, `teal`.
- When you create a **new** area, choose the icon that best fits its meaning and, if it helps tell it apart, a `color`, without asking the owner. Never set or change them on an existing area unless the owner asks. An area with no `icon` stays valid and shows just its title. To clear an icon or color, remove the key instead of leaving an empty YAML value.
- Use only names from the list. Never put raw SVG, a URL, an emoji or a file path in these fields. An unknown value is a `lares doctor` warning (not an error) and the dashboard falls back to the default; correct it to a listed name. Merge the two keys into the existing frontmatter and keep every other key.

## Custom source

Interface source is trusted UI code, reviewed by the owner. It is not a general permission to edit the framework. Choose the smaller route that fits.

**Route A: a wrapper (`Surface`).**

1. Inspect the active `.lares/app/desktop/ui/src/personal/Surface.tsx` and `surface.css` and any drafts under `custom/ui/`. Reconcile older drafts first. Prepare the desired files as `custom/ui/Surface.tsx` and/or `custom/ui/surface.css`. Both files present are considered together. Never write directly to the framework.
2. A named React export `Surface` receives `{ children: ReactNode }`. Render children anywhere to keep the stock pages or replace them entirely. It runs inside the existing vault and settings providers. Use imports relative to the installed destination, for example `import { useVault } from "../vault.tsx"`. Handle loading, failed and ready states. Use the existing read-only snapshot and local components. Keep styling in the CSS file. No runtime plug-ins, dependencies, imports of arbitrary files, external requests or changes to permissions. Never run unreviewed examples or include private content.
3. Run `lares ui plan`. Review the actual source and diff against the destination with the owner, including imports and assets. After approval in chat use `lares ui apply --approve ordinary:<digest>` with the exact returned digest. A changed plan requires fresh review.

**Route B: change the stock presentation.** Use it when the owner wants an existing page, component or look changed and a wrapper can't do it.

1. Name the smallest set of files. Paths are relative to `.lares/app/desktop/ui/src/` and limited to: existing presentation `.tsx` in `views/`; `components/`, including `components/ui/`; the display models `lib/chart-theme.ts`, `lib/agenda-model.ts`, `lib/daily-model.ts`, `lib/table-query.ts`, `lib/status.ts` and `lib/utils.ts`; `styles.css`; `fonts.css`. Anything else (the vault reader and IPC layer, providers, settings, the hardening script, permissions, tests, configuration, new files) is protected core. If the need requires it, say so and stop.
2. Run `lares ui draft <relative-path>...`. It copies the active source into `custom/ui/edits/<base-content-hash>/<relative-path>`, never overwrites and prints the paths. Edit only those copies. If a later draft prints a different base hash, the active file changed: draft again and carry your edit across.
3. Run `lares ui plan <relative-path>...`. A stale base is refused. The plan already prints the git diff commands: run each from the vault root (exit 1 means differences). Review the diff with the owner, including imports, assets, storage and network use, and tell them in plain words what changes. The plan's import and boundary checks are heuristics that catch mistakes, not controls: they can miss obfuscated code, so your reading of the diff is what protects the owner. The real limits are the dashboard's CSP, frozen realm and read-only vault port. After approval in chat use `lares ui apply <relative-path>... --approve ordinary:<digest>` with the exact returned digest. A changed plan requires fresh review. The command copies only the reviewed files and registers each path in `.lares/app/CUSTOM.md`.
4. Do not add a write path to the vault, a network request, a dependency or a permission. Keep the code free of private content.

**After either route.**

- Typecheck and build the UI in `.lares/app/desktop/ui` with the installed Bun tools. Check the actual result, dates, links, focus, privacy and narrow layouts. Use `lares serve --build` for web or `lares dashboard --build` for desktop. Run `lares doctor`. Declared customizations may produce warnings. Commit only the reviewed drafts, changed destination files and declaration through normal Git hooks. Do not use `lares record` on framework code. `apply` never builds, launches or commits.
- On upgrade, read the plan's overlaps (app files only, and only when the installed Lares is v0.4.6 or newer; otherwise compare by hand), including a release that converges on the same fix. Compare the meaning of both versions with the owner and propose how to combine them. Never discard the owner's edit or accept the release's file automatically. Rebuild afterwards. A `conflict` stops the upgrade: follow "Conflicts in local app edits" in the upgrade skill (save a commit and ref and keep a draft copy, compare, let the owner choose, reset only the approved paths, upgrade, draft again on the new release and reapply what is still needed). A path outside the allowed presentation files stops there.
- To undo a single edit, revert its isolated commit, or reset that one file with `lares reset-app plan --path <path>` (it restores the whole file, losing every local edit in it). Never propose `--feature "Dashboard source edits"` for one edit: that feature lists all files edited through `lares ui` and resets all of them. Use it only when the owner wants all of them restored. Reset leaves the drafts, so reconcile before applying again. Stored records and agent workflows are independent of the dashboard.
- Telling Lares upstream is optional and comes after the local fix works (see the personalize skill).
