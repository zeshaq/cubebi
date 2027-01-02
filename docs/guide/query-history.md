# Query history

Developers and Admins can open **Query history** (`#/queries`) to investigate slow requests and failed queries.
This requires `query-log.read`. It covers queries across users, including queries from content outside your folders.

## Find a query

On a phone, each entry shows the local time, status, duration, user and API. Open **Details** for queue
wait, cache hit and other recorded information. Open **Filters** to change the search. Applying a valid
search closes the filters and leaves the applied values visible above the results.

Choose **Apply** to see up to 100 matching records, newest first. All filters must match. **Refresh** repeats the
last search. **Reset** clears the filters. Narrow the time window to find an older record.

| Filter | How to use it |
|---|---|
| Username or subject | Enter the exact latest sign-in username or the user's subject ID. Use the subject when a name has changed or is unknown |
| API | Enter an exact API type such as `rest` or `sql`. Choose `missing` for records without an API type |
| Status | Choose `success` or `error` |
| Min and max duration | Enter whole milliseconds. Both bounds are inclusive. Either bound excludes requests with unknown duration |
| From and To | Use local time. A search from 09:00 to 10:00 includes 09:00 and ends just before 10:00 |

For example, to investigate failed requests lasting at least a second, set **Status** to `error` and
**Min duration (ms)** to `1000`.

## Inspect the details

Select **Details** to see the query summary and whether Cube supplied SQL or an error. To revisit an entry by its log number,
open `#/queries/123` with the corresponding number. **All queries** returns to the list.

A dash means the value was unavailable. Zero queue wait and a known cache miss are displayed separately from unknowns.
Cache hit describes whether the result came from cache. A pre-aggregation can be used independently of a cache hit.
The username comes from the latest recorded sign-in and can change after a query runs.

Logging is best effort. A missing row alone cannot establish whether a query ran. History normally covers
the last 30 days. The platform keeps selected member names and counts of filters and time dimensions.
It replaces SQL and error text with `[redacted]`. Earlier payloads show a legacy omission marker.
Usernames, request IDs and member names can still be sensitive. See [Query-log events](/reference/configuration#query-log-events)
and the [HTTP API](/reference/http-api#query-log).

## Usage

Admins can open **Monitor → Usage** (`#/usage`) for 7 or 30 UTC calendar days, including today so far.
The chart scales each activity row to its own peak. Use the daily table to compare actual counts.
Query errors, audit refusals and AI calls without a known price have separate counts. Known cost excludes
unpriced calls. Token totals include input, output and cache reads and writes. Shorter query retention
can leave partial days or zeros for queries while audit and AI activity remains visible. End **View as** first.
