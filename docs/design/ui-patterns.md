# Interface patterns

**Status:** accepted with epic 2.0, package 1 (task 2.0.1) · [ADR 0033](/decisions/0033-ui-components)

How CubeBI's client is put together: the patterns every page follows, the shared parts that carry them, the colour
tokens and the contrast they must keep, and how to word what the interface says. The parts live in
`web/client/src/ui/`, the tokens in `web/client/src/tokens.js`. CubeBI keeps its own look: these rules describe
behaviour, and the look is the one defined by the tokens below.

## The eight patterns

1. **One left navigation rail**, grouped by task: "Look" (Dashboards, Charts) and "Build" (Explore, Data model). A
   "Manage" group appears only when the admin pages exist. Account and theme sit at its foot. The rail collapses to
   icons. *(`ui/Shell.jsx`, since task 2.0.2; see [The shell](#the-shell).)*
2. **One page-header shape:** a breadcrumb, then the title, then the page's actions on the right in a fixed order: the
   primary action (Edit or Save), Share (when it exists), then a "more" menu. *(`ui/PageHeader.jsx`, since task
   2.0.2.)*
3. **View and change are separate modes.** Editing opens settings in a **side panel**, not a modal, so the page stays
   visible. Dialogs are only for confirmations. *(The dashboard, since task 2.0.3: Edit and Done in its header, a tile's
   settings in a side panel, the delete confirmed in a dialog; see [The dashboard](#the-dashboard).)*
4. **Every tile has the same chrome:** a title, then on hover or focus a small action row with freshness and a
   table/chart toggle. The title is the link that opens the chart, so the row has no second "open" control, and a
   "more" menu joins the row with its first item (decision D-2.0-c of the 2.0 plan). *(Task 2.0.3.)*
5. **Every surface has four designed states:**
   - loading: a skeleton, never an endless spinner;
   - empty: says what to do next;
   - error: says what failed and offers a retry;
   - no access: today's role sentence.
6. **Explore is three columns:** fields (left), the result with tabs (middle), chart design (right). *(Task 2.0.4.)*
7. **A changed view is visible:** a view that differs from the saved one is marked, with "reset to saved". *(The
   dashboard's date range chosen by a Viewer, since task 2.0.3: a badge "Changed for this view" and "Reset to saved".)*
8. **Robustness:**
   - every wait has a limit and a way out;
   - no scroll bars inside small cards;
   - a modified state is always visible;
   - an action changes only what the person chose to change.

## Rules for every interface change

- **R1, browser runs.** Headless Chrome runs only against the builder's slot's copy, never the live address, with its
  profile, home, XDG folders and temporary folder in the slot's scratch folder (rule 11 of the 1.3 plan, with its
  check that nothing new appears in the real home). Demo users sign in with the copy's own values, passed by file and
  never printed.
- **R2, scripted assertions.** Every keyboard, state and layout check is a script that prints one pass or fail line:
  at least the Tab order as a list of accessible names, the focused element after Escape, no console error, and no
  horizontal overflow at 390 px. Screenshots in light and dark are looked at as well, never instead.
- **R3, no new dependency.** `web/package.json` and `web/package-lock.json` stay as they are. Icons are CubeBI's own
  inline SVG (`ui/icons.jsx`): no icon package, font or fetched file.
- **R4, strings.** A part keeps its texts in one `strings` object at the top of its module, never inline in markup, so
  that they can be extracted later (English only for now, decision O7).
- **R5, no access and errors.** `NoAccess` appears only for the response body `Not allowed for your role` and for the
  two client-side gates (Explore without `content.write`, the data model without `cube.sql`), with today's sentence.
  Every other refusal is an `ErrorState`, a CSRF refusal (also a 403) included. An `ErrorState` shows a reference only
  for a failed Cube call (see [Errors and their reference](#errors-and-their-reference)); never for an `/api` error.
- **R6, labels unchanged.** "Charts" stays "Charts" until task 1.6.1 renames it, and every role sees exactly the items
  it sees today.

## The parts

| Part | Module | Use it for | Keyboard and focus |
|---|---|---|---|
| Button | `ui/Button.jsx` | Every action button; with `href`, a link that looks like a button (navigation only). Variants: default, `primary`, `danger`, `link`, `link-danger`. `type="button"` unless told otherwise | Native button |
| IconButton | `ui/IconButton.jsx` | A button that shows only an icon. Its `label` is required: `requireLabel` (`ui/a11y.js`) throws in every build when it is missing. The label is also its native tooltip | Native button |
| Menu | `ui/Menu.jsx` | A short list of actions behind a button (the account menu, and a page header's "more" menu: Explore's "Save as new"). Anything that is not an action (a heading, a status line) sits beside the menu, not in it. A trigger that is not plain text (an icon) needs `triggerLabel`, checked like an IconButton's name | Enter, Space or ArrowDown opens on the first item, ArrowUp on the last; arrows, Home and End move; Escape closes and returns focus to the button; Tab closes and moves on |
| Tooltip | `ui/Tooltip.jsx` | A short description beside a control, on hover or focus. It adds to the control's name, never replaces it. With `describes={false}` it only shows a name that is already the control's (the collapsed rail's items) and is hidden from assistive technology, so the name is not read twice | Shown on focus; Escape hides it |
| SidePanel | `ui/SidePanel.jsx` | Settings while the page stays in view (pattern 3; the dashboard's tile settings). Not modal. `focusKey` names what it shows: when it changes while the panel is open (another tile's Settings), the panel counts as opened again for the new thing | Takes focus (its close button) when it opens, and again when `focusKey` changes; Escape or its close button closes it and returns focus to the control that last opened it |
| Dialog | `ui/Dialog.jsx` | A confirmation, and nothing else: "Sign out everywhere?", "Delete this?" | Modal; opens on Cancel; Escape cancels; closing returns focus to the opener. While the confirmed action runs it stays open, also when the browser closes it by itself, so its outcome is shown in it. The modal makes the page behind it inert (the sign-in service banner included), so an action that can wait without an end is not left busy for that wait: the dialog offers the way out itself (the account menu's "Sign out everywhere": "Try again", and Cancel, which drops the waiting request). With `cancelable`, Cancel and Escape still work while it is busy, for an action not yet sent that can still be dropped (the dashboard's delete waiting for the saves before it). `onCancel` may be called twice for one close (a cancel event the browser does not let it stop, then its own check of the close), so a caller's handler must be safe to call twice. It is rendered into the page's body (a portal), so a hidden container (the closed navigation overlay) never hides an open dialog |
| Shell | `ui/Shell.jsx` | The app around every page of a signed-in person: the navigation rail (pattern 1) with the account menu and the theme at its foot, and the page beside it. See [The shell](#the-shell) | The rail's links in order, then the theme, the account menu and the collapse button. Narrow screens: the menu button opens an overlay that holds focus; Escape, its close button or an item closes it and returns focus to the menu button |
| PageHeader | `ui/PageHeader.jsx` | The top of every page (pattern 2): `crumbs` (the pages above, as links), the title (or `heading`, an editable name in its place), then `controls` (what changes the view, such as a date range), `primary`, `share` and `more` (the items of a "more" menu, behind an icon button named "More actions") in that order | Native links and buttons; the "more" menu is a Menu |
| Toast | `ui/Toast.jsx` | A note that an action finished. It leaves by itself (6 seconds) and can be dismissed. A failure is never only a toast. Give each toast a new `id`: two toasts with the same text in a row ("Moved", "Moved") are then two, each announced and each given its full time | Announced politely (a new node in the live region per toast); its dismiss button is an IconButton |
| Tabs | `ui/Tabs.jsx` | Views of one result (Data, Generated SQL, Query JSON) | Only the chosen tab is in the Tab order; arrows, Home and End move and choose |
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

- **Items and groups.** "Look": Dashboards, Charts. "Build": Explore, Data model. The permission rules are the ones the
  top bar had, unchanged (`NAV` in `Shell.jsx`): Explore needs `content.write`, the Data model page `cube.sql`; a group
  with no item for the role is left out (a Viewer sees only "Look"). The current page's item is marked
  (`aria-current="page"`); a chart's read-only view marks Charts. The routes did not change, so every saved link works.
- **Foot.** The theme (a select; in the collapsed rail an icon button named for the current theme, "Theme: system",
  that moves to the next), the account menu (the person's name; collapsed, an icon named "Account"), and on wide screens
  the button that collapses the rail ("Collapse navigation" / "Expand navigation", with `aria-expanded`).
- **Collapsed** (wide screens): icons only. Each item keeps its name (the label stays in the markup, visually hidden)
  and shows it as a Tooltip on hover or focus. The choice is kept in `localStorage` (`cubebi-rail`).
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

## The dashboard

`pages/Dashboard.jsx`, since task 2.0.3; its pure parts (what a change sends, "nothing changed", where focus goes, and
the rules for errors, retries, the text fields and the delete dialog's Cancel) are in `components/dashboardChanges.js`
and tested in `tests/web/dashboard-changes.test.mjs`.

- **View mode.** The header holds the date range (in both modes; it is not repeated in the edit toolbar) and, with
  `content.write`, Edit. Each tile shows its title, the link that opens the chart (Explore for a writer, the read-only
  chart view otherwise), and below it the action row: the freshness and, for a chart that is not a table or a number,
  "Show table" / "Show chart". The row shows on hover and on focus within the tile, and always where the device has no
  hover (`@media (hover: none)`). It is hidden by opacity only, never `display: none`, so it keeps its place and its
  controls stay in the Tab order.
- **A Viewer's date range** applies to this view only and saves nothing (plan 1.5). A choice that differs from the saved
  range is marked (pattern 7): a badge "Changed for this view" and "Reset to saved". Choosing the saved value again
  removes the mark too.
- **Edit mode.** The header: the editable name, the date range, Done, and "More actions" with "Delete dashboard"
  (confirmed in a Dialog). The toolbar: the description, "Add saved chart…" and "New chart". Each tile has a Settings
  button, always visible in edit mode, that opens one side panel named for its tile: the width (half or full), "Move
  earlier", "Move later" and "Remove" (the saved chart is kept). Another tile's Settings changes the panel's tile and
  moves focus into it. Closing returns focus to that tile's Settings; after Remove focus goes to the next tile's
  Settings, else the previous one's, else "Add saved chart…". A move at the end of the list is `aria-disabled` (not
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
  header and names its chart ("The width of “Revenue” could not be saved"); it moves back into the panel when that
  tile's Settings is opened. A failure that arrives is scrolled into view if it is not, and is announced (an
  `ErrorState` is an alert). Below 768 px the open panel takes the whole width and covers the page, so an error placed
  under the header while it is open (another tile's, or the name's) is behind the panel then; it stays, and is seen once
  the panel is closed. The page keeps one error per thing that failed, so two failures of different things (a
  tile's width and its move, two tiles, the name and the date range) both stay. The dashboard is read again first, so
  the page shows the saved state, and only then is "Try again" offered. It applies that one change again to the dashboard
  as it now is: the one field, or the one move from the tile's present place. It never resends an old request, which
  would undo a newer name, description, date range or order. It is queued once per error: while it waits or runs the
  button reads "Trying again…" and further clicks do nothing, so a double click adds a chart once and moves a tile one
  place. When its turn comes it goes ahead only if its error is still the one it was started from: a later successful
  change of the same thing, a newer failure of it, or "Dismiss" cancels it, and nothing is sent. So typing a newer name
  and then pressing "Try again" stores the newer name, never the failed one, and a newer failure stays shown. An add
  that was stored although its answer was lost shows up in that read, and the message says the chart may have been added
  after all. When the save worked but the reload after it failed, the message says so and "Try again" repeats only the
  reload; any later successful read of the dashboard clears it too. An error stays until its "Try again" succeeds, it is
  dismissed ("Dismiss"), or a later successful change of the same thing clears it (the same field; the same chart added;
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
  (a chart with no time dimension ignores the dashboard's range, and an access policy can leave no rows). A chart saved
  with no measure, dimension or granularity is never loaded, so its tile says "This chart has no fields yet" (with
  "Open it in Explore to choose some" for a writer) instead of a Skeleton. Only the dashboard's tile does this; Explore
  and the chart view keep theirs.

### Freshness

The action row says "Data refreshed" and a time, from the answer's `lastRefreshTime`, otherwise "Loaded" and the time the
answer arrived (the `<time>` element holds the full moment). The time is in the browser's time zone. Cube's value is the
oldest of the times its rollups were built and the time a cached answer was made: when Cube last read the data, not when
the data in the source last changed.

### Stopping a wait

A tile that has no answer after 30 seconds shows "Still working…" with **Stop waiting** (every wait has a limit and a
way out). Stopping ends the browser's requests for that tile and shows its empty state with "Try again", saying that the
query may still be running on the server: a real cancel on the server is task 2.7.6. A stopped or failed tile shows no
freshness: the line belongs to a result that is no longer shown. The Cube client asks again for as
long as Cube answers "Continue wait", so `useCubeQuery` gives every load an `AbortSignal` and aborts it on Stop waiting,
on a changed query and when the page goes away. An abort is never shown as an error and never reaches the console, and
the hook ignores whatever arrives after it stopped (an abort that lands while the answer is read comes back from the
Cube client as an empty answer). Explore and the chart view share the hook: they get the abort on a changed query and on
leaving, not the 30-second notice. A load that is waiting for the sign-in service when it is aborted stays counted in the
banner until its next retry (`api.js` keeps it; changing that is session code).

## A side panel or a dialog

- **A side panel** when the person is changing something and wants to see the effect: a tile's width or position, a
  chart's options, a filter. The page beside it keeps working, and each change can be seen as it is made.
- **A dialog** only to confirm a step that is hard to undo or that reaches beyond this page: deleting, signing out of
  every session. It asks one question, names the consequence, and offers the safe answer first (focus starts on
  Cancel).
- **Neither** for a message: an error is an `ErrorState` where the failure happened, a finished action a toast.

## The four states

Every surface that loads something shows exactly one of these while it is not showing its content:

- **Loading** is a `Skeleton` in the shape of what is coming. A thin bar may run along the top of a card while new data
  replaces data already shown. Never a spinner with no end: the code that waits owns a limit and a way out (pattern 8).
- **Empty** is an `EmptyState` whose sentence says what to do next ("Choose Edit to add saved charts"), or, for a role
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
  ("Custom…", "Add saved chart…").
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
