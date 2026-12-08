# UI Design Reference

**Status:** Decided for LARES-041 (STYLE-007); revised for the dashboard UX overhaul (LARES-062, 2026-12-08). Every dashboard view follows this file. A change to it is reviewed like a contract change.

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
  - **Vault:** Agenda (home) · Areas (expands to list every area) · Views (expands to list every view) · Budget (only when finance-ledger is installed);
  - **Data**, at the bottom: Raw data · Data issues (with a count badge: errors in `danger`, or warnings) · Changes;
  - the footer: Settings, and the collapse button.
  A section's label opens its page; its chevron shows or hides its pages, and the section opens by itself when one of its pages is shown.
- **Page header:** the title (h1) and one line of context on the left; **the page's actions on the right, always in the same place** ("New view", "Add a view to this area", "Add a date source", "Customize this view", "Save all to the vault", and a "⋯" page menu where there is one). Detail pages have a back arrow at the top left (in the gutter on wide windows, so the title lines up with the content). A breadcrumb appears only where it helps: on notes opened from an area (Areas › Career › Rookglass Editions).
- **Toolbar:** view switches and filters sit in one row under the header (tabs on the left, ranges and filters on the right).
- **Routing:** hash routes: `#/agenda` (the default view from Settings), `#/agenda/list`, `#/agenda/board`, `#/agenda/calendar`, `#/areas`, `#/areas/<name>`, `#/notes/<vault path>`, `#/views`, `#/views/<name>`, `#/data`, `#/data/<kind>/<name>`, `#/budget` (finance-ledger only), `#/issues`, `#/changes`, `#/changes/<commit>`, `#/settings`. Back and forward work; a reload keeps the page; a new page starts at the top.

## Typography

- **System fonts only** (no web fonts: offline, CSP `font-src 'self'`, no download): `ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif`, and `ui-monospace, "SF Mono", Menlo, Consolas, monospace` for paths, ids, code and prompts.
- **Scale (rem, root 16 px):** 0.6875 (calendar items) · 0.75 (labels, badges) · 0.8125 (secondary text) · 0.875 (body, rows) · 1 (emphasis) · 1.5 (page titles). Line height 1.5 for text, 1.25 for headings.
- **Numbers and dates** use tabular figures (`font-variant-numeric: tabular-nums`). **Dates follow the Date format setting:** ISO (`Tue 2026-12-08`, the default), day first (`Tue 8 Dec 2026`) or month first (`Tue, Dec 8, 2026`); the year is left out where it is the current one and space is short. Relative time is secondary text ("in 8 days", "7 days ago"). Times are `HH:MM`, 24-hour, as stored. Money uses the category's currency (`€1,234.50`).

## Colour

Defined as CSS variables in `desktop/ui/src/styles.css` with shadcn/ui's names; components use the semantic names only, never raw colours.

| Token | Light | Dark | Use |
|---|---|---|---|
| `background` | `#ffffff` | `#111113` | Page |
| `card` / `popover` | `#ffffff` / `#ffffff` | `#18181b` / `#1c1c20` | Cards, tables, menus, dialogs |
| `foreground` | `#18181b` | `#ececef` | Body text |
| `muted` | `#f4f4f5` | `#222226` | Quiet surfaces, segmented controls |
| `muted-foreground` | `#5c5c66` | `#a3a3ad` | Secondary text |
| `accent` | `#f1f1f3` | `#232328` | Hover surfaces |
| `border` / `input` | `#e4e4e7` / `#d9d9de` | `#2a2a30` / `#34343b` | Borders, dividers, fields |
| `primary` | `#2b5b84` | `#8db4dc` | Links, the primary button, focus ring, charts |
| `destructive` | `#b42318` | `#f97066` | Errors, overdue, over the limit |
| `warning` | `#8a5a00` | `#e3b341` | Warnings, due today, exceptional spending |
| `success` | `#2a6a49` | `#6cc797` | Done, healthy |
| `sidebar` / `sidebar-accent` | `#f8f8f9` / `#ececef` | `#0c0c0e` / `#1f1f24` | Sidebar and its selected item |
| `track` | `#e8e8ec` | `#2c2c33` | Empty part of a bar |

