# Report alerts

Save a condition on one measure of a report, then check it by hand. Only you can see your checks. They run on demand and send no notifications.

1. Open **Reports**. Choose the report or, if its name opens Explore, choose **View report**.
2. Expand **Alerts** below the chart or table. Choose a measure and a condition, then save.
3. Choose **Check now** beside a saved condition to test it. Expand **Check history** beside that condition to review earlier checks. You can also remove saved conditions in this panel. To change one, remove it and save the replacement.

Viewers can save alerts too. Your conditions are private, even on a shared report. Each person can save 20 alerts across reports they can open. Losing access frees capacity. Restoring access makes the old rules visible again, and you may need to remove some before adding more. An Admin using **View as** sees an empty list and must leave that mode to make changes. The audit log records the action and the report and alert IDs without the rule or measure.

## Checking a saved condition

Each check runs the saved query with your current access. Temporary chart filters have no effect. The server records the time each check began. Your browser displays it in your local time zone.

- For reports grouped by time, CubeBI uses the last complete period in the report’s time zone. The result shows when that period started. For example, checking monthly sales in June compares May with April.
- For a single number, CubeBI uses the saved date range and compares the result with earlier readings. The first check establishes a baseline for changes.

**New match** means the condition just became true. Further matches show **Still matching** until a **Not matching** result resets the alert. **No data** leaves that state unchanged. Changes to the underlying query or data identity can start a new baseline.

For unusual values, the result shows the number of earlier values, the median and the median absolute deviation (MAD). For example, a median of 100 and MAD of 5 give a usual range of 85 to 115. A value of 115 is inside the range.

A match shows how far the value crossed the threshold or usual range. For example, a value of 135 on an **Above 120** rule is 15 above the threshold. If a 10% fall was required and the measure fell 12.5%, the change exceeded the target by 2.5 percentage points.

## Check history

Expand **Check history** to see up to 30 completed checks for one condition, newest first. You can see the latest outcome even when the history is collapsed. **No data** counts as a completed check. Failed requests add no entry.

The history shows times and outcomes only. Closing **Alerts** clears the detailed numbers from the panel. Reopening it loads your current conditions and history without running another check. Earlier installations start recording history at the next check and keep the existing comparison baseline.

You need current access to the report. If the saved query, your role, groups or country no longer match the previous check, its history stays hidden. The next successful check under changed settings starts a new history and baseline. Removing a condition deletes its history.

## Choosing a condition

| Condition | Example with monthly revenue |
|---|---|
| Above or below | Strictly above 10,000 or below 100. Equal to the line does not hold, and a missing value is never a zero. |
| Change | Rise, fall or move in either direction by at least 10% from the previous period (or the previous check, without a time grouping). |
| Is unusual | Outside median ± 3 × MAD of the earlier values, once at least eight earlier values are available. Grouped reports use up to the previous 30 periods; ungrouped reports use the last 30 valid readings. |

## Which reports qualify

Use a saved Cube query with at least one measure and no dimension splitting the result into groups. It may return one number or group one time field by hour, day, week, month, quarter or year. A report without a time grouping compares successive checks. Semantic SQL, raw rows, multiple queries and comparison ranges are unsupported.

The condition applies to the saved report. Temporary chart filters do not change the definition. Deleting a report removes its alerts. If the report changes and no longer includes the measure, remove the old condition and choose an available measure.

## Troubleshooting

| Result | Meaning | What to do |
|---|---|---|
| `no-rows` | No row for the last complete period, or no row at all. This is missing data, not zero. | Wait for the data to arrive, or check the source. Check again after the period has ended. |
| `not-a-number` | The value is missing, not a number, or masked under your access. | Check the measure and your access. |
| `no-previous` | A change has no usable previous period or previous check value. | Run a check again later, or use a report with a complete previous period. |
| `previous-zero` | The previous value was zero, so no percentage change exists. | Use an above/below condition, or wait for a non-zero previous value. |
| `too-few-values` | “Is unusual” is still learning: fewer than eight earlier values with a number. | Check again when eight earlier readings are available. |

If a check fails, retry it. If the report changed, refresh it and confirm the measure still qualifies before replacing the condition.
