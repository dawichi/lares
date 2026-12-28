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
- The local name defaults to Lares. Use 1–48 letters, digits, spaces, underscores or hyphens, starting with a letter or digit, no trailing spaces. Treat the name as a label. Keep `lares`, `.lares/`, the brain identifier, skill names, executable and upstream repository in `.lares/upstream.lock` intact. Use that repository for releases and issue searches. Never send or publish anything without permission.
- Home defaults to `daily`. Explicit links take priority. Navigation replaces the top sidebar group in order, leaving data tools and settings available. Use real local routes without the leading hash and slash. Other examples include `agenda/list`, `agenda/board`, `areas`, `areas/projects/overview` (use a real tab slug), `views` and `budget` with finance-ledger. Validate with `lares doctor`, then open the links. Remove the options for stock defaults.
- Quit and reopen to try a new home. For multiple macOS brains, suggest a distinct `dashboard.app_name` such as `Lares Work` and offer a different Dock icon. Merge these choices into this brain’s `.lares/manifest.yaml`, keeping sibling settings. After a rename, refresh its managed macOS bundle with `lares dashboard --install-app` from this brain. Leave other brains and unrelated apps untouched. Only if the owner asks for an icon, put their trusted ICNS file at `custom/ui/App.icns` (8 MiB maximum), set `dashboard.custom_icon: true`, then reinstall. The web and sidebar graphics can be restyled with the UI below.

## Sidebar (v0.5.0)

The sidebar has three groups: **General** (Daily, Agenda, Views), **Workspace** (the areas, and any group or page the owner pins) and **Brain** (Knowledge, Raw data, Data issues, Changes). It has two layers, and only the first is yours to write:

- **The brain's layout** is `dashboard.sidebar` in `.lares/manifest.yaml`. It is committed and reviewable, so write it only when the owner asks. Merge into the existing `dashboard` mapping and keep every sibling key (`app_name`, `home`, `area_order`, `navigation`, preferences, the allow-list).
- **This computer's choices** (which built-in pages to hide, which page opens first) are set by the owner in the dashboard's Settings and stored outside the brain on that computer. Never write them or look for them. If the owner wants a page hidden on one machine only, point them to Settings. A choice made there applies on that computer over the brain's `hide` and `home`. Settings itself can't be hidden.

```yaml
dashboard:
  sidebar:
    hide: [knowledge]                    # built-in pages to hide: daily, agenda, views, areas, budget, knowledge, data, issues, changes
    general: [daily, agenda, views]      # which General pages, in this order
    workspace:
      - { area: career, expand: true }   # promoted: its tabs show under it
      - group: Household                 # a named group; icon is optional, from the area icon names below
        icon: house
        items:
          - { area: home }
          - { label: Costs, route: areas/car/costs }
      - { areas: remaining }             # every area not named above, in area_order
      - { route: budget }                # a pinned page (with finance-ledger)
```

- **Promote, group or pin.** Promote (`{ area, expand: true }`) the one to three areas the owner opens daily. Group (`{ group, icon?, items }`) areas and pages that belong together; don't make a group of one. Pin (`{ route }`, optional `label`) a single page: a tab (`areas/car/costs`), a standalone view (`views/<name>`) or `budget`. Don't promote everything: ask what the owner opens first.
- **Keep what exists.** Use `{ areas: remaining }` to position the list of other areas. If omitted, the list appears automatically, including new areas in `area_order`. To hide the list, add `areas` to `hide`. Preserve `area_order`, `app_name` and `home`. If an existing `navigation` defines a flat menu, adding `general` or `workspace` overrides it. Show the owner how their links will carry over and ask before switching layouts.
- **Group pages (v0.5.1).** Each group also has its own page, with no setting to add: `#/groups/<slug>`, where the slug is the group's name in lowercase ASCII with hyphens (`Money & Home` is `money-home`). The name in the sidebar opens it and its places. It lists only the group's own places, in the order written, as cards with the label, icon and colour they have in the sidebar; the Areas page still lists every area. Renaming a group changes its address, and two groups that give the same address keep only the first one's page (Doctor warns). A group page can be a start page: `home: groups/money` (a group that no longer exists falls back to Daily), or the owner can pick it in Settings on one computer. Don't use a group page as a pin, a group item or a `navigation` link.
- **Hiding is not removing.** `hide` only drops a sidebar entry. Files, routes and records stay, so it isn't a privacy control and nothing is lost. Routes and area slugs must exist; run `lares doctor` and open the result.
- **Finding things.** Every view stays on the Views page (standalone views first, then one group per area), whatever the sidebar shows. Use Cmd+K or Ctrl+K to search the brain and Cmd+F or Ctrl+F to find text on the current page.

