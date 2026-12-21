# Sidebar

**Status:** v0.5.0, implemented and released. v0.5.1 adds [group pages](#group-pages-v051) (implemented for review, not yet released). Format schema: `dashboard.sidebar` in [`manifest.schema.json`](../template/.lares/schemas/framework/manifest.schema.json). Reading and warnings: `core/src/sidebar.ts`. The sidebar as data: `desktop/ui/src/lib/sidebar-model.ts`. Rendering follows [`ui.md`](ui.md) and the words follow [terminology](../docs/product/terminology.md): the owner's data is the **brain**.

The dashboard only reads this configuration. It never writes it: the owner asks their agent to change the manifest, which merges `sidebar` into the existing `dashboard` mapping and keeps every sibling key (`allow`, `preferences`, `area_order`, `navigation`, `app_name`, `home`).

## Layout

Top to bottom:

1. The brain's name.
2. **General:** Daily · Agenda · Views.
3. **Workspace:** **Areas** (expandable: it lists every area) · **Budget** (only when finance-ledger is installed).
4. **Brain**, pushed to the bottom: Knowledge · Raw data · Data issues (with its count badge) · Changes.
5. The footer, always present and not configurable: **Hide brain**, **Settings** and the collapse button.

A section with nothing to show (every page hidden) has no label either. Collapsed to icons, every label stays as a tooltip and an `aria-label`, and children are not shown. Under 768 px the sidebar is a sheet.

## `dashboard.sidebar`

Everything is optional. With no `sidebar` the layout above is exactly what is shown.

```yaml
dashboard:
  sidebar:
    hide: [knowledge, changes]          # pages left out of the sidebar
    general: [daily, agenda, views]     # order of the General section
    workspace:
      - { area: career, expand: true }  # a pinned area, with its tabs under it
      - group: Household                # a group, one level
        icon: house
        items:
          - { area: home }
          - { label: Costs, route: areas/car/costs }
      - { areas: remaining }            # the Areas list, with the areas not pinned
      - { route: budget }
```

### `hide`

A list of **page keys**: `daily`, `agenda`, `views`, `areas`, `budget`, `knowledge`, `data` (Raw data), `issues` (Data issues), `changes`. These nine are the only pages the sidebar can hide (core `SIDEBAR_PAGES`). Settings and the footer are never hidden.

- Hiding removes the page's own item. Hiding `areas` removes the **Areas list** (the automatic item with the remaining areas); a pinned area stays, because pinning is a deliberate choice. Hiding `budget` removes Budget wherever it is, automatic or pinned.
- A pinned **route** is hidden only when it is the page's root route (`budget`, `agenda`, `views`, `knowledge`, `data`, `issues`, `changes`, `daily`, `areas`). `agenda/calendar` or `views/spend-by-month` are not the Agenda or Views pages: hiding those keys does not remove them.
- Hiding is cosmetic. The page and its address still work; Doctor reports nothing for it.
- **Local choice.** The app can store a list of hidden pages on the owner's computer (Settings; `useSettings().hiddenPages`, outside the brain). When it is set, it **replaces** the manifest's `hide` completely: `[]` shows everything, `undefined` (no local choice) uses the manifest's list. Keys that are not page keys are ignored.

### `general`

An ordered list drawn from `daily`, `agenda`, `views`. The listed pages come first in that order; any General page not listed follows in the default order. Nothing is hidden by leaving it out: use `hide`.

### `workspace`

An ordered list of entries. Each entry is exactly one of:

| Entry | Meaning |
|---|---|
| `{ area: <folder>, expand?: bool, label?, icon? }` | Pins the area `areas/<folder>`. With `expand: true` its **tabs** are listed under it (the Overview tab is the area itself, so it is not repeated) and the item starts open; an area with a single tab stays a plain link. |
| `{ route: <route>, label?, icon? }` | Pins any route, with the same syntax as `navigation[].route` (below). |
| `{ areas: remaining }` | Places the **Areas list** here: an expandable item "Areas" linking to the Areas page, with every area that is not pinned. `{ route: areas }` at the top level means the same (inside a group it is a plain link to the Areas page). Only the first counts. |
| `{ group: <label>, icon?, expand?, items: [...] }` | A group: a header that only opens and closes, with 1 to 24 items. **One level:** items are `{ area, label?, icon? }` or `{ route, label?, icon? }`; a group inside a group, `expand` on an item or `{ areas: remaining }` inside a group is not valid. |

Limits: 48 entries, a label of 1 to 64 characters, an icon from the area icon set (the `icon` names of [`AREA_ICONS`](../template/.lares/app/core/src/area-identity.ts), the same closed set as an area's `status.md`).

**Automatic items.** What is not placed is added after the written entries, in this order, unless its page is hidden: the **Areas list** (every area not pinned), then **Budget** (when finance-ledger is installed). So a short `workspace` never loses an area or Budget. When every area is pinned the Areas list stays as a plain link to the Areas page.

**Area order.** The remaining areas follow `dashboard.area_order` ([views](views.md#area-order-v047)), then alphabetically by title, exactly as everywhere else. Pins are placed where they are written.

### Routes

`route` is a local route without `#/`: `daily`, `knowledge`, `agenda`, `agenda/list|board|calendar`, `budget`, `areas`, `areas/<area>`, `areas/<area>/<tab>`, `views`, `views/<view>`, `changes`, `data`, `issues`, `settings`. External addresses, notes, commits and `data/<kind>/<name>` are not routes. It must exist:

- `areas/<area>`: the area has `areas/<area>/status.md`;
- `areas/<area>/<tab>`: the area's page has that tab (its slug, as in its address; `overview` is the first tab when it is Overview);
- `views/<view>`: the view exists;
- `budget`: finance-ledger is installed.

`areas/<area>/overview` is the area's own address when Overview is its first tab: it is the same place as `{ area: <area> }`.

### Label, icon and colour

Both are optional on a pin and **inherited** from what the pin opens:

| Pin | Label | Icon | Colour |
|---|---|---|---|
| `{ area }` | the area's title | the area's `icon`; without one, the Areas icon (top level only) | the area's `color` |
| `{ route: areas/<a>[/<tab>] }` | the page's name as other pages show it: `Car`, or `Car · Costs` for a tab | the area's `icon` | the area's `color` |
| `{ route: budget }` | `Budget` | Budget's own icon | none |
| any other route | its page name (`Agenda · Calendar`, a view's title) | the page's own icon | none |
| a group | its `group` text | `folder` | none |

`label` replaces the label. `icon` replaces the icon with one from the closed set and keeps the colour the pin inherited. Labels are plain text.

### One current item

At most one item of the whole sidebar is current (`aria-current="page"` and the highlight), however many places link to the same page:

1. the first item, from the top, whose route is exactly the current one (a parent before its children);
2. otherwise the first item for the page that holds it: an area's own item for its tabs and for notes under `areas/<area>/`, then the Areas list; Agenda for `agenda/<mode>`; Views for `views/<name>`; Raw data for `data/...`; Changes for a commit; the Areas list for any other note.

The parent of the current item opens by itself. Settings is in the footer and is current on its own page.

### Fallback

The sidebar never breaks:

- a missing section, or a section the manifest schema rejects (the manifest is then unusable and Doctor reports an error, as for any other manifest key), gives the default sidebar;
- an entry that is not well formed, a pin whose area, tab, view or route does not exist, Budget without its module, a group left with no items, and an icon that is not in the set are **skipped**, and the rest is shown;
- the same area or route placed twice shows only its first place.

## Group pages (v0.5.1)

Every group of `workspace` that has at least one place that exists also has a page of its own, at `#/groups/<slug>`. Nothing is configured for it: no new field, no file and no Markdown page, only the group's `group`, `icon` and `items`.

- **Address.** The slug comes from the group's label alone (core `groupSlug`): accents are removed, case is folded, every run of characters other than ASCII letters and digits becomes one hyphen, leading and trailing hyphens are dropped and the result is cut to 64 characters (`Money & Home` is `money-home`). A label with no ASCII letter or digit, such as one written only in another script, becomes `group`. The address follows the label, so renaming a group changes it.
- **Title and icon.** The group's label and its icon (`folder` unless the group sets one), as in the sidebar.
- **Members.** Only the group's own places, in the order written, each with the label, icon and colour its pin inherits ([Label, icon and colour](#label-icon-and-colour)):
  - an area is the same card the Areas page uses, titled with the pin's `label` when it has one;
  - any other place (an area's tab, a view, Budget or another page) is a card of the same style with its icon, its label and a line saying where it comes from: `Tab of Car`, `View in Car` (`View` when it is not on an area), `Page`.
  A place that does not exist, Budget without finance-ledger and a place already placed above (a pin or an earlier group, [one place each](#fallback)) are not members. A group with no member has no page and no sidebar item. Hiding a page in `hide` only removes its sidebar row: the group's page still lists it.
- **Sidebar.** The group's name is a link to its page. A click on the name goes there and opens the group; the arrow only closes and opens it, as the Areas list's does. The group also opens by itself when its page or one of its places is current, and the page is the current item when open.
- **Same address.** When two groups give the same slug, the first (in the order written, among groups that have a page) keeps `groups/<slug>`. The second only opens and closes in the sidebar, as every group did before v0.5.1: it has no page and no search entry, and Doctor warns. A group with no member never takes an address.
- **Not found.** `#/groups/<unknown>`, including the address of the second group above, shows "No such group". `#/groups` alone is the Areas page.
- **Back.** Back from a place opened on a group's page returns to the group and is named "Back to <group>", as from any page that opened it ([`ui.md`](ui.md)).
- **Search.** Cmd/Ctrl+K lists each group that has a page by its name, marked "Group", ahead of pages.
- **Start page.** `groups/<slug>` is a valid start page: in Settings on this computer (the choice list has a Groups section) and as `dashboard.home` in the manifest. A start page or `dashboard.home` whose group has since been renamed, emptied or removed is ignored (Settings) or falls back to Daily (`home`), never to a missing page. `groups/<slug>` is accepted only for these two; a pin, a group item and `dashboard.navigation` can't use it, so a group can't hold a group or itself.
- **Areas page.** Unchanged: it lists every area, in a group or not, and a new area appears in the Areas list automatically.

Core: `sidebarGroupPages` (which groups have a page, who owns the address and the members) and `groupSlug` in `core/src/sidebar.ts`; UI: `groupPages` in `desktop/ui/src/lib/sidebar-model.ts` (shared with the sidebar, so both show the same places) and `views/Groups.tsx`.

## Doctor

Two warning codes, both in [`issues.ts`](../template/.lares/app/core/src/issues.ts), both on `.lares/manifest.yaml` with `field` set to the place (`dashboard.sidebar.workspace[2]`, `dashboard.sidebar.workspace[1].items[0]`, `dashboard.sidebar.hide[1]`). Neither is an error: the entry is skipped, the rest applies.

| Code | When |
|---|---|
| `framework.sidebar-unknown-route` | a pinned area, tab, view or route does not exist, or `budget` is pinned and finance-ledger is not installed |
| `framework.sidebar-duplicate` | a page listed twice in `hide` or `general`, an area or route placed twice (an area pin and its route are the same place), `{ areas: remaining }` more than once, or (v0.5.1) a group whose [page address](#group-pages-v051) an earlier group already has (`field` is the group's `dashboard.sidebar.workspace[n]`) |

Malformed values (an unknown page key, a field that does not belong, a group inside a group, an unknown icon, an entry with both `area` and `route`) break the manifest schema, which is an error (`framework.manifest-invalid`).

## Legacy `dashboard.navigation`

`navigation` (a list of `{ route, label }`, label required) keeps working. When the sidebar has neither `general` nor `workspace`, the navigation list **replaces the General and Workspace sections** by one section named General with its entries in order; Brain and the footer stay. Area routes now show the area's icon and colour, Budget its icon and every other page its own (a link no longer falls back to a book). `hide` still applies to a link that is a page's root route. When `general` or `workspace` is set, `navigation` is not used.

## Dashboard behavior

- The sidebar is read from the snapshot's manifest; Hide brain, the search and the page outline unmount with the whole interface. Hide brain (**Cmd/Ctrl+Shift+H**, or the footer button) replaces the rendered interface with a cover and **Show brain** until the owner chooses it.
- User-facing text says "brain", not "vault": "Hide brain", "Show brain", "Refresh". The `.lares/` identifiers keep their spelling.
- Cmd/Ctrl+K belongs to the search component, which is mounted only while the interface is shown.
- Each group's page is read from the same manifest and snapshot as the sidebar, and a group never writes anything: its page is a list of links.
