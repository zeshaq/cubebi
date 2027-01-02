# Interface patterns

**Status:** accepted with epic 2.0, package 1 (task 2.0.1) · [ADR 0033](/decisions/0033-ui-components)

How CubeBI's client is put together: the patterns every page follows, the shared parts that carry them, the colour
tokens and the contrast they must keep, and how to word what the interface says. The parts live in
`web/client/src/ui/`, the tokens in `web/client/src/tokens.js`. CubeBI keeps its own look: these rules describe
behaviour, and the look is the one defined by the tokens below.

## The eight patterns

1. **One left navigation rail**, grouped by task: "Look" (Home, since task 1.6.2, Dashboards, Reports), "Build" (Explore, Data model) and
   "Manage" (Audit log, since task 1.7.2; only an Admin sees it). Account and theme sit at its foot. The rail collapses to
   icons. *(`ui/Shell.jsx`, since task 2.0.2; see [The shell](#the-shell).)*
2. **One page-header shape:** a breadcrumb, then the title, then the page's actions on the right in a fixed order: the
   primary action (Edit or Save), Share (when it exists), then a "more" menu. *(`ui/PageHeader.jsx`, since task
   2.0.2.)*
3. **View and change are separate modes.** Editing opens settings in a **side panel**, not a modal, so the page stays
   visible. Dialogs are only for confirmations, with one exception: Explore's save dialog, which asks for a new report's
   name (decision D-2.0-d of the 2.0 plan). *(The dashboard, since task 2.0.3: Edit and Done in its header, a tile's
   settings in a side panel, the delete confirmed in a dialog; see [The dashboard](#the-dashboard). Explore, since task
   2.0.4: its design panel is part of the page; see [Explore](#explore).)*
4. **Every tile has the same chrome:** a title, then on hover or focus a small action row with freshness and a
   table/chart toggle. The title is the link that opens the report, so the row has no second "open" control, and a
   "more" menu joins the row with its first item (decision D-2.0-c of the 2.0 plan). *(Task 2.0.3.)*
5. **Every surface has four designed states:**
   - loading: a skeleton, never an endless spinner;
   - empty: says what to do next;
   - error: says what failed and offers a retry;
   - no access: today's role sentence.
6. **Explore is three columns:** fields (left), the result with tabs (middle), chart design (right). *(Task 2.0.4,
   `pages/Explore.jsx`, with the presentation choices of decision D-2.0-d of the 2.0 plan; see [Explore](#explore).)*
7. **A changed view is visible:** a view that differs from the saved one is marked, with "reset to saved". *(The
   dashboard's date range chosen by a Viewer, since task 2.0.3: a badge "Changed for this view" and "Reset to saved".
   A saved report in Explore, since task 2.0.4: a badge "Unsaved changes" and "Reset to saved".)*
8. **Robustness:**
   - every wait has a limit and a way out;
   - no scroll bars inside small cards;
   - a modified state is always visible;
   - an action changes only what the person chose to change.

## Rules for every interface change

- **R1, browser runs.** `./scripts/test-ui.sh` ([reference](/reference/testing#interface-checks-test-ui-sh),
  [ADR 0037](/decisions/0037-browser-driver-in-a-container)) is the way to drive a browser: Chromium in a container of
  ours, only against the builder's slot's copy, never the live address. A browser run outside it has its
  profile, home, XDG folders and temporary folder in the slot's scratch folder (rule 11 of the 1.3 plan, with its
  check that nothing new appears in the real home). Demo users sign in with the copy's own values, passed by file or
  stdin (`test-ui.sh` writes the password to its container's stdin) and never printed.
- **R2, scripted assertions.** Every keyboard, state and layout check is a script that prints one pass or fail line:
  at least the Tab order as a list of accessible names, the focused element after Escape, no console error, and no
  horizontal overflow at 390 px. Screenshots in light and dark are looked at as well, never instead. The checks live in
  `tests/ui/pages/`, one file per area, and an interface package adds its own there ([below](#adding-checks)).
- **R3, no new dependency.** `web/package.json` and `web/package-lock.json` stay as they are. Icons are CubeBI's own
  inline SVG (`ui/icons.jsx`): no icon package, font or fetched file.
- **R4, strings.** A part keeps its texts in one `strings` object at the top of its module, never inline in markup, so
  that they can be extracted later (English only for now, decision O7).
- **R5, no access and errors.** `NoAccess` appears only for the response body `Not allowed for your role` and for the
  two client-side gates (Explore without `content.write`, the data model without `cube.sql`), with today's sentence.
  Every other refusal is an `ErrorState`, a CSRF refusal (also a 403) included. An `ErrorState` shows a reference only
  for a failed Cube call (see [Errors and their reference](#errors-and-their-reference)); never for an `/api` error.
- **R6, labels unchanged.** "Charts" is "Reports" since task 1.6.1, and every role sees exactly the items
  it sees today.

### Adding checks

A file of `tests/ui/pages/` exports one function. The runner calls it four times: light and dark, at 1280 px (`desktop`)
and 390 px (`narrow`). Each `t.check(name, fn)` prints one line, and a console error, an uncaught exception, a request to
another origin or an unexpected browser dialog fails the check that was running, whatever the check itself looked at.

```js
import { escapeFromAccountMenu, fits, showsTheme, tabOrder } from '../shell.mjs';

export default async function example(t) {
  await t.check('the Tab order, the theme and the width', async () => {
    const page = await t.page('demo-viewer');       // signed in, in this round's theme and width
    await page.goto('#/reports');                   // waits until the page shows its data
    await tabOrder(t, page, 'demo-viewer', ['…']);  // the shell's names first, then the page's own
    await showsTheme(t, page);
    await fits(t, page);                            // no horizontal overflow
    await t.shot(page, 'list');                     // <file>-list-<theme>-<width>.png
    await escapeFromAccountMenu(t, page, 'demo-viewer');
  });
}
```

- Every file has at least R2's lines, and at least one check that runs in each of the four rounds: the script fails a run
  in which a file has none.
- Imports come only from `tests/ui/`. The texts a check expects are written in the check, not read from the client.
- `tabOrder` fails at a control without an accessible name. It leaves out a box that Chromium stops at only because its
  content scrolls (a wide table at 390 px).
- No literal id: a page is reached as a person reaches it, or by an object the check made. What a check makes is named
  with `t.name('…')` and deleted again by the check; anything left fails the run, and the script deletes it. Before the one
  repeat a check can get (`net::ERR_NETWORK_CHANGED`) the runner removes the reports, dashboards and folders its first attempt
  made, by those names. A package whose checks create anything else extends that (`tests/ui/run.mjs`), and the count and the hash
  in `test-ui.sh`.
- A check that starts a "view as" context stops it again. It belongs to a session that other checks use, so after a check
  that started one and failed, and before a repeat, the runner stops it and the line says so; `test-ui.sh` refuses to run
  while a session of the copy holds one, and fails when one is left at the end. Never clear one with `psql`: make a new copy.
- `page.tab()` opens a second tab beside a page: the same cookies, sign-in and `BroadcastChannel`, a `sessionStorage` of its
  own. Its console errors and requests are the check's too, and the runner closes it when the check ends.
- A check starts by opening its own page, so that it can run alone and be repeated. It waits for a state
  (`page.waitFor`, `page.settled`), never for a time.
- `demo-finance` belongs to `signin-shell.mjs`, which signs it out everywhere. The other files do not use it.
- A new area is a new file: nothing has to be registered. Try it with `--only <file>`; the whole run is the proof.

## The parts

| Part | Module | Use it for | Keyboard and focus |
|---|---|---|---|
| Button | `ui/Button.jsx` | Every action button; with `href`, a link that looks like a button (navigation only). Variants: default, `primary`, `danger`, `link`, `link-danger`. `type="button"` unless told otherwise | Native button |
| IconButton | `ui/IconButton.jsx` | A button that shows only an icon. Its `label` is required: `requireLabel` (`ui/a11y.js`) throws in every build when it is missing. The label is also its native tooltip | Native button |
| Menu | `ui/Menu.jsx` | A short list of actions behind a button (the account menu, and a page header's "more" menu: Explore's "Save as new"). Anything that is not an action (a heading, a status line) sits beside the menu, not in it. A trigger that is not plain text (an icon) needs `triggerLabel`, checked like an IconButton's name | Enter, Space or ArrowDown opens on the first item, ArrowUp on the last; arrows, Home and End move; Escape closes and returns focus to the button; Tab closes and moves on. The open menu starts from the side of its button that has more room in the window, measured as it opens, and is never wider than that room, so that a finger reaches every item at 390 px (the account menu in the rail always opens to the right) |
| Tooltip | `ui/Tooltip.jsx` | A short description beside a control, on hover or focus. It adds to the control's name, never replaces it. With `describes={false}` it only shows a name that is already the control's (the collapsed rail's items) and is hidden from assistive technology, so the name is not read twice. `placement="beside"` is for a long text: it wraps, beside the control and down from its top | Shown on focus; Escape hides it |
| SidePanel | `ui/SidePanel.jsx` | Settings while the page stays in view (pattern 3; the dashboard's tile settings, and the panel of [View as](#view-as)). Not modal. `focusKey` names what it shows: when it changes while the panel is open (another tile's Settings), the panel counts as opened again for the new thing | Takes focus (its close button) when it opens, and again when `focusKey` changes; Escape or its close button closes it and returns focus to the control that last opened it. When something beside it closes it (a menu item that opens a dialog), focus stays where the person is |
| Dialog | `ui/Dialog.jsx` | A confirmation: "Sign out everywhere?", "Delete this?". One exception holds a field: Explore's save dialog, which asks for a new report's name (D-2.0-d). `initialFocus` (a ref) names the control focus starts on, and `describedBy` the element that describes the dialog (default: its body) | Modal; opens on Cancel, or on the `initialFocus` target when one is given (the save dialog's name field, its text selected so that typing replaces it; Enter there confirms); Escape cancels; closing returns focus to the opener. While the confirmed action runs it stays open, also when the browser closes it by itself, so its outcome is shown in it. The modal makes the page behind it inert (the sign-in service banner included), so an action that can wait without an end is not left busy for that wait: the dialog offers the way out itself (the account menu's "Sign out everywhere": "Try again", and Cancel, which drops the waiting request). With `cancelable`, Cancel and Escape still work while it is busy, for an action not yet sent that can still be dropped (the dashboard's delete waiting for the saves before it). `onCancel` may be called twice for one close (a cancel event the browser does not let it stop, then its own check of the close), so a caller's handler must be safe to call twice. It is rendered into the page's body (a portal), so a hidden container (the closed navigation overlay) never hides an open dialog |
| Shell | `ui/Shell.jsx` | The app around every page of a signed-in person: the navigation rail (pattern 1) with the account menu and the theme at its foot, and the page beside it. See [The shell](#the-shell) | The rail's links in order, then the theme, the account menu and the collapse button. Narrow screens: the menu button opens an overlay that holds focus; Escape, its close button or an item closes it and returns focus to the menu button |
| ViewAsPanel | `ui/ViewAsPanel.jsx` | An admin's "View as…" ([View as](#view-as)): a SidePanel, drawn into the page's body (a portal, as Dialog), since the menu that opens it stands in the rail | As SidePanel; when it closes focus returns to the account menu's button, on a narrow screen to "Open navigation" |
| ViewAsBanner | `ui/ViewAsBanner.jsx` | The banner of an active context; the sign of it that stays in view, one of three forms (`ContextLine` in the open rail, `ContextIcon` in the collapsed one, `ContextBarLine` in the narrow screen's bar); and the notice of a page that is held back (`ViewChangedNotice`) | A region named "Viewing as". Its text, and the rail's line, take a Tab stop only while they scroll; the icon always takes one, for its tooltip |
| PageHeader | `ui/PageHeader.jsx` | The top of every page (pattern 2): `crumbs` (the pages above, as links), the title (or `heading`, an editable name in its place), then `controls` (what changes the view, such as a date range), `primary`, `share` and `more` (the items of a "more" menu, behind an icon button named "More actions") in that order | Native links and buttons; the "more" menu is a Menu |
| Toast | `ui/Toast.jsx` | A note that an action finished. It leaves by itself (6 seconds) and can be dismissed. A failure is never only a toast. Give each toast a new `id`: two toasts with the same text in a row ("Moved", "Moved") are then two, each announced and each given its full time | Announced politely (a new node in the live region per toast); its dismiss button is an IconButton |
| Tabs | `ui/Tabs.jsx` | Views of one thing: Explore's result (Results, Chart, Query) and its design panel (Fields, Style) | Only the chosen tab is in the Tab order; arrows, Home and End move and choose |
| SegmentedControl | `ui/SegmentedControl.jsx` | One choice of a few, side by side (the chart type) | A radio group: arrows, Home and End move and choose |
| Field | `ui/Field.jsx` | A labelled input or select, above or `inline` | The label wraps the control |
| Badge | `ui/Badge.jsx` | A short label on the wash colour | None |
| Skeleton | `ui/Skeleton.jsx` | Loading | Announced once as "Loading…" |
| EmptyState | `ui/EmptyState.jsx` | Nothing here yet, and what to do next | None |
| ErrorState | `ui/ErrorState.jsx` | What failed, a retry and, for a Cube call, a reference | Announced as an alert. With `retrying`, the retry button reads "Trying again…" and is `aria-disabled` (focus stays on it); with `onDismiss`, a "Dismiss" button beside it (the dashboard's save errors, which otherwise stay until their retry succeeds) |
| NoAccess | `ui/NoAccess.jsx` | The role sentence, for the causes R5 names | None |

## The shell

`ui/Shell.jsx` holds the navigation rail and the page beside it, for a signed-in person only: the sign-in, signed-out,
unsupported and session-retry views stand outside it (`App.jsx`), and so does the page shown while `GET /api/me` loads.

- **Items and groups.** "Look": Home (since task 1.6.2), Dashboards, Reports. "Build": Explore, Data model. The permission rules are the ones the
  top bar had, unchanged (`NAV` in `Shell.jsx`): Home needs `content.read`, which every role holds, Explore `content.write`, the Data model page `cube.sql`; a group
  with no item for the role is left out (a Viewer sees only "Look"). The current page's item is marked
  (`aria-current="page"`); a report's own page marks Reports. `#/reports` and `#/reports/<id>` replaced
  `#/charts` and `#/chart/<id>` with task 1.6.1, without an alias.
- **Foot.** The theme (a select; in the collapsed rail an icon button named for the current theme, "Theme: system",
  that moves to the next), the account menu (the person's name; collapsed, an icon named "Account"), and on wide screens
  the button that collapses the rail ("Collapse navigation" / "Expand navigation", with `aria-expanded`).
- **Collapsed** (wide screens): icons only. Each item keeps its name (the label stays in the markup, visually hidden)
  and shows it as a Tooltip on hover or focus. The choice is kept in `localStorage` (`cubebi-rail`; Explore's design
  panel keeps its own beside it, `cubebi-design`).
- **Narrow screens** (below 768 px): a bar across the top holds the menu button ("Open navigation") and the name. The
  button opens the rail as an overlay above the page: focus moves to its first item and is held in it (Tab and
  Shift+Tab wrap; the bar and the page are inert). Escape, its close button ("Close navigation"), a click beside it, or
  choosing an item closes it and returns focus to the menu button. While a modal dialog is open (the account menu's
  confirmation), every key is the dialog's, wherever focus is (also on no element, after a click on its text or while
  its buttons are disabled), and the open account menu's own Escape closes only the menu. A request that starts waiting
  for the sign-in service while the overlay is open (a plain "Sign out" during an outage) closes it, so that the
  session-service banner beside the page, with its notice and "Try again", is in reach and not inert behind the overlay;
  not while a modal dialog is open, which then offers its own way out. The rail stays mounted while closed (hidden), so
  nothing the account menu is doing is dropped by closing it.

- **Above the page:** the banner of an active "view as" context, then the notice of a page that is held back, then the
  session-service banner ([View as](#view-as)). They are in the page column, at its top, and scroll with it. While a context is
  active the rail, or the narrow screen's bar, holds its sign, which does not scroll away.

## View as

For an admin, since task 1.4.6 (plan 1.4 package 9, [ADR 0036](/decisions/0036-view-as); for a person who uses it: [View
as](/guide/view-as)). The pure parts (the body sent, the banner's sentence, who gets the entry, whether two answers of `GET
/api/me` differ, when a reload is held back) are in `components/viewAs.js`, tested in `tests/web/view-as.test.mjs`.

- **The server decides everything.** The entry, the banner and the sign are a display, drawn from `realRole` and
  `viewAs` of the latest `GET /api/me`, never from `role` or `permissions`: those are the context's while one is active, and
  an admin who views as a Viewer must still be able to stop.
- **The entry.** "View as…" stands above "Sign out" in the account menu, only for a person whose own role is admin and while
  no context is active. On a narrow screen choosing it closes the navigation first.
- **The panel** (pattern 3: settings go in a side panel, decision D-1.4-af). The role (Viewer first), the groups one per line, the
  country, what it does, and that unsaved changes of this page are lost. The hints state the form of a name; the client checks
  none: a refusal is shown beside the button as the server wrote it, and the fields stay. While the request waits for the
  sign-in service the panel offers "Try again" and "Cancel", as the sign-out dialog does.
- **The banner** is on every page, above the session-service banner, and cannot be dismissed: "Viewing as: Explorer · groups:
  finance, sales · country: Germany", with "no groups" and "no country" spelled out, and "Stop viewing as". Long lists wrap
  and, beyond a few lines, scroll inside the banner. The stop asks first only when the page holds unsaved changes it knows of.
- **The sign.** The banner scrolls away with the page, so the shell always shows the same sentence too, at every scroll
  position, on every page and at every width, drawn from the same answer as the banner. There is one sign at a time, in the form there is
  room for: in the open rail a line under its head (at most three lines, then scrolling), also in the narrow screen's open
  navigation, which covers the banner; in the collapsed rail an eye whose tooltip is the sentence; in the narrow screen's
  bar one line beside "CubeBI", cut with an ellipsis. The stop is in the banner only. Below 768 px an open side panel (a tile's
  settings) covers the whole screen, the sign and the page alike.
- **Read out by the banner, not again by every sign.** The open rail's line repeats the banner and is hidden from assistive technology, except while it
  scrolls: it then takes a Tab stop and has to have a name. The icon and the cut line do not show the whole sentence, so each is
  one image with the sentence as its name, and the icon's tooltip is not its description as well. In the narrow screen's open
  navigation, behind which everything else is inert, the line is plain text. No sign is a live region, so none is announced by
  itself. A person who reads through the page meets the sentence at most twice: at such a sign, and in the banner.
- **A start and a stop load the page again** (D-1.4-ag), so that nothing on it keeps an answer of the other identity.
- **Other tabs, and a context that ends by itself.** A page asks `GET /api/me` again when its tab becomes visible or its window gets
  focus, when the address changes, after a refusal by role, after a start or stop of its own that failed (the platform may have
  acted on it and only the answer was lost), and when another tab of the browser started or stopped a context
  (a `BroadcastChannel` message that carries nothing). Only an admin's pages do, and any page while a context is shown. No timer asks
  (D-1.4-ah): it would keep a session that is left alone from ending. Nor is anything asked once a 401 has sent the browser to
  sign-in and the page is about to go: a second 401 would show the view of a browser that keeps no session. When the answer
  differs in the subject, a role or the context, the page loads again.
- **Held back.** The page is not loaded again by itself within 10 seconds of its last such load (kept per tab in
  `sessionStorage`, `cubebi-loaded-again`), nor while it holds unsaved changes. Then the banner, the entry and the sign
  follow the latest answer at once, the page keeps the user and the permissions it was drawn with (an open report is not swapped for
  `NoAccess`), and a notice says "Your view has changed. What this page shows may be from before.", with "Load again". It
  goes away when the answer is again the one the page was drawn with; else the page loads when the time is over and nothing
  unsaved is left.
- **"Unsaved changes"** are what the pages tell the app (`tellUnsaved`): in Explore a new report with anything chosen, or a
  saved report that differs; on a dashboard a change that is still being saved, or one that failed.

## Home

`pages/Home.jsx` (`#/home`, a folder `#/home/<id>`), since task 1.6.2 ([ADR 0040](/decisions/0040-folders)). Its pure parts (the way to
a folder, the places something may go, the bodies it sends, what a failure says) are in `components/folders.js` and tested in
`tests/web/folders.test.mjs`. An empty address still opens Dashboards.

- **One place.** The folders, dashboards and reports in it, each a list under its heading; a list without a row has no heading.
  A sentence at the top says that folders neither hide nor share anything. A folder's page has the folders above it as breadcrumbs.
- **Three reads,** each with its own skeleton, error and "Try again". A place is called empty only when all three have answered. A
  folder's page shows nothing else until the folders are known; a folder that does not exist offers the way back to Home.
- **With `content.write`:** "New folder" (the primary action, for the folder that is open), "Move" on each report and dashboard, and a menu
  on each folder (Rename, Move, Delete), which an open folder has under "More actions".
- **New folder, Rename and Move** open the side panel (pattern 3), whose form Enter submits. The page makes room for it as
  the dashboard does (below) and stays in use: another row's Move takes the panel over, and choosing again what the panel already shows
  keeps what was typed or chosen and takes focus back into it. Move's picker lists Home and every folder
  by its whole path ("Sales / Europe"), without the moved folder and what is inside it; equal paths carry their number. The
  chosen path stands under the picker as text that wraps, since the closed picker cuts a long one off. Choosing
  the place it already has sends nothing. A name of more than 200 characters is refused by the page, before anything is sent. **Delete** asks in a Dialog.
- **A failure** stays in the panel or dialog, in the server's words (too deep, into its own branch); a folder that is not empty adds what
  to do. The lists are read again behind it, so a place that is gone leaves the picker, which then shows a place that still exists.
- **While the sign-in service does not answer,** the panel or dialog says that nothing has been changed yet; "Try again" sends the one
  request now, Cancel or Escape drops it.
- **Focus** returns to the control that opened the panel or dialog, and to "New folder" when its row has gone. After the open folder is
  deleted, the page of the folder it was in says "Folder deleted" and has the focus on "New folder". When the open folder was deleted by
  someone else, an open panel stays, and closing it leads to "Go to Home".

## The dashboard

`pages/Dashboard.jsx`, since task 2.0.3; its pure parts (what a change sends, "nothing changed", where focus goes, and
the rules for errors, retries, the text fields and the delete dialog's Cancel) are in `components/dashboardChanges.js`
and tested in `tests/web/dashboard-changes.test.mjs`.

- **View mode.** The header holds the date range (in both modes; it is not repeated in the edit toolbar) and, with
  `content.write`, Edit. Each tile shows its title, the link that opens the report (Explore for a writer, its own page `#/reports/<id>`
  otherwise and for every report in Semantic SQL), and below it the action row: the freshness and, for a report that is not a table or a number,
  "Show table" / "Show chart". The row shows on hover and on focus within the tile, and always where the device has no
  hover (`@media (hover: none)`). It is hidden by opacity only, never `display: none`, so it keeps its place and its
  controls stay in the Tab order.
- **A Viewer's date range** applies to this view only and saves nothing (plan 1.5). A choice that differs from the saved
  range is marked (pattern 7): a badge "Changed for this view" and "Reset to saved". Choosing the saved value again
  removes the mark too.
- **Edit mode.** The header: the editable name, the date range, Done, and "More actions" with "Delete dashboard"
  (confirmed in a Dialog). The toolbar: the description, "Add saved report…" and "New report". Each tile has a Settings
  button, always visible in edit mode, that opens one side panel named for its tile: the width (half or full), "Move
  earlier", "Move later" and "Remove" (the saved report is kept). Another tile's Settings changes the panel's tile and
  moves focus into it. Closing returns focus to that tile's Settings; after Remove focus goes to the next tile's
  Settings, else the previous one's, else "Add saved report…". A move at the end of the list is `aria-disabled` (not
  `disabled`), so focus stays on it.
- **Room for the panel.** From 1200 px wide the page column (the session-service banner included) stops where the
  panel starts, so the panel covers no part of the page, its header and toolbar included. Below that it lies over the
  right side of the page and the tile is scrolled into view; below 768 px it takes the whole width.
- **Saving.** Every change saves at once, one request per change through the existing routes, with a toast. Changes go
  into one queue: a change made while another is being saved is sent after it, built from the dashboard as it then is,
  so no change is dropped and none crosses another; nothing is disabled while a save runs (a name or description saves
  when the field is left, and the click that left it must still count). The name, description and date range are saved
  together by one route, from the dashboard as last read: a change someone else saved meanwhile can be overwritten (task
  2.1.3 will handle that).
- **The name and description fields.** A field left as it was sends nothing: leaving it sends a change only when its
  text differs from what it held when it got focus, so a value someone else saved meanwhile, which the field shows after
  the next read, is never sent back unchanged. Whenever it is not being typed in, the field shows its own change still to
  be saved, else the stored value; text being typed is never replaced, by a read or by a failed save. A text set back to
  an earlier value while that value's save runs is queued all the same, so the field and the stored value end the same.
  An emptied name is not sent, and the field shows the stored name again.
- **A failed save** is shown where it was made: under the header (name, description, date range), under the toolbar
  (an add), in the panel (width, move, remove), in the dialog (the delete). When that place is not on screen as the
  failure arrives (the panel was closed or moved to another tile, or edit mode was left), the error is shown under the
  header and names its report ("The width of “Revenue” could not be saved"); it moves back into the panel when that
  tile's Settings is opened. A failure that arrives is scrolled into view if it is not, and is announced (an
  `ErrorState` is an alert). Below 768 px the open panel takes the whole width and covers the page, so an error placed
  under the header while it is open (another tile's, or the name's) is behind the panel then; it stays, and is seen once
  the panel is closed. The page keeps one error per thing that failed, so two failures of different things (a
  tile's width and its move, two tiles, the name and the date range) both stay. The dashboard is read again first, so
  the page shows the saved state, and only then is "Try again" offered. It applies that one change again to the dashboard
  as it now is: the one field, or the one move from the tile's present place. It never resends an old request, which
  would undo a newer name, description, date range or order. It is queued once per error: while it waits or runs the
  button reads "Trying again…" and further clicks do nothing, so a double click adds a report once and moves a tile one
  place. When its turn comes it goes ahead only if its error is still the one it was started from: a later successful
  change of the same thing, a newer failure of it, or "Dismiss" cancels it, and nothing is sent. So typing a newer name
  and then pressing "Try again" stores the newer name, never the failed one, and a newer failure stays shown. An add
  that was stored although its answer was lost shows up in that read, and the message says the report may have been added
  after all. When the save worked but the reload after it failed, the message says so and "Try again" repeats only the
  reload; any later successful read of the dashboard clears it too. An error stays until its "Try again" succeeds, it is
  dismissed ("Dismiss"), or a later successful change of the same thing clears it (the same field; the same report added;
  the same tile's width or removal; the same tile moved the same way); closing the panel, changing its tile or leaving
  edit mode never clears it. `NoAccess` replaces the error only for the role refusal (R5), announced as an alert like
  the others; several role refusals in one place are one line with one "Dismiss". When "Dismiss" or a successful "Try
  again" removes the button that has focus, focus goes to the next error there, else, in the panel, to its close button
  (so Escape still closes the panel), and elsewhere to the control just above the errors; never to the page body. Focus
  that has already moved somewhere else stays there.
- **The delete dialog.** The delete goes into the same queue as the saves, so a save still running never crosses it;
  until its turn comes the dialog is busy but Cancel still works, and drops it unsent. The delete request takes `signal`
  and `onWait` (`api.js`), as the account menu's "Sign out everywhere" does: while it waits for the sign-in service, the
  dialog says so, its confirm button becomes "Try again", and Cancel drops the waiting request (it is never sent) and
  closes the dialog. The modal dialog would otherwise make the banner's own "Try again" unreachable. A failed delete is
  shown in the dialog at once, and only then is the dashboard read again (with the same signal), so Cancel works during
  that read too, also when it waits for the sign-in service. Only while the request itself is being sent is the dialog
  busy with Cancel off (the server may act on it, and its outcome follows). A delete that ends after the person has left
  the page (the browser's Back button) moves nobody to the list; one not yet sent when the page goes is dropped.
- **A tile's states.** A Skeleton while it loads; the chart; an ErrorState with the call's reference; NoAccess; and,
  for an answer with no rows, "No data for this date range" when the query sent carries a date range, otherwise "No data"
  (a report with no time dimension ignores the dashboard's range, and an access policy can leave no rows). A report saved
  with no measure, dimension or granularity is never loaded, so its tile says "This report has no fields yet" (with
  "Open it in Explore to choose some" for a writer) instead of a Skeleton. Only the dashboard's tile does this; Explore
  and the report's page keep theirs.
- **A Semantic SQL report** (`query_kind` `sql`, task 1.6.1) is always a table, on its page and on a tile, and ignores the
  dashboard's date range. For a role without `cube.semantic-sql` both show `NoAccess` in place of the result, and ask Cube
  nothing. Explore does not open it for editing: it says so and links to the report's page.

### Freshness

The action row says "Data refreshed" and a time, from the answer's `lastRefreshTime`, otherwise "Loaded" and the time the
answer arrived (the `<time>` element holds the full moment). The time is in the browser's time zone. Cube's value is the
oldest of the times its rollups were built and the time a cached answer was made: when Cube last read the data, not when
the data in the source last changed.

### Stopping a wait

A tile that has no answer after 30 seconds shows "Still working…" with **Stop waiting** (every wait has a limit and a
way out). Stopping ends the browser's wait immediately and offers a retry. The browser also asks CubeBI to remove
the outstanding queries from Cube’s queue. Changing or leaving the query after the notice does the same, as a best effort.
A database statement already started may finish. When two viewers share a query, the second viewer's next poll can
put it back in the queue. A stopped or failed tile shows no
freshness: the line belongs to a result that is no longer shown. The Cube client asks again for as
long as Cube answers "Continue wait", so `useCubeQuery` gives every load an `AbortSignal` and aborts it on Stop waiting,
on a changed query and when the page goes away. An abort is never shown as an error and never reaches the console, and
the hook ignores whatever arrives after it stopped (an abort that lands while the answer is read comes back from the
Cube client as an empty answer). Explore shares the hook and, since task 2.0.4, the 30-second notice: its result shows
"Still working…" with **Stop waiting**, and the stopped state replaces the earlier result, its row count and its badge,
so the rows of the previous query are never shown beside the new fields. "Try again" from the stopped state shows the
Skeleton until the retry's own answer: the hook still holds the earlier result for the dashboard's tiles, and Explore
never shows a result it stopped waiting past (`resultShown` in `components/exploreQuery.js`). The report view also offers the 30-second notice. A load that is waiting for the sign-in service when it is aborted stays counted in the
banner until its next retry (`api.js` keeps it; changing that is session code).

## Explore

`pages/Explore.jsx`, since task 2.0.4 (pattern 6). Its pure parts (the query the builder stores, the field toggle and the
time setter, what a save sends and when nothing changed, the suggested name, the search, the members a select must show)
are in `components/exploreQuery.js` and tested in `tests/web/explore-query.test.mjs`, which holds the bytes the client
before this task sent for the same choices.

**Decision D-2.0-d** (taken for the owner on 2026-12-18, presentation only; the owner may change any of them): the
design panel's "Fields" tab holds how the chosen fields are used, its "Style" tab the chart type and nothing else (a report
stores only its type); the middle tabs are "Results", "Chart" and "Query", a new report starting on "Results" and a saved
one opening on "Chart"; a new report is named in the save dialog, a saved report keeps its editable name in the header and
saves without a dialog; a saved report that differs from what is stored is marked "Unsaved changes" with "Reset to saved";
switching the view while fields, filters or a sort are chosen asks first; a result that takes longer than 30 seconds
offers "Stop waiting"; "Add to dashboard" stays a labelled control in the header, shown only for a saved report.

- **Three columns.** From 1200 px wide the fields, the result and the design panel stand side by side, and the result
  column is never narrower than 360 px, with the rail open or collapsed. From 901 px to 1199 px there are two columns:
  the fields and the design panel stacked on the left, the result on the right. Up to 900 px the result comes first,
  followed by the field list and design panel. The Tab order follows this layout. A sticky row jumps to each section.
  Saved reports start with the field list collapsed.
- **The fields** (left): one view at a time, chosen first. A search box over the view's fields matches the title, the
  short title and the name, ignoring case; Escape in it clears it; with no match it says so and offers "Clear search".
  The fields stand in the groups Measures, Dimensions and Time, each a checkbox with a kind icon (number, text, time, yes
  or no) whose kind is also said in words for assistive technology. Time holds one choice: another time field replaces
  the first and keeps the grouping and the date range. The list is exactly the members of the person's own `/meta`
  answer. A saved report whose view that answer does not list keeps the view as an option of its own, by its name, with
  a sentence that it is not available to this person, and an empty field list.
- **The result** (middle): the page header (the breadcrumb, "New report" or the editable name, the controls, Save, and
  "More actions" with "Save as new" for a saved report), then the tabs "Results" (the data table, 200 rows shown),
  "Chart" (the chosen type) and "Query" (the query JSON and, only with `cube.sql`, the generated SQL under it), with the
  row count and the pre-aggregation badge beside them. Results and Chart show the four states; the `sql` request is sent
  only while "Query" is shown, with `cube.sql`, for a query that can be loaded, and has its own Skeleton and ErrorState
  (with the call's reference).
- **The design panel** (right) is part of the page, open from the start; it is not the SidePanel part, which takes focus
  when it opens. Its heading holds a button, "Design", that collapses it to that button (`aria-expanded`, focus stays on
  it); the choice is kept in `localStorage` (`cubebi-design`), one for every width. "Fields": every member the query
  names (the chosen measures and dimensions in the order chosen and the time field, each with "Remove"), then "Group by"
  and "Date range" (with "Custom…" and its From and To), the filters (every control named, each row with its own
  suggestion list; the suggestions are a help only and their read is aborted when the filter changes), the sort and the
  row limit. "Style": the chart type. A member the person's `/meta` does not list (a measure, a dimension, the time
  field, a filter's or the sort's member) is shown by its name, as an option of its own in its select, and can be
  removed: no control shows another member in its place. A stored filter the page cannot draw as a member row (a group
  `or` or `and`, `{}`, the old `dimension` key, anything without a member name; `keptAsStored`) is one plain line with
  "Remove" (a change), never a row showing another member. While the stored query runs the line says that the filter is
  kept as stored and applies; once a change makes the builder's query run, it says that the filter is not applied to
  what is shown, that "Reset to saved" brings it back and that Save stores the report without it: a change to the fields,
  time, filters, sort or row limit stores the builder's shape, which holds no such filter, as before. "+ Add filter"
  filters on the view's first dimension, else its first measure, and is not shown for a view with neither. The row limit
  (one rule, `limitField`, gives the field's value and what its placeholder says): a saved report stored without one
  shows an empty field with "None: Cube's default" while the stored query is the one that runs; in every other state an
  empty field says "500 (the default)", which is what runs and what Save stores. A typed limit, 500 included, is a
  change.
- **What a save stores.** A report is still its name, description, query and viz (`viz` holds only the type), through the
  existing routes. A saved report's query is stored, run and shown as loaded until the person changes its fields, time
  settings, filters, sort or row limit; when only the name or the type changed, the `PUT` carries the stored query as it
  was loaded, byte for byte. Only such a change stores the query in the builder's shape: keys the builder does not know
  (`segments`, `timezone`, `offset`, `total`, `ungrouped`) are dropped, and a query without a row limit gets 500. Every
  `PUT` carries the description as loaded, and "Save as new" copies it.
- **Saving a new report.** "Save report" opens the save dialog with one field, "Name", holding a suggested name built from
  the chosen fields ("Revenue, Orders by Country per month"; without dimensions "Revenue per month"; empty with no field),
  selected so that typing replaces it; Enter confirms. An empty name sends nothing and says that a name is needed. A
  failure is shown in the dialog, which stays open for "Try again". The `POST` takes `signal` and `onWait`: while it waits
  for the sign-in service the dialog says so and Cancel drops it unsent. When it succeeds the page moves to the report's
  address; the page mounted there takes the saved report, the toast "Saved" and both tabs from the page that saved it (a
  value read once, no storage), so the report is not read again and no skeleton shows. The same after "Save as new",
  which suggests the current name followed by " (copy)" and leaves the original's row as it was.
- **Saving a saved report.** "Save" sends the `PUT` without a dialog; with nothing changed it sends nothing and says so;
  with an empty name it sends nothing and says so at the name. A failure is an `ErrorState` under the header with "Try
  again" (which saves what is on screen then) and "Dismiss" (`NoAccess`, announced, only for the role refusal); it clears
  on a later successful save or on dismissal, and nothing on the page is reset by it. One save runs at a time.
- **Unsaved changes** (pattern 7). While the name (trimmed), the query as it would be stored or the type differs from
  what was loaded or last saved, the header shows "Unsaved changes" and "Reset to saved", which puts the name, the view,
  the query and the type back. Both sides are compared after the same normalising, so opening a report and changing
  nothing shows no mark, whatever shape its stored query has; undoing a change by hand removes it. "Last saved" is what
  the `PUT` sent: a field changed while the save runs keeps the mark. Leaving the page with unsaved changes asks nothing.
- **Switching the view** clears the query; when the query holds a field, a filter or a sort, a dialog asks first
  ("Switch view", or Cancel, which keeps the view and the query).
- **Add to dashboard** (a saved report only): a labelled select of the dashboards and an "Add" button. Choosing in the
  select adds nothing (an arrow key on it sends no request); "Add" adds the stored report, one request at a time (while it
  runs, or waits for the sign-in service, the button reads "Adding…", is `aria-disabled` and a click does nothing), full
  width for a table or a number and half otherwise, with a toast naming the dashboard (which says that unsaved changes are not in it). A failure
  is an `ErrorState` under the header with "Dismiss". When the list of dashboards cannot be read the control says so and
  offers "Try again".
- **Opening a saved report** shows a Skeleton while it is read; a failed read is an `ErrorState` with "Try again", a role
  refusal `NoAccess`, and a report that does not exist an empty state with a link to Reports, and no Save.
- **Focus** moves on when a control the person used goes away: after "Remove" to the row that takes its place (else the
  one before, else the Fields tab or "+ Add filter"), after "Stop waiting" to "Try again", after a retry of the result to
  the chosen tab, after "Dismiss" or "Reset to saved" to Save (the add error's "Dismiss" to the select). One case is not
  handled: "Stop waiting" that goes away because the answer arrived while focus was on it; focus then falls to the page
  body.

## A side panel or a dialog

- **A side panel** when the person is changing something and wants to see the effect: a tile's width or position, a
  chart's options, a filter. The page beside it keeps working, and each change can be seen as it is made.
- **Share** becomes a modal panel below 768 px because it covers the whole page. Tab and Shift+Tab stay in the panel.
  Escape closes it and returns focus to the opener. A nested confirmation handles Escape first.
- **A confirmation dialog** to confirm a step that is hard to undo or that reaches beyond this page: deleting, signing out of
  every session. It asks one question, names the consequence, and offers the safe answer first (focus starts on
  Cancel). The one exception is Explore's save dialog (D-2.0-d): naming a new report is the step before it exists, so
  there is no page yet to hold the field. It holds one field, focus starts in it, and Cancel stays the way out.
- **Neither** for a message: an error is an `ErrorState` where the failure happened, a finished action a toast.

## The four states

Every surface that loads something shows exactly one of these while it is not showing its content:

- **Loading** is a `Skeleton` in the shape of what is coming. A thin bar may run along the top of a card while new data
  replaces data already shown. Never a spinner with no end: the code that waits owns a limit and a way out (pattern 8).
- **Empty** is an `EmptyState` whose sentence says what to do next ("Choose Edit to add saved reports"), or, for a role
  that cannot add anything, simply that there is nothing yet.
- **Error** is an `ErrorState`: what failed ("The dashboards could not be loaded"), the error's own text, and "Try
  again", which repeats the request that failed.
- **No access** is `NoAccess`, only for the causes R5 names.

### Errors and their reference

A failed Cube call shows a reference: the id the client created for that call (`newRequestId()` in
`components/useCubeQuery.js`, 32 hex characters) and passed to the Cube client as `baseRequestId`. The Cube client
sends it as `x-request-id`; the platform keeps a caller's id that matches `^[\w-]{1,64}$` as the end of the id it mints
(`platform/src/cubeProxy.ts`), and the query-log hook records that id. So the reference is the end of at most one
`query_log.request_id`, and an administrator finds the failed query with it. It matches no row when the call never
reached Cube or its record was not written: a network failure, a refusal by the proxy itself (401, 403, 502, 503), or a
dropped log batch. `/api` errors carry no reference.

## Colour tokens

`web/client/src/tokens.js` is the single source. `styles.css` keeps CSS variables (the parts and pages style themselves
with `var(--…)`), and its three blocks, the light `:root` and the two dark blocks (the `prefers-color-scheme` media query
and `data-theme="dark"`), must hold exactly the values of `tokens.js`; `tests/web/contrast.test.mjs` fails otherwise.
`theme.js` takes the chart colours from `tokens.js` too.

| Role | CSS variable | Light | Dark | For |
|---|---|---|---|---|
| `page` | `--page` | `#f9f9f9` | `#0b0b0b` | The page behind everything |
| `surface` | `--surface` | `#ffffff` | `#191919` | Cards, bars, lists |
| `raised` | `--raised` | `#ffffff` | `#222222` | Menus, panels and dialogs above the page |
| `code` | `--code` | `#f3f3f3` | `#222222` | Code blocks |
| `wash` | `--wash` | `rgba(35, 112, 205, 0.08)` | `rgba(51, 140, 237, 0.14)` | The tint under a selected item, a badge and a hovered button |
| `border` | `--border` | `rgba(11, 11, 11, 0.10)` | `rgba(255, 255, 255, 0.10)` | The outline of cards and lists, never of a control |
| `divider` | `--hairline` | `#e7e7e7` | `#303030` | Lines between rows |
| `control-border` | `--control-border` | `#8a8a8a` | `#757575` | The outline of inputs, selects, buttons and control groups |
| `text` | `--ink` | `#191919` | `#efefef` | Text |
| `muted` | `--ink-2` | `#666666` | `#9c9c9c` | Secondary text |
| `accent` | `--accent` | `#2168be` | `#4b9aef` | Links, the primary button, the selected state |
| `accent-ink` | `--accent-ink` | `#ffffff` | `#0b0b0b` | Text on an accent fill |
| `danger` | `--danger` | `#c42f30` | `#ed7071` | Errors and destructive actions |
| `danger-ink` | `--danger-ink` | `#ffffff` | `#0b0b0b` | Text on a danger fill |
| `warning` | `--warning` | `#8f5b00` | `#e0a43a` | Warnings |
| `success` | `--success` | `#1b7a2b` | `#53c556` | Success |
| `focus` | `--focus` | `#2168be` | `#4b9aef` | The focus ring |
| `backdrop` | `--backdrop` | `rgba(0, 0, 0, 0.35)` | `rgba(0, 0, 0, 0.35)` | The shade behind a modal dialog |

The older variables kept their names (`--ink`, `--ink-2`, `--hairline`); new variables are named after their role.
The scale is the same in both themes and is declared once, in the light `:root` block: spacing `--space-1` to
`--space-6` (4, 8, 12, 16, 24, 32 px), type sizes `--text-xs` to `--text-xl` (11, 12, 14, 17, 22 px), radii
`--radius-s`, `-m`, `-l` and `-full` (6, 8, 10, 999 px) and the shadow `--shadow-pop`.

### Contrast

The test measures WCAG 2 contrast in both themes. Alpha colours (`border`, `wash`) are composited over the fill below
before measuring. The pairs:

- each text role (`text`, `muted`, `accent`, `danger`, `warning`, `success`) on each fill (`page`, `surface`, `raised`,
  `code`), at 4.5:1;
- the text that can sit on the wash (`text` and `muted` in a badge or a selected item, `accent` and `danger` on a
  hovered button, whose hover fill is the wash) on `wash` composited over each fill, at 4.5:1;
- each ink on its fill (`accent-ink` on `accent`, `danger-ink` on `danger`), at 4.5:1;
- `focus` and `control-border` on each fill, at 3:1, and `border` or `divider` too wherever a rule of `styles.css`
  outlines a control with them (none does).

It also fails when a role is missing or renamed in `tokens.js`, when a variable is missing, renamed, extra or different
in one of the three blocks, or when the two dark blocks differ. It reads every rule of `styles.css`, not only the first
match: each of the three blocks must stand there exactly once, no other rule may use a block's selector, and no other
rule may declare a token variable (a later redefinition fails). No declaration of `styles.css` writes a colour other
than through a token variable: a hex colour, a colour function (`rgb()`, `rgba()`, `hsl()` and the like), one of the 148
named colours or a system colour (`Canvas`, `ButtonFace` and the others of CSS Color 4, current and deprecated) in the
value of any declaration fails, except in the token variables (`--…`) of the three blocks; so an ordinary declaration
inside a token block (`:root { background: #fff; }`) fails too. The keywords `transparent` and `currentColor` are not
palette colours and stay allowed, and a quoted string is not read for names (`content: "Red"` is text). The dialog's
backdrop is the `backdrop` token for that reason. The checks read ordinary rules, enter only the group at-rules
`@media`, `@supports`, `@container` and `@keyframes`, and split declarations on `;`, so the sheet may hold nothing they
cannot read: a nested rule (CSS nesting), any other at-rule (a statement such as `@import`, `@layer a, b;` or
`@charset`, and one that holds declarations itself, such as `@font-face`, `@property` or `@page`), a `;` in a rule's
selector (where a statement at-rule lands when a rule follows it), text after the last rule, and a `;` inside a quoted
string or a `url()` all fail. Their scope is `styles.css`: colours in the client's scripts (the chart palette in `tokens.js`, an inline
`style`) are not read by them. Its negative cases run the same checks on broken input and expect them to fail, among
them the committed fixture `tests/web/fixtures/pale-muted.json` (a pale muted text).

Package 1 changed only what the test required: the light `accent` (and `focus`) from `#2370cd` to `#226cc6` (it was
4.43:1 on `code`), the dark `accent-ink` from `#ffffff` to `#0b0b0b` (white on `#338ced` was 3.43:1), and control
outlines from `border` (about 1.2:1) to the new `control-border`, so every input, select and button outline is darker
than before. Its fix round added the hovered button to the pairs (accent and danger text on the wash), which the
earlier values failed (dark danger on a hovered menu item 4.08:1, dark accent on the wash over `raised` 3.86:1, light
accent on the wash over `code` 4.26:1). So the light `accent` (and `focus`) became `#2168be`, the dark `accent` (and
`focus`) `#4b9aef` and the dark `danger` `#ed7071`: the same hues, a step darker in light and lighter in dark.

## Wording

- **Sentence case** for every label, heading and button: "Sign out everywhere", not "Sign Out Everywhere".
- **Buttons are verbs** that say what happens: "Save", "Delete dashboard", "Try again". A confirmation's button repeats
  the action ("Yes, sign out everywhere"), never just "OK".
- **Say what failed, then what to do.** "The dashboards could not be loaded", then the error's own text, then "Try
  again". No blame, no exclamation marks, no codes without words.
- **Empty states say what to do next** when the person can do something ("Build one in Explore").
- **Progress labels end with an ellipsis** ("Signing out…", "Loading…"), and so do options that open more input
  ("Custom…", "Add saved report…").
- **The same name everywhere** for one thing: the page names a thing the way the navigation does (R6).
- **English only for now**, and every text of a part in its `strings` object (R4).

## Changing a token or adding a part

1. Change the value in `tokens.js` and in all three blocks of `styles.css`, or add the variable to all of them.
2. Run `node --test 'tests/web/*.test.mjs'` (CI's `static` job runs it). A pair below its ratio fails; fix the value,
   not the test.
3. A new part goes in `web/client/src/ui/`, with its texts in a `strings` object and its own entry in the table above.
   An icon-only control takes its name through `IconButton` (or calls `requireLabel` itself); an icon-only menu
   trigger through `Menu`'s `triggerLabel`.
4. Prove it in the browser per R1 and R2, in light and dark.