## Area pages (v0.5.0)

An area tab can opt into a page: Markdown that adds a few words around the tab's views. It is optional and only on the owner's request; an area without `pages:` looks as before.

1. In the area's `status.md` frontmatter, map the tab label to a file name: `pages: { Budget: budget.md }`. Merge it, keeping `tabs`, `view_order`, `icon`, `color` and every other key. The file name is one segment ending in `.md`. The Data tab takes no page.
2. Write `areas/<area>/pages/<basename>` (here `areas/home/pages/budget.md`), plain Markdown with no frontmatter needed.
3. Place views with a `lares-view` fence: one or two view names, one per line (the file name without `.view.yaml`), and an optional `1` or `2` after `lares-view` for the columns. With no number the page keeps the area page's own layout: a normal chart shares a row with another, and a wide chart, table, stat or board takes the row. An explicit `2` puts the two views side by side whatever their kind (a stat beside a stat), and `1` gives each its own row. Write the number only when the owner wants that layout.

````markdown
# Monthly budget

How the month is split. Entries come from the ledger, one row per payment.

```lares-view 2
budget-by-kind
budget-by-month
```

## The log

```lares-view 1
budget-log
```
````

- A fence only places views that already sit on that tab of that area. A page never adds, moves or hides a view: create or place the view first (`lares-views`). A view shows once; views the page doesn't name follow after the text, so nothing disappears and you needn't edit or delete a view to tidy a page.
- **Layout blocks (v0.6.0, optional).** `lares-columns` (or `lares-columns 1:2` or `2:1`, `1:1` by default) holds two columns of Markdown split by a line that is only `:::`. A column may hold text, `lares-view` blocks and `lares-card` blocks, so the outer fence needs more backticks than the inner ones (four around three). `lares-card` names one stat view, then one table view, one per line: one card with the tiles first and the table under them. Columns sit side by side on a wide window, stack on a narrow one and don't nest. Same rules as `lares-view`: only views of that tab, each once, nothing lost; `lares doctor` warns (`framework.page-block-invalid`) about a block it can't use. A page that uses neither block reads as before.

`````markdown
````lares-columns 1:2
## Fuel

What the fuel stops cost.

:::

```lares-card
fleet-hatchback-costs
fleet-hatchback-log
```
````
`````