- **Theme** follows the Theme setting: System (default, `prefers-color-scheme`), Light or Dark (`data-theme` on `<html>`).
- **Contrast:** every text token (`foreground`, `muted-foreground`, `primary`, `destructive`, `warning`, `success`, and `sidebar-foreground` on the sidebar) meets WCAG AA (4.5:1) on every surface (`background`, `card`, `popover`, `muted`, `accent`, `sidebar`, `sidebar-accent`) in both themes, and each tone meets it on its own 12% badge tint. `desktop/ui/test/contrast.test.ts` reads the tokens from `styles.css` and checks every pair, so a token change can't skip it.
- **Never colour alone:** overdue and due-today items carry a text label ("8 days late", "due today"); error and warning badges carry the word; the source type of an agenda item is an icon and a word.

## Spacing, shape, density and motion

- 4 px grid: 4, 8, 12, 16, 20, 24, 32, 48.
- Radius 6 px for controls and badges, 8 px for menus, 12 px for cards and dialogs. 1 px borders; cards have a faint shadow; menus, dialogs and toasts a larger one.
- **Density** (Settings): rows are 40 px (Comfortable, default) or 32 px (Compact) high, through one variable (`--row`).
- **Motion:** at most 150 ms (fades and scale-ins for menus, dialogs and tooltips, the sidebar width), and none under `prefers-reduced-motion`.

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
- **Table:** a header row on a muted band, row dividers, numbers right-aligned, dates and numbers tabular. Every column sorts (`aria-sort`); long tables page (25, 50 or 100 rows) and say "1–50 of 976".
- **Markdown text:** a safe subset (headings, paragraphs, lists with task boxes, tables, code, emphasis, links) rendered by Lares' own renderer into React elements; raw HTML is never rendered. **A link to another vault page opens inside the dashboard:** an area's `status.md` opens the area, another Markdown note opens as a note page, a registry or dataset file opens in Raw data. Any other link (a PDF, a folder, a web address) is shown as its text only, never with its raw path.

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

1. **Agenda (home).** The header shows today's date; "Add a date source" is the page action. The default view and range are settings.
   - **List:** an Overdue section, then today and the coming days grouped by day, over 7, 30 or 90 days. It shows every annotated source; done items are dimmed and struck through. Source references are in the row menu ("Copy reference"), inline only with the Source references setting.
   - **Board:** open items in four time columns: **Overdue**, **Today**, **This week** (the next six days) and **Later** (the rest of the range). Each card shows the title, the date, the area, and the source type as a tag (Loop, Reminder, Event, or the source's name) with its status. A recurring item shows only its next date; done items are counted under the board.
   - **Calendar:** a month grid starting on the Week start setting, with up to three items per day (time, icon, title) and "+N more"; Today and the previous and next months are buttons. Selecting a day lists its items below the grid as rows.
2. **Areas.** A responsive grid of cards: each area's title (the first heading of its `status.md`, else its folder name), its `summary`, its number of views and when it was updated. An **area page** shows the title, the summary as the description, "Updated …" as context, the Markdown body (links between vault pages open inside the app), any other frontmatter fields as a short property list, and the views placed on it as chart cards, each with "Customize this view" in its menu. The file path is in the page menu ("Copy file path"), or under the title with the Source references setting. The raw `type`, `area`, `updated` and `summary` block is not shown.
3. **Notes.** A Markdown page linked from an area (an interview, a review, a knowledge note) opens with a breadcrumb, its first heading as the title and its frontmatter `summary`, if any, as the description.
4. **Views.** A responsive grid of cards for **every** view in `.lares/views/`, wherever it is placed: a small live thumbnail of the chart (marks only), the title, the source and row count, and where it appears ("Own page" or "On <area>"). A card opens the view's page: the chart, its description, where else it is shown, and "Customize this view".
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

    A choice applies at once and is **saved by the app on this computer, outside the vault** (the app's config folder; see [`dashboard.md`](../docs/architecture/dashboard.md), "Settings"). Each row's menu has **"Save to the vault…"**, and the header has **"Save all to the vault"**: a prompt dialog asking the user's agent to set `dashboard.preferences` in `.lares/manifest.yaml` ([contract](contract.md)), for people who want their preferences versioned. The dashboard only reads that file: a vault value is the default ("Vault default: Dark"), a local choice wins on that computer ("Set on this computer"), and "Use the vault default" or "Reset to default" clears the local choice. Values the dashboard doesn't know are listed, not applied.

Declarative views (LARES-042) follow [`views.md`](views.md).
