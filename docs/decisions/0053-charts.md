# ADR 0053: Charts: one file per type, options in `viz`, one value axis

**Status:** Accepted · **Date:** 2026-12-22 · **Applies from:** epic 2.6 (package 1 of its chart plan, first part of task 2.6.1) ·
**Amends:** [ADR 0005](/decisions/0005-web-stack), "Series colours are assigned by sorted series name"

## Context

One file, `Chart.jsx`, held the list of the chart types, the drawing of six of them in one function, the table and the number
view. Epic 2.6 adds four types, options for the existing ones and a suggestion of the fitting type, by several packages at the
same time. Each of them would have changed that file.

What a chart shows was also decided without rules that a new type could follow: which value is a zero and which is missing,
how many series are drawn, and what a person sees when a chart cannot be drawn. An unknown type was drawn as a line.

Three facts limit the choice:

- A report's settings are already stored as `reports.viz` (`jsonb`), always with a `type`. There is no version of the shape.
- The Cube client puts 0 where a value is missing: `row[measure] ?? fillWithValue ?? 0`. A measure that an access policy masks
  arrives as `null` and is drawn as 0.
- The web tests run without installed packages, so what they are to test may import none.

## Decision

- **One file per type** in `web/client/src/components/charts/types/`: a plain object without a package import. It says what the
  type needs (`problem`), and either draws (`build`, an ECharts option) or names a view of React (`view`). Vite finds the files
  with `import.meta.glob`; nothing is registered by hand. A registry refuses a file that breaks the contract. The contract is on
  [Charts](/reference/charts/).
- **One place decides what a chart shows,** `whatToDraw`: a sentence, a view or a drawing. `Chart.jsx` shows its answer. A type
  that answers none of them is an error that names the type. An unknown type is shown as a table.
- **Options are stored in `viz.options`,** beside `viz.type`: no migration, no new column. Everything in them is optional,
  and a report without them looks as before. Changing the type keeps every option; a type ignores what it does not use.
  Two readers guard them: the platform refuses a wrong shape when a report is saved, and the client drops what it cannot use when
  it draws, because older and newer rows exist.
- **Only what the author changed is stored.** Of the series, those that were renamed, never all that are on screen: a series is
  named by a value of the author's data, which a reader with narrower access could then read in the report.
- **One value axis, never two.** A new type does not draw measures of different units together; it says so and names the way out.
  A scatter has two axes, because each is its own direction.
- **Colour follows the thing, not its place.** Series take their colours by sorted name, as ADR 0005 says. The amendment: a series that
  the author renamed keeps the colour it had, whatever a filter does; the others take the free colours by name.
- **A missing value is not zero.** `pivotRows` gives a number or `null` for each place and says which `null` Cube sent. A `null` that Cube
  sent stays one. An absent row is no value either, except on a grouped time axis for a measure that adds up (`adds: true` in its
  annotation): there it is 0. Every new type reads its rows there; the first types move to it with package 8 of the plan.
- **Limits with a note:** eight series, never a ninth colour. Every chart keeps its table.
- **A drawing has the role `img` and a name** with its type, the titles of the model and counts, never a value of the data.

**Not built yet** (state of package 1, 2026-12-22): the platform's check of `viz.options` comes with package 2 of the plan. That the client
drops what it cannot use, and that a renamed series keeps its colour, come with package 8. In this state no page passes options to a
chart, no series can be renamed, and all colours go by sorted name.

## Consequences

- A new type is one new file. Two packages that each add one do not meet.
- `registry.js` runs in Vite only. The tests read the folder themselves and give what they find to the same rules, and a check
  outside CI (`tests/web/render.check.mjs`) renders components through Vite.
- A file that breaks the contract stops the whole client when it loads. The test in CI finds it before.
- A report whose stored type is none of the known ones turns from a line chart into a table.
- The answers of the first eight types are recorded (`tests/web/fixtures/charts/`), so a change of a drawing is seen in the tests
  and has to be made in the record too.
- For a time the table and a chart can disagree about a missing value: tables, charts and number tiles are corrected one after the
  other, the tables first.
- The order in which series are drawn cannot be stored in this format without storing all of them. It stays open under task 2.6.2.

## Alternatives considered

- **A list of the types by hand.** Every package would edit that one file, and a type that is written but not listed goes unnoticed.
- **A generic ECharts option, stored as it is.** It could do everything at once, but a report would then depend on the version of a
  library, no platform check could say what is allowed, tooltips are HTML, and a stored option could bring its own.
- **A column of its own for the options.** A migration, and two places that together say how a report looks, for no reader that needs
  them apart.
- **A second value axis for measures of different units.** Two scales invent a relation: where the lines cross depends on the scales alone.
- **Vega-Lite in place of ECharts.** ADR 0005 keeps it for charts written by the AI agent, should that need come. The registry does not
  stand in its way: a type may name a view of React.
