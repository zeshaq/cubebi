# Query history

Developers and Admins can open **Query history** (`#/queries`) to investigate slow requests and failed queries.
This requires `query-log.read`. It covers queries across users, including queries from content outside your folders.

## Find a query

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

Select **Details** to see the recorded query, generated SQL and any error. To revisit an entry by its log number,
open `#/queries/123` with the corresponding number. **All queries** returns to the list.

A dash means the value was unavailable. Zero queue wait and a known cache miss are displayed separately from unknowns.
Cache hit describes whether the result came from cache. A pre-aggregation can be used independently of a cache hit.
The username comes from the latest recorded sign-in and can change after a query runs.

Logging is best effort. A missing row alone cannot establish whether a query ran. Very large or deeply nested queries
can be replaced by a summary and long SQL or errors can be truncated. See [Query-log events](/reference/configuration#query-log-events)
and the [HTTP API](/reference/http-api#query-log).

Treat these details as sensitive. Filter values, SQL literals and error messages can contain private data.
Review and redact any text or screenshots before sharing them.
