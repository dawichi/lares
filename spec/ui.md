# UI Design Reference

**Status:** Decided for LARES-041 (STYLE-007); revised for the dashboard UX overhaul (LARES-062, 2026-12-08) the visual identity, chart theme and agenda item sheet (LARES-063, 2026-12-08), and area tabs, table/stat/board views, chart defaults and status colours (LARES-064, 2026-12-08). Every dashboard view follows this file. A change to it is reviewed like a contract change.

The dashboard is a **read-only window onto the vault**. It never writes to the vault, never reaches the network, and never shows data that the Rust allow-list didn't serve ([ADR 0005](../docs/decisions/0005-tauri-desktop-with-hardened-web-fallback.md), [`dashboard.md`](../docs/architecture/dashboard.md)). Its job is to answer "what needs me, and is my data healthy?" quickly, then get out of the way. The default experience is calm: little visual noise, technical details one click away.

## Principles

1. **Calm and dense.** Personal data, read often. Show many rows at a comfortable reading size; no cards inside cards; no decoration that carries no information. Charts before walls of numbers.
2. **The vault is the truth, one click away.** Every item can be traced back to its file and line (`loops.md:10`), so the user or their agent can fix it at the source. References live in each row's menu ("Copy reference") and in page menus, and show inline only with the **Source references** setting. The dashboard has no edit buttons; a change is a prompt for the agent (LARES-044).
3. **Problems are visible, never hidden.** Data issues have their own page and a count in the sidebar. A view that skips invalid records says how many it skipped.
4. **Same answers as the CLI.** The agenda comes from the same core query as `lares today` ([contract](contract.md), Q-018).
5. **Every state is designed.** Each view handles loading, empty, ready and failed states (below).

## Component base

