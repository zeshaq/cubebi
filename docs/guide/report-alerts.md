# Report alerts

Save a condition on one measure of a report. **Saved conditions are inactive.** CubeBI does not yet schedule checks, evaluate saved alerts or send notifications.

1. Open **Reports**. Choose the report or, if its name opens Explore, choose **View report**.
2. Expand **Alerts** below the chart or table. Choose a measure and a condition, then save.
3. Review or remove your saved conditions in the same panel. To change one, remove it and save the replacement.

Viewers can save alerts too. Your conditions are private, even on a shared report. Each person can save 20 alerts across reports they can open. Losing access frees capacity. Restoring access makes the old rules visible again, and you may need to remove some before adding more. An Admin using **View as** sees an empty list and must leave that mode to make changes. The audit log records the action and the report and alert IDs without the rule or measure.

## Choosing a condition

| Condition | Example with monthly revenue |
|---|---|
| Above or below | Above 10,000 or below 100. A missing value is never a zero. |
| Change | Rise, fall or move in either direction by at least 10% from the previous month. |
| Is unusual | Fall outside the typical range computed from at least eight earlier values. |

## Which reports qualify

Use a saved Cube query with at least one measure and no dimension splitting the result into groups. It may return one number or group one time field by hour, day, week, month, quarter or year. A report without a time grouping would compare successive checks. Semantic SQL, raw rows, multiple queries and comparison ranges are unsupported.

The condition applies to the saved report. Temporary chart filters do not change the definition. Deleting a report removes its alerts. If the report changes and no longer includes the measure, remove the old condition and choose an available measure.
