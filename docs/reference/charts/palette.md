# Chart colours

The colours of the charts, what each is for, the rules they keep, and how to change one. The values are in `CHART` in
`web/client/src/tokens.js`, one set for the light theme and one for the dark. `tests/web/palette.test.mjs` checks them on
every run of CI. The colours of the rest of the client are in the
[UI patterns](../../design/ui-patterns.md#colour-tokens).

## Which colour does which work

| Name in `CHART` | For | Order |
|---|---|---|
| `series` | Telling categories apart: eight colours, never a ninth | Fixed. A chart takes the first ones it needs. Where any two marks can lie side by side (a scatter chart), only the first three |
| `ramp` | The size of a value: 13 steps of one blue | Lowest value to highest. The lowest is nearest the surface in both themes, so the dark ramp is the light one reversed |
| `steps` | Ordered stages, such as a funnel's: five steps of the same blue | First stage to last |
| `diverging` | Values below and above zero: red below, blue above, grey at zero | Lowest value to highest |
| `up`, `down` | A change written as text ("▲ 4.2%", "▼ 1.3%") | |
| `surface`, `ink`, `ink2`, `grid` | What the chart lies on, its texts and its grid lines | The colour roles of the client, not colours of their own. `down` is the role `danger` |
| `axis`, `spark` | Axis lines and the small line under a number | |

`ramp` and `diverging` are made for the heatmap, `steps` for the funnel (plan 2.6).

Colour is never the only sign. A chart with two or more series has a legend, a change has an arrow, and every chart drawn in the
series colours can be read as a table.

## The rules

A distance is the Euclidean distance of two colours in OKLab, times 100. "Colour-blind" is the smaller of the distances under
protanopia and deuteranopia, the two kinds in which red and green are confused. A ratio is the WCAG 2 contrast on the chart's
surface, `#ffffff` in the light theme and `#191919` in the dark.

| Colours | Rule |
|---|---|
| `series`, each beside the next | At least 8 apart colour-blind and 15 with normal vision |
| `series`, each by itself | OKLab lightness 0.43 to 0.78 (light theme) or 0.48 to 0.70 (dark), chroma at least 0.10, contrast at least 3:1 |
| The first three of `series`, every pair | The same two distances |
| `ramp` | Lightness in one direction, one hue |
| `steps` | Lightness in one direction, at least 0.06 from step to step, one hue, every step at least 2:1 |
| `diverging` | The two arms equal in lightness step by step (within 0.01), one hue in each arm, the two ends 8 and 15 apart, a middle with a chroma under 0.01 |
| `up`, `down` | At least 4.5:1, because they are text |

"One hue" means that the OKLab hue angles lie at most 10 degrees apart. A grey has no hue, so it fails that rule.

**Four exceptions.** In the light theme the orange (2.88:1), the first green (2.54:1), the yellow (2.05:1) and the pink (2.54:1)
are below 3:1. They are allowed by name, for the reason above: the table. A fifth fails the test.

How close the present colours come to the limits:

| | Light | Dark | Limit |
|---|---|---|---|
| Closest neighbours, colour-blind | 11.8 | 10.1 | 8 |
| Closest neighbours, normal vision | 20.5 | 21.1 | 15 |
| Closest pair of the first three, colour-blind | 12.6 | 12.8 | 8 |
| Closest pair of the first three, normal vision | 23.0 | 19.4 | 15 |

With the fourth colour, the closest pair falls to 12.4 with normal vision in the light theme and to 9.8 in the dark. That is why a scatter chart stops at three.

## Changing a colour

1. Try it. The command needs Node and nothing else, and reads no file:

   ```sh
   node tests/web/palette-rules.mjs "#257de0,#f47230,#00b894" --theme light
   ```

   It judges the colours as series in the order given. `--pairs all` compares every pair and not only neighbours; `--steps`
   judges them as ordered steps. It ends with 0 when every rule holds, 1 when one fails (each named on a line with `FAIL`),
   and 2 when it could not judge, for example because a value is not written as `#rrggbb`.
2. Give the whole list, not only the new colour: a colour is judged beside its neighbours. The two themes are separate lists;
   change and try both.
3. Change `web/client/src/tokens.js` and run the test:

   ```sh
   node --test 'tests/web/*.test.mjs'
   ```

   `ramp` and `diverging` are judged by the test only. The test also holds the measured distances of the table above and the
   four exceptions with their ratios. When a new colour changes them on purpose, change them there and on this page.
4. Look at the charts in both themes. The rules find colours that are too close or too pale. They do not find ugly ones.

A colour is changed to meet the rules. The limits were set before the test was written; changing one is a decision of its
own, with a reason, not a way to make a colour pass.

## Where the formulas come from

`tests/web/palette-rules.mjs` holds the rules and the arithmetic, written from these sources:

- OKLab: Björn Ottosson, [A perceptual color space for image processing](https://bottosson.github.io/posts/oklab/).
- Colour blindness: Machado, Oliveira and Fernandes,
  [A Physiologically-based Model for Simulation of Color Vision Deficiency](https://www.inf.ufrgs.br/~oliveira/pubs_files/CVD_Simulation/CVD_Simulation.html),
  2009, the matrices for severity 1.0, which stand for a complete loss of one kind of cone. Many people see more than that.
- Contrast: [WCAG 2.2](https://www.w3.org/TR/WCAG22/#dfn-contrast-ratio).

Tritanopia, the rare loss in which blue and yellow are confused, is not checked.
