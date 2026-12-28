# Query performance

Open **Monitor → Performance** as a Developer or Admin. Start with the last 24 hours. Switch to one hour to investigate a recent spike or seven days to look for a recurring pattern. Refresh the page for a new snapshot.

When retention is shorter than the selected period, the page gives the available hours and start time.
Expired buckets have `available: false` and null counts in the API. A zero in a retained bucket means no activity was recorded.

## Read the numbers

| Measure | What it tells you |
|---|---|
| Queries | All recorded outcomes, including failures. Logging is best effort, so a gap can also mean no records arrived. |
| Errors | How many queries failed. Check volume alongside the count to tell whether more traffic explains the increase. |
| Median (p50) | The middle of the recorded durations. |
| p95 | The slow end of the distribution. A high p95 with a steady median points to a smaller group of slow requests. |
| Pre-aggregation rate | The share of successful queries served from a pre-aggregation. A failed request never raises the rate. |

Only measured, nonnegative durations enter the percentiles and the ten slowest results. Percentiles use linear interpolation. A missing duration is different from a measured zero. The rate is unavailable when no query succeeded.

## Investigate a spike

Each point starts a rolling interval. The hour view groups requests by minute, the day view by hour and the week view by 24-hour period. The intervals end at the snapshot time, so the week view can start partway through a calendar day.

Open a slow request to inspect it in [Query history](query-history). The performance summary leaves out identities, query text, filter values, generated SQL and error messages. The history page can show sensitive details. Check what is visible before sharing a screenshot.
