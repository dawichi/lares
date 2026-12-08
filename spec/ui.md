# UI Design Reference

**Status:** Decided for LARES-041 (STYLE-007). Every dashboard view follows this file. A change to it is reviewed like a contract change.

The dashboard is a **read-only window onto the vault**. It never writes, never reaches the network, and never shows data that the Rust allow-list didn't serve ([ADR 0005](../docs/decisions/0005-tauri-desktop-with-hardened-web-fallback.md), [`dashboard.md`](../docs/architecture/dashboard.md)). Its job is to answer "what needs me, and is my data healthy?" quickly, then get out of the way.

## Principles

1. **Calm and dense.** Personal data, read often. Show many rows at a comfortable reading size; no cards inside cards; no decoration that carries no information.
2. **The vault is the truth.** Every item links back to its file and line (`loops.md:10`), so the user or their agent can fix it at the source. The dashboard has no edit buttons; a change is a prompt for the agent (LARES-044).
3. **Problems are visible, never hidden.** Data issues have their own view and a count in the navigation. A view that skips invalid records says how many it skipped.
4. **Same answers as the CLI.** The agenda and Today come from the same core query as `lares today` ([contract](contract.md), Q-018).
5. **Every state is designed.** Each view handles loading, empty, ready and failed states (below).

## Layout

- **Shell:** a left navigation rail (224 px, collapsible to icons at < 900 px window width) and a main column, max 1120 px of content, centered in the remaining space.
- **Navigation, in order:** Agenda (home) · Areas · Views · Data · Budget (only when finance-ledger is installed) · Data issues (with an error count badge when > 0) · Changes. The vault name sits at the top of the rail.
- **Page header:** title (h1), one line of context (for example the date range), and the page's controls on the right (segmented controls, filters).
- **Routing:** hash routes (`#/agenda`, `#/agenda/board`, `#/areas/<name>`, `#/views/<name>`, `#/data/<kind>/<name>`, `#/budget` (finance-ledger only), `#/issues`, `#/changes`, `#/changes/<commit>`). The back and forward keys work; a reload keeps the view.

## Typography

- **System fonts only** (no web fonts: offline, CSP `font-src 'self'`, no download): `ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif` and `ui-monospace, "SF Mono", Menlo, Consolas, monospace` for paths, ids and times.
- **Scale (rem, root 16 px):** 0.75 (labels, badges) · 0.875 (body, rows) · 1 (emphasis) · 1.25 (section titles) · 1.5 (page titles). Line height 1.5 for text, 1.25 for headings.
- **Numbers and dates** use tabular figures (`font-variant-numeric: tabular-nums`). Dates are ISO (`2026-12-15`) with the weekday (`Tue`); relative time is secondary text ("in 8 days", "7 days late"). Times are `HH:MM`, 24-hour, as stored.

## Colour

Defined as Tailwind theme variables in `desktop/ui/src/styles.css`; components use the semantic names only, never raw colours.

| Token | Light | Dark | Use |
|---|---|---|---|
| `bg` | `#f8f7f4` | `#16181d` | Window background |
| `surface` | `#ffffff` | `#1e2128` | Rail, tables, columns |
| `ink` | `#1c1d21` | `#e7e7ea` | Body text |
| `muted` | `#62646b` | `#a1a3ab` | Secondary text, paths |
| `line` | `#e3e1dc` | `#2e323b` | Borders, dividers |
| `accent` | `#3b5b7a` | `#8fb3d6` | Links, focus ring, selected navigation |
| `danger` | `#b42318` | `#f97066` | Errors, overdue |
| `warning` | `#9a6700` | `#e3b341` | Warnings, due today |
| `ok` | `#2f6f4e` | `#6cc797` | Done, healthy |

- **Dark mode** follows the system (`prefers-color-scheme`). There is no in-app toggle in v1.
- **Contrast:** every text token (`ink`, `muted`, `accent`, `danger`, `warning`, `ok`) meets WCAG AA (4.5:1) on both `bg` and `surface` in both themes. Checked 2026-12-07; the lowest is light `warning` on `bg` at 4.54:1. A token change must be re-checked.
- **Never colour alone:** overdue and due-today items also carry a text label; error and warning badges carry the word.

## Spacing, shape and motion

- 4 px grid: 4, 8, 12, 16, 24, 32, 48.
- Radius 6 px for controls and badges, 8 px for panels. 1 px `line` borders; no shadows except the focus ring.
- **Motion:** none required. Hover and focus transitions at most 120 ms, and none under `prefers-reduced-motion`.

## Icons

Lucide, **each icon imported on its own** (`import CalendarDays from "lucide-react/icons/calendar-days"`). The package's barrel export, dynamic imports and external sprites are not allowed; a lint rule enforces it. Icons are 16 px in rows and 18 px in the navigation, `stroke-width` 1.75, `aria-hidden` when next to a text label. An icon alone (a collapsed rail) has an `aria-label`.

## Components

