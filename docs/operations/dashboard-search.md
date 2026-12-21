# Dashboard search and find on this page

How an owner finds things in the dashboard: a global search that opens from any page, and a find on the page being read. Both only read what the dashboard already shows; neither writes to the brain, and neither uses the network.

**Status.** Implemented in `template/.lares/app/desktop/ui/src/components/DashboardSearch.tsx` (the interface) with the helpers in `src/lib/dashboard-search.ts`, `route-label.ts`, `knowledge-link.ts`, `knowledge-memory.ts` and `page-find.ts`. The pure parts are tested in `test/dashboard-search.test.ts`. The shell mounts the component in its toolbar while the brain is shown.

## Keyboard

| Keys | Where | Does |
|---|---|---|
| **Cmd K** (macOS), **Ctrl K** (Windows, Linux) | Any page | Opens the search. Pressed again, it closes. It is left alone while another dialog or sheet is open. |
| **↑** and **↓** | In the search | Move through the results (they wrap around). |
| **Enter** | In the search | Opens the chosen result. |
| **Esc** | In the search | Closes it. The focus returns to what had it before. |
| **Cmd F** / **Ctrl F** | Any page | See below: the page's own search, or find on this page. |
| **Enter**, **Shift Enter** | In the find bar | Next and previous match. **Cmd G** / **Ctrl G** (with Shift for previous) do the same. |
| **Esc** | In the find bar | Closes it and returns the focus. |
| **Cmd Shift H** / **Ctrl Shift H** | Anywhere | Hides the brain. The search and the find bar go with it. |

The Search button in the page toolbar does the same as Cmd K / Ctrl K.

## Global search

The search is a floating box over the page. It is a dialog with a combobox and a list of results, so a screen reader announces the box, the number of results and the chosen one as the arrows move.

With nothing typed it lists every page, every group that has a page and every area. Once something is typed, the results come in this order, and every word of the query must match:

1. **Groups** (v0.5.1): each workspace group that has a page of its own ([sidebar](../../spec/sidebar.md#group-pages-v051)), by the name the sidebar shows, marked "Group". They come first, since a name that matches a group is rarely meant for anything else; the places inside it still find it only through its words. A group that only opens and closes in the sidebar (it shares its address with an earlier group) has no entry.
2. **Pages**: Daily, Knowledge, Agenda (and its list, board and calendar), Areas, Views, Budget (only with the finance ledger), Raw data, Data issues, Changes and Settings. Pages hidden from the sidebar stay here. See "Names" below for the names the brain gave.
3. **Areas**: each area, and each of its tabs, one entry per address. Only an Overview that is the first tab is the area itself and has no entry of its own; when the area declares another first tab (`tabs: [Costs, Overview]`), Costs and Overview each have their own entry, as the tab strip links them (the bare area also opens Costs).
4. **Views**: every view, by its title, name or description.
5. **Notes and records**: the best matches from the same index the Knowledge page and `lares search` use, with a short excerpt. The first eight are shown. Private notes and raw sources are never in that index, so they are never found here.
6. **See all results in Knowledge**: opens Knowledge with the query already in its search box, for every kind and every folder. The query is kept in memory only (`lib/knowledge-memory.ts`): it is not stored, and a Knowledge page that is already open takes it too.

### Names

The search shows the names the sidebar shows, and the standard names still find them (the original title, the area folder name, the page's usual name):

- When the manifest sets `dashboard.sidebar.general` or `dashboard.sidebar.workspace`, the labels of the Workspace pins and group items name the place they open (an area, a tab, a view, a page such as `agenda/board`). The legacy `dashboard.navigation` names are then ignored, as the sidebar ignores them. Without either section, `dashboard.navigation` names the pages as before.
- The first pin of a place decides, as in the sidebar; a pin that is skipped (an area, tab or view that does not exist, Budget without finance-ledger) names nothing. The Areas pin only places the list of areas and takes no name.
- A tab is named after its area as it is named here ("Wheels · Costs" for an area pinned as "Wheels"); its own pin label replaces that.
- The name of a group finds the places inside it, without being shown, and (v0.5.1) the group's own page.
- "Back to ..." uses the same labels for the place itself (`lib/route-label.ts`). A tab of a renamed area keeps the area's own title there, as the sidebar does.

This reads only the manifest and the area and view lists the search already uses; there is no new read.

**Find on this page** closes the search and opens the find bar below, in a browser as well as in the desktop app.

Choosing a place navigates to it and moves the focus to the new page's heading, unless the page has already taken the focus for itself. Escape returns the focus to where it was.

## Cmd F and Ctrl F

- **The page has a search box of its own** (Knowledge's, the Views search): it takes the focus and selects its text. Pressing the keys again while it is focused falls through to the next rule.
- **Otherwise in the desktop app**, which has no find bar in its webview, a small bar opens at the top right: type to find, with a counter ("3 of 12"), next and previous buttons, and a close button. It remembers the last text for the session.
- **Otherwise in a browser**, the browser's own find opens: nothing is intercepted.
- While a dialog or sheet is open, the dashboard leaves Cmd/Ctrl F to the host so focus stays in the dialog.

The find bar reads the text the reader can see: Markdown bodies, headings, table cells, labels. It skips hidden text (collapsed sections, closed details, screen-reader-only text) and the bar itself. It ignores case and accents, and treats any run of white space as one space. The current match is scrolled to the middle of the view. It looks again by itself when the page changes (a view loads, a filter is applied, another page opens).

It never changes the page. Matches are DOM ranges painted with the CSS Custom Highlight API (`::highlight()`), not elements wrapped around the text, so the page's own rendering is untouched. The one attribute written to the page is `tabindex="-1"` on the page heading that receives the focus after a navigation.

## Limitations

- A match is inside one piece of text: a word split across an element boundary (half of it in bold type) is not found, and a phrase across two table cells is not found.
- Only what the page has rendered is searched. A table that shows its first rows only does not find text in the rows it has not drawn: use that table's own search, or the global search for records.
- Text drawn inside an image or a canvas (a chart's marks) is not text. Chart labels drawn as SVG text are searched.
- The global search lists the first eight notes and records; the rest are behind "See all results in Knowledge".
- Matches are limited to the first thousand on a page; the counter then reads "1 of 1,000+".
- Where the webview lacks the highlight API, the current match is shown as the selection and the others are not marked.
- Typing with an input method editor is left alone: Enter and the arrows act only after the composition ends.
- The search does not read the brain's files beyond the Knowledge index, the manifest (including `dashboard.sidebar`), the areas and their tabs, and the views, all of which the dashboard shows anyway.
