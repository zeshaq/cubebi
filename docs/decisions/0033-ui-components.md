# ADR 0033: Our own interface parts on plain React and CSS variables

**Status:** Accepted; its exception to ADR 0019 accepted by the owner on 2026-12-17 (D-2.0-b) · **Date:** 2026-12-16 ·
**Applies from:** epic 2.0, package 1 (task 2.0.1) · **Amends:** [ADR 0019](/decisions/0019-typescript-for-new-code)
(the client's new modules)

## Context

Until epic 2.0 every page of the client built its own buttons, menus and states from plain elements and a shared
style sheet. Phase 2 adds a navigation rail, a page header, dashboard edit modes, side panels and a three-column
Explore, and Phase 1's client work adds admin pages: without shared parts each page would solve focus, Escape, empty
and error states and contrast again, differently.

The client is small: React, the Cube client and ECharts, built with Vite into the proxy image
([ADR 0005](/decisions/0005-web-stack), [ADR 0021](/decisions/0021-caddy-single-entry)). Every package added to it is
supply chain for a page that holds a person's session, and the repository is public. Accessibility (focus, names,
contrast) has to be provable in this repository's own tests and browser checks.

## Decision

**A small set of our own parts** in `web/client/src/ui/`, on plain React and CSS variables, with no UI library, no
icon package and no web font: Button, IconButton, Menu, Tooltip, SidePanel, Dialog, Toast, Tabs, SegmentedControl,
Field, Badge, and the four states Skeleton, EmptyState, ErrorState and NoAccess. Icons are inline SVG drawn for the
project (`ui/icons.jsx`). `web/package.json` and `web/package-lock.json` do not change.

**Tokens in one module.** `web/client/src/tokens.js`, with no imports, holds the colour roles for light and dark, the
spacing scale, type sizes, radii and shadows, and the chart colours. `styles.css` keeps CSS variables, and a test proves
its three blocks equal the module.

**Accessibility is tested, not hoped for.** `tests/web/contrast.test.mjs` checks every text, ink, focus and control
outline pair in both themes, text on the wash included, compositing alpha colours over their fill, with negative cases
that must fail; CI's `static` job runs it. `requireLabel` (`ui/a11y.js`) throws in every build when an icon-only button
or an icon-only menu trigger has no name; that is safe because every label is a fixed string from its module's `strings`
object. Keyboard behaviour and focus return are checked in a headless browser on a copy, as scripted pass or fail lines.

The rules for using the parts are in the [interface patterns](/design/ui-patterns) guide.

## Consequences

- No new dependency and no new supply chain: the parts are a few hundred lines this repository owns and reviews.
- The look is CubeBI's own, defined by the tokens, and stays consistent across pages as they move to the parts.
- Contrast is enforced in CI: a colour change that breaks a pair fails the build. Meeting it changed four things in
  package 1: the light and dark accent, the dark accent's text, the dark danger (both colours for text on a hovered
  button, whose fill is the wash) and every control outline (now `control-border`, 3:1). Outside the token blocks the
  style sheet's declarations write no colour except through a token variable (no hex colour, colour function, named
  or system colour; a nested rule, which the check could not read, fails too).
- We carry the work a library would do: each part's keyboard handling and ARIA roles are ours to get right and to
  test. The parts stay small and few for that reason; a part is added only when a page needs it.
- **An exception to [ADR 0019](/decisions/0019-typescript-for-new-code), accepted by the owner on 2026-12-17 (D-2.0-b in
  the [plan](https://github.com/zeshaq/cubebi/blob/main/docs/plans/2.0-ui-foundations.md)).** That record makes new
  client modules TypeScript, with a type-check for the client from the first one. The parts, `tokens.js` and
  `ui/a11y.js` are JavaScript and JSX instead: the type-check would need the `typescript` package in `web/`, which the
  plan's rule of no new dependency (R3) rules out, and the tests load `tokens.js` and `ui/a11y.js` with Node as they
  are, with no build step. They are converted with the rest of the client when it gets its type-check, as ADR 0019
  already plans for the existing files.

## Alternatives considered

- **A component library.** Ready parts with tested keyboard handling, but a large dependency tree in a public
  repository's client, a look that is the library's until restyled, and accessibility we would trust rather than prove.
- **Headless primitives from a package** (behaviour only, our styles). Less weight than a full library, but still new
  dependencies for a handful of parts whose behaviour fits in a few dozen lines each.
- **No shared parts, pages as before.** No work now, but every Phase 2 page would repeat focus, state and contrast
  decisions, and nothing would test them.
