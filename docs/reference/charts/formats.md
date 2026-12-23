# Number formats

Set the measure's `format` and optional `currency` in the Cube model. Tables, number tiles, axes and tooltips
use the same English (US) conventions. For example, a measure in euros can use this definition.

```yaml
measures:
  - name: revenue
    type: sum
    sql: "{CUBE}.quantity * {CUBE}.unit_price"
    format: currency
    currency: EUR
```

## Examples

| Model format | Value | Shown |
|---|---:|---:|
| No format, or `number` | 1234.567 | 1,234.57 |
| `number_0` | 1234.4 | 1,234 |
| `percent` | 12.34 | 12.3% |
| `percent_1` | 0.1234 | 12.3% |
| `currency` without a code | 99.99 | $99.99 |
| `currency` with EUR | 100.75 | €101 |
| `currency` with JPY | 50.6 | ¥51 |
| `currency` with KWD | 1.234 | KWD 1.234 |
| `currency_2` with EUR | 1234.567 | €1,234.57 |
| `abbr` | 1280000 | 1.3M |
| `accounting` | −1234.567 | (1,234.57) |

**Check the percentage scale before changing the format.** The sample model returns percentages on a 0–100
scale and uses `percent`. A named format such as `percent_1` or a specifier ending in `%` multiplies the
value by 100. Use those for fractions on a 0–1 scale. Changing only the format can introduce a factor of 100.

For `currency`, choose an upper-case ISO 4217 code. Amounts below 100 use the currency's minor units.
Larger amounts round to whole units. Compact displays can abbreviate values from 10,000.
The sample model and Semantic SQL results provide no currency code, so amounts default to US dollars.
An invalid code such as `??` displays beside the plain number. Formatting never converts currencies.

## Custom formats and limits

For numeric measures, CubeBI reads the d3 specifiers `f`, `%`, `s`, `d` and `e`. A specifier can include
a sign (`+`, `-`, space or `(`), `$` for the currency symbol, a comma for grouping, precision such as `.2`,
and `~` to trim trailing zeroes. For example, `$,.2~f` shows up to two decimal places.

Unsupported numeric specifiers and per-row SQL formats fall back to plain numbers. Model-defined time
formats, links and images are outside this formatter. Missing and masked measures display as a dash.
CSV preserves unformatted numbers and leaves nulls empty.