- **Row list:** one line per item: time (mono, muted), title, then source and area as small muted text, and the status as a badge. The `path:line` reference is on the right, mono and muted. Rows are 36 px high.
- **Day group:** a sticky date header (`Tue 2026-12-15 · in 8 days`) above its rows.
- **Badge:** 0.75 rem text in a tinted pill. Status badges use `ok` for done values and `muted` for others; `danger` and `warning` only for overdue and due today.
- **Segmented control:** for view switches (List | Board) and ranges (7 | 30 | 90 days).
- **Board (kanban):** one board per status-bearing source (Loops, Reminders, module registries), with columns in schema order (the status `enum`). Done columns are collapsed to a count by default. Cards show the title, date and `path:line`.
- **Table:** sticky header, zebra-free, `line` row borders, mono for ids and numbers, numbers right-aligned. Long tables show the first 500 rows and say so.
- **Markdown text:** rendered from a safe subset (headings, paragraphs, lists, emphasis, inline code, links shown as text with their target) by Lares' own renderer into React elements. Raw HTML is never rendered.

## States

| State | Shows |
|---|---|
| Loading | The page header and a one-line "Reading the vault…" with `aria-busy`. No spinners longer than needed; no layout jump when data arrives |
| Empty | What would appear here, and how to add it (for example "No events yet: add rows to events.csv"). Never a blank page |
| Ready | The content. Skipped records, if any, are counted with a link to Data issues |
| Failed | What failed in plain words, the error text, and that nothing was changed. The rest of the app keeps working |

## Accessibility (A11Y-001 to 006)

- Landmarks: `nav` for the rail, `main` for the page; one `h1` per page; headings in order.
- Everything works with the keyboard: a visible 2 px `accent` focus ring, a logical tab order, Enter/Space on controls, and arrow keys within segmented controls.
- Lists use list markup; tables use `th` with `scope`; boards are lists of lists with the column name as a heading.
- Status, overdue and errors are conveyed in text, not only colour or icons.
- Text resizes to 200% without loss; the layout reflows to one column under 720 px.
- Respects `prefers-reduced-motion` and `prefers-color-scheme`.

## Views (LARES-041)

1. **Agenda (home).**
   - **List:** an Overdue section, then today and the coming days grouped by day, over a range of 7, 30 or 90 days. It shows every annotated source; done items are dimmed.
   - **Board:** the kanban of status-bearing sources.
2. **Areas.** Each `areas/<name>/status.md` as a page: its frontmatter fields as a short definition list, then the Markdown body. The area list shows each area's `updated` date.
3. **Data.** Registries and datasets with their row counts; a table per registry or dataset, with a text filter over all cells.
4. **Data issues.** Every issue from the snapshot, grouped by file, with severity, code, line and message; filters for errors and warnings. The same list as `lares doctor`'s contract part.

5. **Changes (LARES-043).**
   - **History:** commits of `HEAD`, newest first, grouped by the author's date (day group headers), 50 at a time with a "Show more" button. A row has the time, the subject (a link), the author, an `agent: <name>` badge for agent turns, and the short commit id.
   - **Commit:** the subject as the title; date, author, agent and id as context; the message body; the changed files (status badge, mono path, `+added −deleted` or "binary"). A file opens in place to show its diff, read only when opened. Diff lines keep their `+`, `-` and `@@` markers, so colour is never the only signal: added lines on an `ok` tint, removed lines on a `danger` tint, hunk headers in `accent`, headers in `muted`.
   - Files the allow-list hides are counted under the list ("2 changed files are outside the dashboard allow-list and not shown"), never named. A cut diff says so.
   - **Empty:** a vault with no `.git` folder of its own, or no commits yet, says which.

6. **Customization prompts (LARES-044).** A secondary button below the content ("New view" on Views, "Add a view to this area" on area pages, "Customize this view" under each chart, "Add a date source" on Agenda) opens a panel in place (`aria-expanded`):
   - one line saying the dashboard changes nothing and sends nothing;
   - an optional "What do you want?" text box;
   - the full prompt in a read-only monospace text area, so the user sees exactly what they will paste;
   - a primary "Copy prompt" button with a `role="status"` result: "Copied", or, when the clipboard is refused, the prompt is selected for a manual copy and the status says so.

7. **Budget (LARES-050, finance-ledger installed).** A month picker (default: the last complete month), a holder picker and an account-type segmented control. Per category with a monthly limit: spent of the limit, an "over the limit" `danger` badge, and the 3-month, 6-month and all-time averages; exceptional expenses with a `warning` badge and "this month without them"; one button per month that opens that month's transactions below (date, description, amount, `path:line`). Spending without a category is stated under the list, and shared balances ("X owes Y") follow. With a holder filter that includes a joint account, a note names those accounts and says they are shown at full amount, not the holder's share. Figures are computed by core ([`finance-ledger.md`](finance-ledger.md)).

Declarative views (LARES-042) follow [`views.md`](views.md).