The components follow [shadcn/ui](https://ui.shadcn.com) (MIT): its source is copied into `desktop/ui/src/components/ui/` and owned by Lares, on Radix primitives (Dialog, DropdownMenu, Tooltip, Collapsible, Toast, Slot). Everything works under the unchanged strict CSP (no `unsafe-inline`, no `unsafe-eval`) and the frozen intrinsics ([`dashboard.md`](../docs/architecture/dashboard.md), "UI components and the CSP"):

- styles come only from the built stylesheet; dynamic values (widths of bars, the sidebar width) are set through the CSSOM (React's `style` prop), which the CSP allows;
- no component may add a `<style>` element. Radix's scroll lock (`react-remove-scroll`) is replaced by a CSSOM version; shadcn's Sonner toast and Radix Select are not used (both inject styles): toasts use Radix Toast, and selects are native `<select>` elements styled like shadcn's;
- the self-tests fail on any CSP violation and on any `<style>` element added to the page.

## Layout

- **Shell:** a sidebar (240 px) and the page beside it, max 1120 px of content. The sidebar is **fixed, with its own scroll**: it never scrolls away with the page. It collapses to icons (52 px) with the button at its foot or Cmd/Ctrl+B; collapsed, every label stays as a tooltip and an `aria-label`. The state is a local setting. Under 768 px the sidebar becomes a sheet opened from a top bar.
- **Sidebar, top to bottom:**
  - the vault name;
  - **Vault:** Daily (home) · Knowledge · Agenda · Areas (expands to list every area) · Views (one link to the grid of every view; a view is also on its area's tab, LARES-065) · Budget (only when finance-ledger is installed);
  - **Data**, at the bottom: Raw data · Data issues (with a count badge: errors in `danger`, or warnings) · Changes;
  - the footer: Settings, and the collapse button.
  Areas' label opens its page; its chevron shows or hides its pages, and the section opens by itself when one of its pages is shown.
- **Page header:** the title (h1) and one line of context on the left; **the page's actions on the right, always in the same place** ("New view", "Add a view to this area", "Add a date source", "Customize this view", "Save all to the vault", and a "⋯" page menu where there is one). Detail pages have a back arrow at the top left (in the gutter on wide windows, so the title lines up with the content). **On app routes the back arrow is contextual (v0.4.7):** it returns to the page the visitor came from inside the app (a view opened with its expand link goes back to the exact area tab it was opened from); opened by a direct link or after a reload, it falls back to the page's parent, as before. A breadcrumb appears only where it helps: on notes opened from an area (Areas › Career › Rookglass Editions).
- **Toolbar:** view switches and filters sit in one row under the header (tabs on the left, ranges and filters on the right).
- **Area tabs:** an area page with more than one tab shows them as in-page tabs under the header (links with `aria-current`, an underline on the current one, a count of views on view tabs), never as sidebar entries. The tab is part of the route; Overview is the area's own address.
- **Area order (v0.4.7):** the Areas list in the sidebar, the Areas page and the Views groups follow the optional `dashboard.area_order` (folder slugs; [views](views.md#area-order-v047)): listed areas first in that order, the rest alphabetical by title, a slug without a folder skipped with a warning. Daily's recent list stays by date. **Views** shows the standalone views first, then one group per area with views (never an empty one), in the same order, each under a heading that links to the area and respecting that area's tabs, so every view stays reachable.
- **Routing:** hash routes: `#/daily`, `#/knowledge`, `#/agenda` (the default view from Settings), `#/agenda/list`, `#/agenda/board`, `#/agenda/calendar`, `#/areas`, `#/areas/<name>`, `#/areas/<name>/<tab>`, `#/notes/<vault path>`, `#/views`, `#/views/<name>`, `#/data`, `#/data/<kind>/<name>`, `#/budget` (finance-ledger only), `#/issues`, `#/changes`, `#/changes/<commit>`, `#/settings`. Back and forward work; a reload keeps the page; a new page starts at the top.

## Typography

- **IBM Plex Sans** (300, 400, 500, 600) for text and **IBM Plex Mono** (400, 500) for chips, subtitles, references, ids, code and prompts. Both are **bundled with the app** (`desktop/ui/src/fonts.css`, latin and latin-ext `woff2` files from Fontsource, SIL OFL 1.1, listed in `THIRD-PARTY-NOTICES.md`): no web font service, `font-src 'self'`, nothing downloaded. System fonts are the fallback.
- **Scale (rem, root 16 px):** 0.6875 (chips, table headers, section labels) · 0.75 (secondary labels) · 0.8125 (subtitles, secondary text) · 0.875 (body, rows) · 0.9375 (leads) · 1.625 (page titles). Line height 1.5 for text, 1.25 for headings; headings at −0.01 em.
- **Mono for small things:** badges and chips, page subtitles (the date, "Updated …", counts), sidebar group labels and sheet section labels are in Plex Mono; table headers and section labels are uppercase with 0.07–0.08 em letter spacing.
- **Numbers and dates** use tabular figures (`font-variant-numeric: tabular-nums`). **Dates follow the Date format setting:** ISO (`Tue 2026-12-08`, the default), day first (`Tue 8 Dec 2026`) or month first (`Tue, Dec 8, 2026`); the year is left out where it is the current one and space is short. Relative time is secondary text ("in 8 days", "7 days ago"). Times are `HH:MM`, 24-hour, as stored. Money uses the category's currency (`€1,234.50`).

## Colour

A warm "paper" palette, defined as CSS variables in `desktop/ui/src/styles.css` under shadcn/ui's names; components use the semantic names only, never raw colours.

| Token (design name) | Light | Dark | Use |
|---|---|---|---|
| `background` (bg) | `#f7f5f1` | `#1b1815` | Page and sidebar |
| `card` / `popover` (surface) | `#ffffff` / `#ffffff` | `#232019` / `#2b2820` | Cards, tables, menus, dialogs, the item sheet, the active segment and sidebar item |
| `muted` (surface-sunken) | `#f7f5f1` | `#1f1c16` | Segmented-control tracks, quiet panels |
| `accent` (surface-active) | `#f1eee7` | `#2b2820` | Hover surfaces |
| `border` / `input` (border, border-strong) | `#e4dfd7` / `#d6d0c6` | `#38332b` / `#463f35` | Card and field borders |
| `border-faint` | `#eae5dd` | `#2e2a23` | Row dividers, gridlines, sunken-track borders |
| `foreground` (text) | `#29251f` | `#ece7dd` | Body text |
| `muted-foreground` (text-muted) | `#6e675e` | `#a79f92` | Secondary text |
| `subtle` (text-subtle) | `#a39b90` | `#6f685c` | **Decorative only** (fails AA for text): marks on `aria-hidden` elements, never text a task needs |
| `dot` (dot-inactive) | `#cfc8bc` | `#4a443a` | Decorative inactive dots |
| `primary` / `ring` (accent) | `#3f6c9e` | `#7aa6d6` | Links, the primary button, focus ring, the first chart colour |
| `destructive` | `#b42318` | `#f97066` | Errors, overdue, over the limit |
| `warning` | `#855600` | `#e3b341` | Warnings, due today, exceptional spending (light value darkened from `#8a5a00` to keep AA on the paper background) |
| `success` | `#2a6a49` | `#6cc797` | Done, healthy |
| `violet` | `#6a4f9e` | `#b9a3e3` | The "waiting" status |
| `track` | `#ebe6dd` | `#2e2a23` | Empty part of a bar |

- **Charts:** a categorical palette derived from the accent, warm companions at similar lightness: light `#3f6c9e` `#b8742a` `#5a8757` `#a5525e` `#7a68a6` `#3e878c`, dark `#7aa6d6` `#e0a35e` `#8fbf88` `#de8f99` `#ad9bdb` `#6fc0c4` (`--chart-1` to `--chart-6`); a sequential ramp on the accent, light `#d5e1ee` → `#284a72`, dark `#2c3a4b` → `#c4d8ee` (`--seq-1` to `--seq-5`).
- **Status colours (LARES-064):** every status value has one tone, the same in the agenda list, board, calendar, item sheet, table views and board views (`desktop/ui/src/lib/status.ts`): **open** (open, active, playing…) `primary`; **waiting** (waiting, blocked, on hold…) `violet`; **pending** (pending, scheduled, backlog…) `warning`; **done** (done, finished, closed…) `success`; **dropped** (dropped, dismissed, cancelled…) `muted-foreground`; **late** `destructive`. A value not in those groups is open or done by the schema's own `open` list. Chips carry the word, so colour is never the only signal; the calendar shows the tone as a pill's left bar and board views as a dot before the column name.
- **Theme** follows the Theme setting: System (default, `prefers-color-scheme`), Light or Dark (`data-theme` on `<html>`).
- **Contrast:** every text token (`foreground`, `muted-foreground`, `primary`, `destructive`, `warning`, `success`, `violet`, and `sidebar-foreground`) meets WCAG AA (4.5:1) on every surface (`background`, `card`, `popover`, `muted`, `accent`, `sidebar`, `sidebar-accent`) in both themes, and each tone on its badge tint (10%, 8% for the accent). Every chart colour and the darker sequential steps meet 3:1 against the card and the page (WCAG 1.4.11). `desktop/ui/test/contrast.test.ts` reads the tokens from `styles.css`, checks every pair, checks the palette's values are applied as given, and fails if `subtle` or `dot` colour an element that isn't `aria-hidden`.
- **Never colour alone:** overdue and due-today items carry a text label ("8 days late", "due today"); error and warning badges carry the word; the source type of an agenda item is an icon and a word; chart categories are named on their axis.

## Spacing, shape, density and motion

- 4 px grid: 4, 8, 12, 16, 20, 24, 32, 48.
- Radius 6 px for controls and badges, 8 px for menus, **12 px for cards**, dialogs and the sheet. 1 px borders.
- **Elevation, warm:** cards `0 1px 2px rgba(60,50,30,.05)`; raised panels (menus, dialogs, toasts, the sheet, a hovered board card) `0 1px 2px rgba(60,50,30,.05), 0 14px 34px rgba(60,50,30,.09)`; dark mode uses black at higher opacity.
- **Segmented controls** sit on a sunken track (`muted`, `border-faint` border); the active item is a raised surface (`card`, a hairline ring and the card shadow). The sidebar's active item is raised the same way.
- **Focus:** a 3 px accent ring at 16% opacity plus a 1 px accent outline, so focus stays clearly visible on every surface.
- **Density** (Settings): rows are 40 px (Comfortable, default) or 32 px (Compact) high, through one variable (`--row`).
- **Motion:** at most 150 ms (fades and scale-ins for menus, dialogs and tooltips, the sheet's slide, the sidebar width), and none under `prefers-reduced-motion`.

## Icons

Lucide, **each icon imported on its own** (`import CalendarDays from "lucide-react/icons/calendar-days"`). The package's barrel export, dynamic imports and external sprites are not allowed; a lint rule enforces it. Icons are 15–16 px in rows and 18 px in the sidebar, `stroke-width` 1.75, `aria-hidden` when next to a text label. An icon alone (a collapsed sidebar, a "⋯" button) has an `aria-label`.

## Components

- **Card:** the surface for lists, tables, charts and tiles (`card`, 12 px radius). Lists inside a card use row dividers, not nested cards.
- **Row:** a fixed column grid, so chips line up across rows: an optional lead column (a time, "all day", or an overdue item's date), the source icon, the title with its secondary text, a time chip column (late, due today), a status chip column, and a "⋯" row menu. A day with no timed item has no lead column, so there's no empty gutter.
- **Day group:** a sticky date heading (`Tue 2026-12-15  in 7 days`) above its card of rows.
- **Badge:** 0.75 rem text on a 12% tint of its tone. Status badges use `success` for done values and `muted` for others; `destructive` and `warning` only for overdue/over-limit and due-today/exceptional.
- **Segmented control:** for view switches (List | Board | Calendar), ranges and settings. Arrow keys move within it.
- **Menu (DropdownMenu):** "⋯" buttons for row and page actions: Copy reference, Open in Raw data, Copy file path, Customize this view, Save to the vault. Opened with a click, Enter, Space or Arrow Down.
- **Dialog:** customization prompts and settings prompts open in a modal dialog with a title, a description, the form and a footer action. Escape and the close button dismiss it; focus is trapped while it is open and returns to its button.
- **Tooltip:** short extra detail on hover and on keyboard focus (budget averages, collapsed sidebar labels). Never the only place for information a task needs.
- **Toast:** confirms a small action ("Reference copied") at the bottom right, for 3.5 s; a refused clipboard says so.
- **Table:** a header row on a muted band with uppercase, letter-spaced labels, faint row dividers, numbers right-aligned, dates and numbers tabular. Every column sorts (`aria-sort`); long tables page (25, 50 or 100 rows) and say "1–50 of 976".
- **Sheet:** a panel sliding in from the right (Radix Dialog) for one item's details; Escape, the close button or a click outside closes it, and focus returns to the row.
- **Charts:** every view and thumbnail goes through one Vega-Lite theme (`desktop/ui/src/lib/chart-theme.ts`): the app's fonts and palette in both themes; gridlines only on the value axis, faint, with no axis line or ticks, and fewer ticks on narrow charts so labels never collide; **whole-number ticks** when an axis counts (or its values are all whole numbers); **number formats** with thousands separators, and the currency symbol on money axes (a `_eur`, `_usd` or `_gbp` field, or a unit such as "(EUR)" in the title); **horizontal category labels** when they fit (time units are measured by their groups, so months read `Jan`, `Feb`), angled and shortened when they don't; **no category-axis title** that only repeats the field's name; **bars sorted by value** on a nominal axis without an order of its own; **bars at most 48 px wide** (a vertical bar chart keeps the card's width, 240 px high unless the view says otherwise; horizontal bars are 28 px apart); and **one palette colour per category** of a single-series bar chart unless the view sets a colour itself, as a palette token (`foreground`, `muted`, `primary`, `chart-1` to `chart-6`) that resolves in both themes. Text marks default to the foreground colour. A view's own settings (an axis, a colour, a size, a sort) win. **Chart tooltips (v0.4.7):** a chart shows a tooltip only where its spec asks for one (`encoding.tooltip`, or `mark.tooltip: true`); the stock charts of the dashboard add none. It is one small element (`role="tooltip"`, `pointer-events: none`) in the Tooltip's colours, so it reads in both themes, placed beside the pointer, flipped and clamped to stay inside the window. A single value is one line; several are a title and value list. It is built from text nodes only, so a vault value can never inject markup or a link; titles are cut after 40 characters, values after 120, and at most 12 rows are listed (the rest as "… N more"). **Thumbnails show none**, and no native `title` tooltip is ever written. Escape hides it until the pointer leaves the mark, scrolling or a window blur hides it, and leaving the mark removes it. It is a convenience, never the only place for information a task needs (see Accessibility).
- **Table views:** a card with uppercase column labels, formatted values (money, dates per the Date format setting, numbers right-aligned), status columns as status chips, optional group headings with counts, and a row count; a row opens a **record sheet** (every field, the reference, the file's recent commits, "Tell me more" and "Copy reference").
- **Stat views:** a row of up to four tiles per line (label, the value in large tabular figures, and the change against the previous period or the period's name in mono).
- **Board views:** columns on a sunken track, a status dot before the column name when grouping by status, cards with a title, a subtitle and mono fields; a card opens the record sheet. **Thumbnails** are the same chart, small, without axes, legend or title, with bars capped at 22 px.
- **Markdown text:** a safe subset (headings, paragraphs, lists with task boxes, tables, code, emphasis, links) rendered by Lares' own renderer into React elements; raw HTML is never rendered. **A link to another vault page opens inside the dashboard:** an area's `status.md` opens the area, another Markdown note opens as a note page, a registry or dataset file opens in Raw data.
- **Links (LARES-065):** an `https://` link, whether a Markdown link, an `<https://…>` autolink or a bare URL, is a **chip**: a compact rounded mono label with a service icon. The label is the ticket key for Jira and Linear (`ABC-123`), `owner/repo#n` (or `owner/repo`) for GitHub, and the domain otherwise; YouTube, Notion and Figma have their own icons, any other site a globe. The author's link text, when it says more than the address, stays in front of the chip as text. The chip's tooltip is the full URL and its accessible name says it opens in the browser. A click opens the system browser (desktop) or a new tab (web mode); the dashboard itself never leaves its page. An https value in a table, board or record view is a chip too. Any other link (`http:`, `mailto:`, a PDF, a folder, a path outside the vault) is shown as its text only, never with its raw target. Nothing is ever fetched for a link: no favicon, no preview.

## States

| State | Shows |
|---|---|
| Loading | The page header and "Reading the vault…" with `aria-busy`. No spinners longer than needed; no layout jump when data arrives |
| Empty | An icon, what would appear here, and how to add it (for example "No views yet: …"). Never a blank page |
| Ready | The content. Skipped records, if any, are counted with a link to Data issues |
| Failed | What failed in plain words, the error text, and that nothing was changed. The rest of the app keeps working |

## Accessibility (A11Y-001 to 006)

- Landmarks: `nav` for the sidebar, `main` for the page; one `h1` per page; headings in order; the breadcrumb is a `nav` with `aria-current` on the page.
- Everything works with the keyboard: a visible 2 px `ring` focus outline, a logical tab order, Enter/Space on controls, arrow keys in segmented controls and menus, Escape to close menus and dialogs, Cmd/Ctrl+B for the sidebar.
- Lists use list markup; tables use `th` with `scope` and `aria-sort`; the board is a list of columns with their names as headings; the calendar is a table with full weekday names for screen readers, and each day is a button that says how many items it has.
- Status, overdue and errors are conveyed in text, not only colour or icons. Charts have a text label (`role="img"` with `aria-label`) and their numbers are available in text (tooltips, the details panel).
- Text resizes to 200% without loss; the layout reflows to one column under 720 px.
- Respects `prefers-reduced-motion` and, with the System theme, `prefers-color-scheme`.

## Views (LARES-041, revised in LARES-062)

**Daily (home).** Today and the next seven days show open items and appointments. Past obligations and soft reviews occupy separate sections. A review date never dismisses a follow-up. Review, capture and outcome actions prepare prompts for the agent.

**Knowledge.** Command/Ctrl K focuses local search. An empty query browses notes. Search includes structured records and links to source lines. Filter by notes, records or folder. Arrow keys move between results. Daily includes ticket status lookup and unfiled notes in `knowledge/inbox/`. Raw material under `sources/` and the root private folder stay out of both lookups. Hide vault replaces the rendered interface until the user chooses Show vault.

1. **Agenda.** The header shows today's date; "Add a date source" is the page action. The default view and range are settings.
   - **Show closed** starts off and applies to List, Board and Calendar within their current dates.
   - **List:** a Needs attention section, then today and the coming days grouped by day, over 7, 30 or 90 days. It shows every annotated source; done items are dimmed and struck through. Source references are in the row menu ("Copy reference"), inline only with the Source references setting.
   - **Board:** open items in four time columns: **Needs attention**, **Today**, **This week** (the next six days) and **Later** (the rest of the range). Each card shows the title, the date, the area, and the source type as a tag (Loop, Reminder, Event, or the source's name) with its status. A recurring item shows only its next date; hidden closed items are counted under the board.
   - **Calendar:** a month grid starting on the Week start setting, with up to three item pills per day (time, icon, title, a left bar in the status colour) and "+N more"; Today and the previous and next months are buttons. **Clicking a pill opens that item's sheet; clicking the rest of the day selects the day**, which lists its items below the grid as rows.
   - **Item sheet (LARES-063):** clicking an item (a list row, a board card, or a row under a calendar day) opens a sheet with everything the vault holds about it: the title, source and status; its date (with the field's name), time, recurrence, the status and its allowed values, the area (a link) and the reference; **"In the vault"**, every other field of its record (a registry or dataset row, or a note's frontmatter), and a note's text; and **recent changes** to its file, the latest commits of `HEAD` that changed it, read through the Changes view's allow-listed Git reads, each a link to the commit. **Ask your agent:** "Mark as done" (open status-bearing items), "Postpone" and "Tell me more" open a prompt dialog that cites the item's reference (`loops.md:10`) and asks for that one change (or, for "Tell me more", only reading); "Copy reference" copies the reference. The dashboard changes nothing.
2. **Areas.** Area pages have **tabs** (LARES-064, [views](views.md)): Overview (the status note, its stat tiles above the text, and its untabbed views), one tab per tab its views name (charts two by two unless `size: wide` spans the row; tables, numbers and boards full width; "Add a view to <tab>" as the page action), and Data (the area's registries and datasets as Raw data tables, one at a time). The order and labels can be declared in `status.md` (`tabs:`). A responsive grid of cards: each area's title (the first heading of its `status.md`, else its folder name), its `summary`, its number of views and when it was updated. An **area page** shows the title, the summary as the description, "Updated …" as context, the Markdown body (links between vault pages open inside the app), any other frontmatter fields as a short property list, and the views placed on it as chart cards, each with "Customize this view" in its menu. **From v0.4.7 every view's header on an area tab also has a direct expand link beside the "⋯" menu** (an icon link named "Open <title> on its own", with a tooltip) to the view's own page; the menu keeps "Open on its own". A view's own page and the thumbnails on Views have no expand link. The file path is in the page menu ("Copy file path"), or under the title with the Source references setting. An area's `status.md` may set an optional **`icon`** (a Lucide name from a fixed list of 45) and **`color`** (`blue`, `amber`, `green`, `rose`, `violet` or `teal`), the area's identity beside its name in the sidebar, the Areas page and the area page (v0.4.7); an unset or unknown value falls back to the default icon and accent, and `lares doctor` warns on an unknown one. The list is in the status schema and in the `personalize` skill (`dashboard.md`); there is never a raw SVG, URL or custom image. The raw `type`, `area`, `updated`, `summary`, `icon` and `color` block is not shown.
3. **Notes.** A Markdown page linked from an area (an interview, a review, a knowledge note) opens with a breadcrumb, its first heading as the title and its frontmatter `summary`, if any, as the description.
4. **Views.** A responsive grid of cards for **every** view in `.lares/views/`, wherever it is placed: a small live preview (a chart's marks, a table's first rows and columns, the first two stat tiles, or a board's columns with their counts), the title, the kind, the source and row count, and where it appears ("Own page", or "On <area> · <tab>"). A card opens the view's page: the chart, its description, where else it is shown, and "Customize this view".
5. **Raw data** (formerly Data). Registries and datasets with their kind and row count. A table per registry or dataset with a search over all cells, a value filter for each column with a few repeated values (status, kind, account), sorting by any column (**newest first** by default where there is a date column), and paging. Every row is reachable; nothing is capped.
6. **Data issues.** Every issue from the snapshot, grouped by file, with severity, message, code and line; filters for errors and warnings. The same list as `lares doctor`'s contract part.
7. **Changes (LARES-043).**
   - **History:** commits of `HEAD`, newest first, grouped by the author's date (day group headings), 50 at a time with a "Show 50 more" button. A row has the time, the subject (a link), the author, an `agent: <name>` badge for agent turns, and the short commit id.
   - **Commit:** the subject as the title, with a back arrow; date, author, agent and id as context; the message body; the changed files (status badge, mono path, `+added −deleted` or "binary"). A file opens in place to show its diff, read only when opened. Diff lines keep their `+`, `-` and `@@` markers, so colour is never the only signal: added lines on a `success` tint, removed lines on a `destructive` tint, hunk headers in `primary`, headers in `muted-foreground`.
   - Files the allow-list hides are counted under the list ("1 changed file is outside the dashboard allow-list and not shown"), never named. A cut diff says so.
   - **Empty:** a vault with no `.git` folder of its own, or no commits yet, says which.
8. **Customization prompts (LARES-044).** The page actions "New view" (Views), "Add a view to this area" (area pages), "Customize this view" (a view's page, and each chart's menu on area pages) and "Add a date source" (Agenda) open a **dialog**:
   - one line saying the dashboard changes nothing and sends nothing;
   - an optional "What do you want?" text box;
   - the full prompt in a read-only monospace text area, so the user sees exactly what they will paste;
   - a primary "Copy prompt" button with a `role="status"` result: "Copied", or, when the clipboard is refused, the prompt is selected for a manual copy and the status says so.
9. **Budget (LARES-050, finance-ledger installed).** Chart first. The toolbar has the month (default: the last complete month), the holder and the account type.
   - **Summary tiles:** spent against the total of the monthly limits (with a bar); categories over the limit (named); the month against the 6-month average (a percentage with a trend icon); exceptional spending this month and the total without it.
   - **Categories:** per category with a monthly limit, a bar of spending against its limit (overspend in `destructive`, the limit marked), "€8.09 left" or "€11.82 over", and a sparkline over the months with the limit dashed and exceptional months as `warning` dots. An "over the limit" badge and an "exceptional" badge name the state in words. Exceptional expenses are named under the row with "This month without it: …".
   - **Details:** hovering or focusing a bar shows the 3-month, 6-month and all-time averages; the bar or "Details" opens a panel with a bar per month (each a button; exceptional parts stacked in `warning`, the limit dashed) and the averages. **A month opens its transactions** below (date, description, amount; money back marked with `+`).
   - Spending without a category is stated under the list, and shared balances ("X owes Y") follow. With a holder filter that includes a joint account, a note names those accounts and says they are shown at full amount, not the holder's share. Figures are computed by core ([`finance-ledger.md`](finance-ledger.md)).
10. **Settings.** Quick UI preferences in groups, each a segmented control with a one-line description:
    - Appearance: **Theme** (System, Light, Dark) and **Density** (Comfortable, Compact);
    - Dates: **Date format** (shown as examples) and **First day of the week**;
    - Agenda: the default **Agenda view** (List, Board, Calendar) and **range** (7, 30, 90 days);
    - Details: **Source references** (Hidden, Shown).

    A choice applies at once and is **saved by the app on this computer, outside the vault** (the app's config folder; see [`dashboard.md`](../docs/architecture/dashboard.md), "Settings"). The file accepts only a closed list of keys and values: these settings and the sidebar's state. Each row's menu has **"Save to the vault…"**, and the header has **"Save all to the vault"**: a prompt dialog asking the user's agent to set `dashboard.preferences` in `.lares/manifest.yaml` ([contract](contract.md)), for people who want their preferences versioned. The dashboard only reads that file: a vault value is the default ("Vault default: Dark"), a local choice wins on that computer ("Set on this computer"), and "Use the vault default" or "Reset to default" clears the local choice. Values the dashboard doesn't know are listed, not applied.

Declarative views (LARES-042) follow [`views.md`](views.md).

## Note views in v0.3.0

Tables and boards can open the originating Markdown note from the record sheet. List fields render as chips. An array of objects can supply individual safe links through their URL fields. Daily includes active typed tickets and finds finished ones by key. A dated milestone or timed action uses the existing agenda surfaces.

## Personalization in v0.4.0

The optional `dashboard.app_name` labels the window and app. `dashboard.home` is a local route without the hash prefix. Ordered `dashboard.navigation` entries have a label and a route. Missing or unusable navigation falls back to the standard menu. `dashboard.custom_icon` selects the local macOS icon at install. See the [dashboard workflow](../template/.lares/skills/personalize/dashboard.md).