- **Comparing a few entities** (two vehicles, a few accounts): one stat view per entity built the same way (same tiles, labels, order and formats, a `filter` on the entity field, the entity as the view's `badge`), placed with `lares-view 2`, or one `lares-card` per entity in `lares-columns`. A page has two columns, so compare two at a time. The tile options (`per-month`, `headline`, `tone`, up to 8 tiles) and the guidance are in `lares-views`, "Stat tiles and comparisons". The page carries only the words around them.
- Write explanations and headings, not figures that change (totals, balances, counts, dates, "this month"). The views carry those, so the page doesn't go stale. When you can't avoid a fact, date it and say where it comes from.
- Run `lares doctor`: it warns about a name it can't place. The dashboard only reads pages; you write them.
- **Links and documents (v0.5.2).** A relative link in a page resolves from the page's own folder, `areas/<area>/pages/`: write `../status.md` for the area's note and `report.pdf` for a file beside the page. A page written before v0.5.2 whose links assumed the area folder needs them adjusted; a note or status page keeps its own base, so check each page you edit. On the desktop app only, a link to an existing PDF, PNG, JPEG or WebP file becomes a chip showing the file's real name, and the owner's click opens it in their default application; nothing is read or previewed before the click, and web mode, a missing file or any other type stays plain text. The chip never opens a file in a hidden, `private/`, `restricted/`, `local-only/` or `workspaces/` folder, in `sources/` unless the owner opted that folder in, a symbolic link (or a file behind one), a folder or a file whose first bytes don't match its extension. Link only files that exist, never write a `file:` URL, and don't say a file is safe because it has a chip: Lares checks the kind of file, not its content, and the viewer is the owner's own application. If the owner asks for a document to open, tell them the file must already be in an allowed place of the brain.
- **Reading width.** Prose stays about 72 characters wide, while tables and code use the width available and scroll inside their own box. Don't hard-wrap lines, split a wide table or shrink code to make it fit.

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
2. A named React export `Surface` receives `{ children: ReactNode }`. Render children anywhere to keep the stock pages or replace them entirely. It runs inside the existing brain and settings providers. Use imports relative to the installed destination, for example `import { useVault } from "../vault.tsx"`. Handle loading, failed and ready states. Use the existing read-only snapshot and local components. Keep styling in the CSS file. No runtime plug-ins, dependencies, imports of arbitrary files, external requests or changes to permissions. Never run unreviewed examples or include private content.
3. Run `lares ui plan`. Review the actual source and diff against the destination with the owner, including imports and assets. After approval in chat use `lares ui apply --approve ordinary:<digest>` with the exact returned digest. A changed plan requires fresh review.

**Route B: change the stock presentation.** Use it when the owner wants an existing page, component or look changed and a wrapper can't do it.

1. Name the smallest set of files. Paths are relative to `.lares/app/desktop/ui/src/` and limited to: existing presentation `.tsx` in `views/`; `components/`, including `components/ui/`; the display models `lib/chart-theme.ts`, `lib/agenda-model.ts`, `lib/daily-model.ts`, `lib/table-query.ts`, `lib/status.ts` and `lib/utils.ts`; `styles.css`; `fonts.css`. Anything else (the brain reader and IPC layer, providers, settings, the hardening script, permissions, tests, configuration, new files) is protected core. If the need requires it, say so and stop.
2. Run `lares ui draft <relative-path>...`. It copies the active source into `custom/ui/edits/<base-content-hash>/<relative-path>`, never overwrites and prints the paths. Edit only those copies. If a later draft prints a different base hash, the active file changed: draft again and carry your edit across.
3. Run `lares ui plan <relative-path>...`. A stale base is refused. The plan already prints the git diff commands: run each from the brain root (exit 1 means differences). Review the diff with the owner, including imports, assets, storage and network use, and tell them in plain words what changes. The plan's import and boundary checks are heuristics that catch mistakes, not controls: they can miss obfuscated code, so your reading of the diff is what protects the owner. The real limits are the dashboard's CSP, frozen realm and read-only brain port. After approval in chat use `lares ui apply <relative-path>... --approve ordinary:<digest>` with the exact returned digest. A changed plan requires fresh review. The command copies only the reviewed files and registers each path in `.lares/app/CUSTOM.md`.
4. Do not add a write path to the brain, a network request, a dependency or a permission. Keep the code free of private content.

**After either route.**

- Typecheck and build the UI in `.lares/app/desktop/ui` with the installed Bun tools. Check the actual result, dates, links, focus, privacy and narrow layouts. Use `lares serve --build` for web or `lares dashboard --build` for desktop. Run `lares doctor`. Declared customizations may produce warnings. Commit only the reviewed drafts, changed destination files and declaration through normal Git hooks. Do not use `lares record` on framework code. `apply` never builds, launches or commits.
- On upgrade, read the plan's overlaps (app files only, and only when the installed Lares is v0.4.6 or newer; otherwise compare by hand), including a release that converges on the same fix. Compare the meaning of both versions with the owner and propose how to combine them. Never discard the owner's edit or accept the release's file automatically. Rebuild afterwards. A `conflict` stops the upgrade: follow "Conflicts in local app edits" in the upgrade skill (save a commit and ref and keep a draft copy, compare, let the owner choose, reset only the approved paths, upgrade, draft again on the new release and reapply what is still needed). A path outside the allowed presentation files stops there.
- To undo a single edit, revert its isolated commit, or reset that one file with `lares reset-app plan --path <path>` (it restores the whole file, losing every local edit in it). Never propose `--feature "Dashboard source edits"` for one edit: that feature lists all files edited through `lares ui` and resets all of them. Use it only when the owner wants all of them restored. Reset leaves the drafts, so reconcile before applying again. Stored records and agent workflows are independent of the dashboard.
- Telling Lares upstream is optional and comes after the local fix works (see the personalize skill).
