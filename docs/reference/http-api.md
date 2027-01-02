# HTTP API

This page describes the requests CubeBI's platform service answers: what to send, and what comes back. It was checked against commit
`be5d4a1`, with later updates for folders, API validation and content permissions (tasks 1.6.2, 1.1.14 and 1.6.3). If this page and the code differ, the code is right: `ROUTE_TABLE` in `platform/src/permissions.ts` holds every
route and the permission it needs, and the handlers are in `platform/src/routes/`.

**Ignore fields you do not know.** A later version may add a field to an answer.

The rules behind the formats are in the configuration reference: [sessions and CSRF](/reference/configuration#session-and-csrf-gate),
[roles and permissions](/reference/configuration#roles-and-permissions), [sign-in](/reference/configuration#sign-in). To change the API,
read the [developer guide](/guide/developer#add-a-route).

## What every call shares

### Address and session

The base address is `http://127.0.0.1:18450`, or the value of `CUBEBI_PUBLIC_URL` where it is set to another. Every path is
case-sensitive and has no slash at its end.

There is no API key. A caller signs in through the browser and then sends the session cookie, `cubebi_session` unless
`CUBEBI_COOKIE_PREFIX` changes its first part. Without a valid session every route here but the health check is 401. Two paths are for the browser
only and no client calls them for data: `GET /api/auth/login` sends it to the sign-in page, and `GET /api/auth/callback` is where it
comes back. `POST /internal/query-log` is for Cube only, inside the stack's network; the proxy never passes it on.

A one-use [browser approval](#portable-dashboard-files) lets the CLI submit a private dashboard copy on behalf of that live session. It sends a file-bound proof without cookies or browser headers.

### Requests that change something

Every cookie-authenticated request but `GET`, `HEAD` and `OPTIONS` needs these headers, a Cube query sent with `POST` too:

| Header | Value |
|---|---|
| `X-CSRF-Token` | The `csrfToken` of `/api/me`. It belongs to the session |
| `Origin` | Exactly the app's address. A browser sends it by itself |
| `Sec-Fetch-Site` | If it is sent, it must be `same-origin`. A browser sends it by itself |

From a script on one of the app's own pages:

```js
const me = await (await fetch('/api/me')).json();
const answer = await fetch('/api/reports', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': me.csrfToken },
  body: JSON.stringify({ name: 'Revenue by channel', query: { measures: ['sales.revenue'], dimensions: ['sales.channel'] } }),
});
```

### Bodies, ids and times

- **Bodies** are a JSON object with `Content-Type: application/json`, at most 1 MB. A body of another type is not read: it counts as `{}`. Unknown
  fields are ignored, except where a route below says otherwise.
- **Ids** are JSON numbers. The `id` of a row of the query log and of the audit log is a string, because it can grow larger than a
  JSON number holds exactly.
- **Times** are UTC, in the form `2026-12-22T10:00:00.000Z`. The one exception is the `report` inside a dashboard's tile:
  there a time has up to six digits after the second and an offset, such as `2026-12-22T10:00:00.123456+00:00`.
- **Lists** come whole. No list has pages. The two logs have a `limit`.
- **`HEAD`** works for every `GET` under `/api/` but the health check and the two sign-in paths: the same status and headers, no body.
- **`GET` again.** An answer to `GET` carries an `ETag`. Send it back in `If-None-Match`, and an answer that is still the same is 304 with no body.

### Errors

An error is a JSON object with one field, `error`. The texts below are fixed, unless the table says otherwise, so a program may compare them.
An error that Cube itself answers has Cube's own text and status.

```json
{ "error": "name is required" }
```

| Status | Text | When |
|---|---|---|
| 400 | `bad id` | An id in the path or the body is not a whole number from 1 to 2147483647. On the cancel route: the id has a character it may not have |
| 400 | `<field> is required` | The field is missing or empty |
| 400 | `<field> must be a string` | A name that is not text. A report's `description` that is not text, or is null |
| 400 | `<field> must not be null or empty` | A `viz` that is null or empty |
| 400 | `<field> must be null or a positive integer` | A `folder_id` or `parent_id` that is neither null nor a whole number from 1 to 2147483647. A number as text, such as `"7"`, is refused too |
| 400 | Other texts | Named with their route below |
| 400 | The JSON parser's own message | The body is not valid JSON, or not an object or a list. This text is not fixed |
| 401 | `Not signed in` | No session, or one that has ended |
| 403 | `Request refused` | A header of the table above is missing or wrong. The text does not say which |
| 403 | `Not allowed for your role` | The role does not hold the permission |
| 403 | `Host not allowed` | The request was sent to a host name the app does not expect. The proxy checks the name first, and answers the same |
| 404 | `Not found` | No such object, or no such path |
| 404 | `Referenced item not found` | A new tile names a dashboard or report that does not exist, or something is put in a folder that does not exist |
| 409 | Other texts | Only [folders](#folders) and [view as](#view-as) |
| 413 | The JSON parser's own message | The body is over 1 MB. This text is not fixed |
| 500 | `Internal error` | Something failed inside. The text never says what |
| 502 | `Cube is unreachable` | The platform got no answer from Cube |
| 503 | `Sign-in service unavailable` | The session could not be checked with the identity provider. Send the request again later |
| 503 | `Session store unavailable` | The session could not be read. Send the request again later |

The checks run in this order: host name, session, CSRF, permission, then the body. So a request without a session is 401, whatever its body holds.

### Permissions

A person has one role in effect. Each role holds everything the role before it holds.

| Lowest role | Permissions |
|---|---|
| Viewer | `signed-in`, `content.read`, `cube.query`, `cube.meta`, `cube.cancel` |
| Explorer | `content.write` |
| Developer | `cube.semantic-sql`, `cube.sql`, `cube.meta-extended`, `query-log.read` |
| Admin | `admin` |

For reports, dashboards and folders, the server also checks the person's effective access to the object. Reading needs `view`, editing needs `edit`, and deleting, moving or managing grants needs `full`. The role still caps access. A refusal is `403 {"error":"Not allowed for this content"}`. List responses omit items the person cannot view. See [Content permissions](#content-permissions).

## The signed-in person

| Request | Permission | Answer |
|---|---|---|
| `GET /api/me` | `signed-in` | 200 with the person |
| `POST /api/auth/logout` | `signed-in` | 200 `{}`. Ends this browser's session |
| `POST /api/auth/logout-everywhere` | `signed-in` | 200 `{}`. Ends every session of the person |

Neither sign-out needs a body.

| Field | Type | Meaning |
|---|---|---|
| `sub` | text | The person's id at the identity provider. Compare people by this, not by name |
| `username`, `displayName`, `email` | text | May be empty |
| `groups` | list of texts | The person's own groups |
| `roles` | list of texts | The person's own roles |
| `role` | text | The role requests are decided with now: `viewer`, `explorer`, `developer` or `admin` |
| `realRole` | text | The person's own role. It differs from `role` only while [view as](#view-as) is active |
| `permissions` | list of texts | What `role` holds, sorted |
| `viewAs` | object or null | The active context: `role`, `groups`, `country` |
| `csrfToken` | text | For `X-CSRF-Token` |

```json
{
  "sub": "00000000-0000-4000-8000-000000000001",
  "username": "ann",
  "displayName": "Ann Example",
  "email": "ann@example.com",
  "groups": ["finance"],
  "roles": ["explorer"],
  "role": "explorer",
  "realRole": "explorer",
  "permissions": ["content.read", "content.write", "cube.cancel", "cube.meta", "cube.query", "signed-in"],
  "viewAs": null,
  "csrfToken": "made-up-value"
}
```

## Reports

Developers and Admins can use `GET /api/reports?usage=1` for the catalogue. It returns accessible JSON reports with their IDs, names, queries and links to published dashboards the caller can open.

For [report alerts](/guide/report-alerts), use `GET /api/reports/:id/alerts` to list your conditions and eligible measures. POST to the same path with `{"measure":"sales.revenue","rule":{"kind":"level","is":"above","line":120}}` to save a condition (201). Delete your own condition with `DELETE /api/reports/:id/alerts/:alertId` (204). All three require view access. View-as sessions cannot write conditions.

Each listed condition and each successful check includes `checks`, an array of up to 30 completed checks, newest first. Each entry has only `checkedAt` (UTC), `answer` and `fired`. The list is empty for a new alert or when the current report query or data identity differs from the saved baseline. A failed request adds no entry. Listing alerts never runs a Cube query.

When the standalone worker supports daily checks, the list includes `schedulingEnabled: true`. Use `PUT /api/reports/:id/alerts/:alertId` with `{"schedule":{"every":"day","time":"09:00","timeZone":"Asia/Dhaka"}}` or `{"schedule":null}` to remove it. The response is `{schedule}`. A saved schedule also appears on its condition with `form`, `state`, `reason`, nullable `nextRunAt` and its own `checks` list. Daily `checkedAt` is the planned instant. Only the alert owner with current report access can write this schedule. There is no recipient parameter. A busy schedule returns 409. A paused schedule allows removal only. The owner can remove an idle schedule even with the overlay off.

Use `POST /api/reports/:id/alerts/:alertId/check` with `{}` to check your own condition. This requires report access and permission to query Cube outside view-as mode. Only eligible saved Cube queries qualify. Semantic SQL is unsupported.

The response includes `checkedAt`, `timeZone`, `answer` (`holds`, `holds-not` or `no-data`), `numbers`, a reason when data is missing and `fired`. Only a new match sets `fired` to true. The check updates the baseline without sending a message. The audit entry identifies the report and alert without recording the result values. If another check wins a concurrent update (409), refresh before retrying.

A report is a saved query and how to show it. Its query is of one of two kinds: `json`, a Cube query, or `sql`, a text in Semantic SQL
([Reports](/reference/configuration#reports)).

| Request | Permission | Answer |
|---|---|---|
| `GET /api/reports` | `content.read` | 200 with a list of reports, the last changed first |
| `GET /api/reports/:id` | `content.read` | 200 with the report, or 404 |
| `POST /api/reports` | `content.write` | 201 with the new report |
| `PUT /api/reports/:id` | `content.write` | 200 with the changed report, or 404. With `folder_id` alone it only moves the report ([Folders](#put-something-in-a-folder)) |
| `DELETE /api/reports/:id` | `content.write` | 204, also when there was no such report. Its tiles go from every dashboard |

To save a report of the kind `sql`, a person also needs `cube.semantic-sql`. Without it the answer is the 403 for roles. This is decided after the
body and the id have been checked.

**What to send**, for `POST` and `PUT`:

| Field | Type | Left out on `POST` | Left out on `PUT` |
|---|---|---|---|
| `name` | text, not empty | 400 | 400 |
| `query` | `json`: a Cube query, as an object. `sql`: an object containing nonblank `sql` (at most 8192 characters) and optional `params` | 400 | 400 |
| `query_kind` | `json` or `sql` | `json` | 400 |
| `viz` | an object: how to show the result. `type` is the kind of chart | `{"type":"table"}` | `{"type":"table"}`: the old value is lost |
| `description` | text; anything else is refused, null too | empty | empty: the old value is lost |
| `folder_id` | id of a [folder](#folders), or null for none | Not read on a `POST`: a new report is in no folder | The report stays in its folder |
| `everyone` | `view`, `edit`, `full` or null | null (private) | Not used on a save |

So a `PUT` sends the whole report, not only what changed; only its folder may be left out. The platform stores a `json` query and `viz` as they are and does not check that Cube accepts
them. A `PUT` is checked in this order: `folder_id`, the id, the other fields.

The 400 texts of a report, beside the shared ones:

- `query_kind is required` and `query_kind must be json or sql`
- `query of an sql report must be an object with sql and optional params`
- `query.sql must be a non-empty string`
- `query.sql must be at most 8192 characters`

SQL reports accept up to 20 parameters. For example, `{"sql":"SELECT channel, MEASURE(count) FROM orders_overview WHERE channel = :ch GROUP BY 1","params":[{"name":"ch","type":"string","label":"Channel","default":"Web"}]}`.
Each entry needs a unique name of up to 64 ASCII letters, digits or underscores, starting with a letter or
underscore. Types are `string`, `number`, `boolean` and `time` (ISO date or timestamp). Labels and typed
defaults are optional. For `POST /cubejs-api/v1/cubesql`, send the statement as `query` and each binding
as `{name, type, value}` in `params`. Values travel separately from SQL. The platform rejects nulls, duplicate
names, expression parameters and mismatched types with 400. The usual SQL permission check still applies.

**What comes back:**

| Field | Type | Meaning |
|---|---|---|
| `uid` | UUID | Stable reference for dashboard layout files |
| `id` | number | |
| `name`, `description` | text | |
| `query` | object | What was sent. The order of the fields inside may differ |
| `query_kind` | text | `json` or `sql` |
| `viz` | object | What was sent, or the default |
| `owner_sub` | text or null | The `sub` of the person who created it. Null for a report from before owners were recorded. A body cannot set it |
| `version` | number | 1 for a new report, and one more at every `PUT`, also one that only moves it. A body cannot set it, and nothing compares it: the last write wins |
| `folder_id` | number or null | The folder it is in. Null: in none, so it is shown at Home |
| `created_at`, `updated_at` | time | |

```json
{
  "id": 12,
  "name": "Revenue by channel",
  "description": "",
  "query": { "measures": ["sales.revenue"], "dimensions": ["sales.channel"] },
  "viz": { "type": "bar" },
  "created_at": "2026-12-22T10:00:00.000Z",
  "updated_at": "2026-12-22T10:05:00.000Z",
  "query_kind": "json",
  "owner_sub": "00000000-0000-4000-8000-000000000001",
  "version": 2,
  "folder_id": 7
}
```

## Personal dashboard delivery

Use `/api/dashboards/:id/delivery` with your own standalone session and view access to a published dashboard. Use normal CSRF protection for changes. The server derives the recipient, issuer and account context. View As and external identity providers cannot schedule deliveries.

- `GET` returns `enabled`, `emailEnabled`, `aiEnabled` and a nullable `delivery`. When available, AI settings include `aiProvider` and `rowLimit`. An existing delivery includes the `email` reminder preference and has the same form, state, timing, busy, recent, last status and manual run fields as a [report delivery](#personal-report-delivery). It also has `current` and `view`. A changed publication or data identity gives `current: false` and `view: null`.
- `PUT` saves or replaces the [personal schedule](/guide/jobs#schedule-a-dashboard). Send the three fields below. To request a reminder at your verified address, add `email: true` when `emailEnabled` is true. New schedules default to Inbox only. When replacing a schedule with a reminder, supply an explicit boolean. Set it to false to switch off the reminder, including when mail is disabled. Copy `updated_at` from the dashboard response into `updatedAt`. Use the dashboard preset query string without the leading question mark, up to 8,000 characters. An empty string opens the default view.
- `POST /api/dashboards/:id/delivery/now` takes `{}` for a link without a summary. For a saved summary, send `{"summaryId":71}` using the current ID and the approved provider header. This queues an extra run of the saved settings. Follow the returned `requestId` in `delivery.manual`. The server refuses a busy, inactive, recently run or outdated schedule.
- `DELETE` removes the personal schedule, invalidates previous Inbox links and returns `cancelled` for a queued request. A started run must finish before removal.
- `POST /api/dashboards/:id/download` with `{"format":"pdf","noticeId":6}` renders the saved view of a current `dashboard_ready` item. Use the dashboard ID in the path and the notification ID in the body. The alternative format is `png`. This interactive request requires `content.download`, CSRF protection and the renderer. Never add `tile` or `search` to a notice request. The server resolves the controls from the schedule, checks the recipient before and after rendering, and records a successful `dashboard.download`. The browser marks the notice as read separately.

```json
{
  "form": { "every": "day", "time": "09:00", "timeZone": "Asia/Dhaka" },
  "view": "range=last%2090%20days",
  "updatedAt": "2027-01-01T08:00:00.000Z"
}
```

A malformed request returns 400. A changed dashboard, unavailable worker configuration, concurrent run or full quota returns 409. Successful changes return `ok: true`. The limit of 20 personal deliveries covers reports, dashboards and recurring questions together.

### Optional dashboard summary

Only with the reader’s approval, include `summary` in the dashboard `PUT` and set `X-CubeBI-AI-Provider` to the current `aiProvider`. Use the same header for a summarized manual run. An approved delivery exposes `delivery.summaryId` and `delivery.aiProvider`. A replacement must send this `summaryId` alongside the new `summary`. To disable summaries, send that ID with `summary: null`. Omit the ID when no summary is saved. A provider change requires the reader to review and save again. Stale approvals return 409.

For example, add the following field to the schedule for one visible chart. Keep titles and controls in display order and list every published item once. The server checks the exact report IDs and versions. It sends only the `dashboard` part of this object to the model.

```json
{
  "summary": {
    "dashboard": {
      "title": "Regional sales",
      "tiles": ["Revenue"],
      "fields": [["sales.revenue"]],
      "controls": [{"label":"Date range","value":"last 90 days"}]
    },
    "sources": [{"itemId":4,"reportId":18,"version":3}]
  }
}
```

The whole normalized object is limited to 64 KiB. Use 1 to 40 chart titles with 1 to 8 visible member names per chart, up to 20 controls and at most 120 characters per text field. Only readable JSON reports are eligible. The worker can query current data separately under the reader’s access.

## Personal report delivery

Report and dashboard deliveries use the same calendar. Send a local time and named time zone with each form. Use `"every": "day"` for daily delivery. For weekly delivery set `"every": "week"` and include `"days": [1, 5]` for Monday and Friday, for example. Days must be unique and increasing from 1 (Monday) to 7 (Sunday). For monthly delivery set `"every": "month"` and include a `day` from 1 to 31. Shorter months use the last day. Hourly delivery and fields from other forms return 400.

The [standalone schedules](/guide/jobs#schedule-a-report) resource is `/api/reports/:id/delivery`. All methods require the caller's own session and view access to the report. The server derives the person and issuer from the session. The caller cannot set a recipient. The write methods require the usual CSRF protection.

- `GET` returns `emailEnabled`, `aiEnabled` and `delivery`. When scheduled AI is enabled, `aiProvider` and `rowLimit` describe the current settings. The `delivery` field is null if there is no personal schedule. Otherwise it contains `form`, `email`, `prompt`, `state`, `nextRunAt`, `lastStatus` and `answer`. The fields `busy`, `recent` and `reason` describe availability. Display `nextRunAt` only when `state` is `active`. The latest manual request appears as `manual` with `requestId` and `status`, or null before the first request. For an AI schedule, `delivery.aiProvider` identifies the provider approved when saving. The answer is null unless a recent result still matches the report version and access context.
- `PUT` creates or replaces a personal schedule for a saved JSON report. Send all three fields below. Choose at least one enabled channel. Use an empty prompt to disable AI or a prompt of up to 1,000 characters to enable it.
- `POST /api/reports/:id/delivery/now` with `{}` requests one extra run of the saved schedule. The response includes `requestId`. Poll the delivery resource for a matching `manual.requestId` and read its `status`. The overall `lastStatus` can refer to a separate scheduled occurrence. A busy, paused, recently run or unavailable schedule returns 409.
- `DELETE` removes the personal schedule and its answer. The response includes `cancelled`, true when removal also cancelled pending or queued work. A missing schedule returns 404.

For a [conditional prompt](/guide/jobs#run-a-prompt-only-when-a-condition-holds), use `email: false` and a nonempty prompt. Add the current `reportVersion` and a `condition` to the three fields below. The report delivery GET includes the version and eligible `conditionMeasures` when scheduled AI is available. The condition uses the report alert format, for example `{"measure":"sales.revenue","rule":{"kind":"level","is":"above","line":20}}`.

On a conditional schedule, `conditionCurrent` tells you whether the rule still applies. When true, `condition` holds the rule and `conditionResult` gives the last successful check as `{answer, checkedAt}` or null before the first check. Only `holds` runs the prompt. Both `holds-not` and `no-data` skip it. When false, the rule and result are hidden and an immediate request is refused.

To switch to an unconditional schedule, omit `condition` and `reportVersion`, then send the current `delivery.conditionId` as `removeConditionId`. An outdated or missing acknowledgement returns 409. Removing the whole schedule still uses DELETE.


```json
{
  "form": { "every": "day", "time": "09:00", "timeZone": "UTC" },
  "email": true,
  "prompt": ""
}
```

For a `PUT` with an AI prompt or a `POST` to run an AI schedule, include the [provider header](#ai-provider-header). If the saved provider differs from the current one, review and save the schedule again before running it.

Successful mutations include `"ok":true`. Replacement during a pending or active run and removal during a started run return 409. An invalid delivery form returns 400. An unavailable channel or the limit of 20 schedules per person returns 409. Schedules stopped for lost access are excluded from this count.

## Standalone model drafts

Admins outside **View as** can use `/api/admin/model-drafts/:name` with `sales` or `orders_overview`. See [Edit a view draft](/guide/semantic-model#edit-a-view-draft) for the allowed changes.

- `GET` returns the bundled `original`, the latest `yaml` and its integer `revision`. Before the first save the revision is zero and the YAML is the original.
- `GET ?history=1` returns up to 20 `revisions`, newest first, with `revision`, `createdAt` and `author`. The name is the last sign-in name recorded at or before that save, or null. For older entries, pass the returned `nextBefore` as `before` alongside `history=1`. A null cursor ends the list.
- `GET ?revision=N` returns `revision` and `yaml` for a saved revision of this view. A missing revision returns 404. History parameters apply only to reads. To restore earlier text, validate it with the **current** revision, then save explicitly.
- `POST` validates a JSON object with the proposed `yaml` string and the `revision` read from the server. It returns normalized `yaml`, `revision`, `added` and `removed` member lists and an `affected` array of content references with `kind` and `id`. It leaves the draft unchanged. Revalidating the exact saved YAML without a page cursor also returns `original` and `exportYaml`. The editor checks the original against the loaded file before preparing a [review patch](/guide/semantic-model#download-a-git-patch).
- `PUT` takes the same request, validates it and saves a new shared revision. It returns the same fields with the new revision. Each successful save writes [`model.draft.save`](/guide/audit-log#model-draft-saves) in the same transaction. It never deploys a model.

For an exact saved change, validation also returns `review` with `status` (draft, submitted, approved, rejected, published or outdated), `canReview` and `fingerprint`. To [decide a review](/guide/semantic-model#review-and-publish-a-model-change), post the same saved `yaml` and `revision` plus `review` containing `action` (submit, approve, reject or publish) and `expected` (the returned fingerprint). Approval alone also requires `checked: true` inside `review`. Omit the paging cursor. A different Admin from the author and submitter must approve or reject. A stale revision, fingerprint or transition returns 409. Confirmed dependencies block approval and publication with 400. Successful decisions and audit records commit together. Publication marks a Git candidate and leaves the installed model unchanged.

Validation and save also return `previewMembers`, one pair of qualified names per retained member. For a renamed product the pair is `{"draft":"sales.item","live":"sales.product"}`. The server derives `live` from the original view’s public name. The [query preview](/guide/semantic-model#try-a-query-before-saving) matches these pairs to the current catalogue, then runs a normal Cube request on demand. Validating the YAML alone never requests data.

On both validation and save, `affected` contains up to 101 distinct references per page ordered by kind and ID. When more references match, `affectedTruncated` is `true`. A list of exactly 101 matches with no further results has `affectedTruncated: false`.

For the current page, `affectedDetails` maps each `kind:id` to details. For example, `"dashboard:42": {"members":["sales.city"],"activeDeliveries":2}` identifies the matched field and the number of active deliveries for this dashboard in the current issuer. Referenced report fields and controls are deduplicated. Alerts include a `reportId` in place of a delivery count. A `sql-review` entry has an empty member list and requires manual review. A response with no matches has an empty details object. Only the two original reference fields belong in the cursor.

JSON report entries can include `formulaMembers` and `topNMembers` for fields also used in calculated results or ranking settings. For reports, alerts and dashboards, `possibleMembers` lists other unconfirmed references outside recognized JSON positions. On `sql-review` rows it lists field hints for simple SQL statements. A dashboard with SQL tiles includes `sqlReportCount` and up to five distinct `sqlReportIds`. See [Review affected content](/guide/semantic-model#review-affected-content).

The separate `certified` object includes `checked` (number of eligible public examples in the shipped index), `affected` (an array of `{name, members}` with only the lost references) and `reviewRequired` (other shipped examples need offline review). This list is independent of the content limit. It covers both shipped views and excludes local configuration changes and conditional examples.

When more matches follow, `affectedNext` is the last visible reference, for example `{"kind":"report","id":175}`. Otherwise it is null. To continue, repeat the validation `POST` with the same `yaml` and `revision` and set `after` to the returned reference. Omit `after` to start over. Each request reads current content. Revalidate from the start if the content changes during review. Invalid references and `PUT` with `after` return 400.

Removing a member sets `sqlReviewRequired`. Dashboard matches include unpublished drafts and controls. A `sql-review` entry identifies a Semantic SQL report whose dependencies need manual review. It does not confirm a broken reference.

An invalid draft returns 400 with an `error` string. When an error can be located in the submitted text, the message begins with `Line N, column M. ` (one-based line and UTF-16 column). The server omits source excerpts and parser diagnostics. Clients should keep showing the message when a position is unavailable. A stale revision returns 409. Fetch the latest revision and reconcile changes before saving again.

## Dashboards

| Request | Permission | Answer |
|---|---|---|
| `GET /api/dashboards` | `content.read` | 200 with a list of dashboards, the last changed first, each with `item_count` |
| `GET /api/dashboards/:id` | `content.read` | 200 with the dashboard, its `layout` and its `items`, or 404 |
| `POST /api/dashboards` | `content.write` | 201 with the new dashboard |
| `PUT /api/dashboards/:id` | `content.write` | 200 with the changed dashboard, or 404. With `folder_id` alone it only moves the dashboard ([Folders](#put-something-in-a-folder)) |
| `DELETE /api/dashboards/:id` | `content.write` | 204, also when there was no such dashboard. Its tiles go too, their reports stay |
| `POST /api/dashboards/:id/download` | `content.download` | For a tile CSV, 200 with `{"ready":true}` after checking the dashboard and report. For a rendered dashboard, see [personal delivery](#personal-dashboard-delivery). |

On standalone PostgreSQL, the tile CSV request contains only `{"format":"csv","tile":3,"reportId":7,"reportVersion":4,"updatedAt":"2027-01-01T00:00:00.000Z"}`. Use the item ID, its report ID and version, and the dashboard's public `updated_at`. The signed-in person must retain access to both objects and any required Semantic SQL permission. **View as** is unavailable. Refresh after a revision conflict (409). A successful check records `dashboard.download`. The browser saves the rows already on screen. The request carries no rows, filters, query or render ticket.

For the editor workflow, create with `draft: true`. The dashboard starts with `published_version: 0` and only editors can
see it. After the first publication the regular detail route serves the last publication. The editor opens the shared
draft separately. Each write in the following table must carry the `revision` returned by the last read or write.
A stale revision returns 409. Read the draft again before deciding which changes to reapply. The [editor comparison](/guide/semantic-model#resolve-a-save-conflict) checks the original and newer revision, then submits reviewed edits against that revision. A second conflict requires another read.

| Request under `/api/dashboards/:id` | Body | Result with edit access and `content.write` |
|---|---|---|
| `GET /draft` | none | Editable dashboard with `revision`, `published_version` and `unpublished` |
| `PUT /draft` | `{revision, change: {method, path, body}}` | Updated draft. Use the existing dashboard or item edit request with the full API path for this dashboard |
| `POST /publish` | `{revision}` | Published dashboard and new revision |
| `GET /versions` | none | Latest 200 publications, newest first. Publisher names require full access |
| `POST /restore` | `{revision, number}` | Replaces the draft from a publication. The current version number discards unpublished changes |

Creation without the flag and direct content edits through the original routes publish immediately. A pending draft
blocks competing direct edits. Folder, access and link settings are independent of publication.

A separate `PUT` with only `{"layout":{"widgets":[...],"crossFilter":false}}` saves the canvas. The widgets follow the
[dashboard format](dashboard-format) with one difference. Each chart has the ID `tile-<item id>` and omits `report`.
The server resolves that reference. Sending a report reference or invalid layout returns 400. Missing or stale tile IDs return
409. Use the item routes to change which reports appear. Use the canvas to reorder or resize charts inside groups.
In a layout, `timeZone` is a name from `GET /api/me`'s `timeZones`, or `null` to use the report settings. Omitting the field preserves the previous value. An unsupported new name returns 400.
The raw stored document stays private. A viewer lacking report access sees the tile placement and a null report.

**What to send:**

| Field | Type | Left out on `POST` | Left out on `PUT` |
|---|---|---|---|
| `name` | text, not empty | 400 | 400 |
| `description` | text | empty | empty: the old value is lost |
| `date_range` | text, a date range as Cube reads it, such as `last 6 months` | Not read on a `POST`: a new dashboard has none | null: the old value is lost |
| `folder_id` | id of a [folder](#folders), or null for none | Not read on a `POST`: a new dashboard is in no folder | The dashboard stays in its folder |
| `everyone` | `view`, `edit`, `full` or null | null (private) | Not used on a save |

The platform stores `date_range` and does nothing with it. The client puts it in place of the date range of each tile's Cube query.

**What comes back:**

| Field | Type | Where |
|---|---|---|
| `id` | number | Always |
| `name`, `description` | text | Always |
| `date_range` | text or null | Always |
| `created_at`, `updated_at` | time | Always |
| `folder_id` | number or null | Always. The folder it is in. Null: in none, so it is shown at Home |
| `item_count` | number | Only in the list |
| `items` | list of [tiles](#tiles), in their order | Only in the answer for one dashboard |

```json
{
  "id": 4,
  "name": "Sales overview",
  "description": "",
  "date_range": "last 6 months",
  "created_at": "2026-12-22T10:00:00.000Z",
  "updated_at": "2026-12-22T10:10:00.000Z",
  "folder_id": null,
  "items": [
    {
      "id": 31,
      "position": 0,
      "width": 2,
      "report": {
        "id": 12,
        "name": "Revenue by channel",
        "description": "",
        "query": { "measures": ["sales.revenue"], "dimensions": ["sales.channel"] },
        "viz": { "type": "bar" },
        "created_at": "2026-12-22T10:00:00.123456+00:00",
        "updated_at": "2026-12-22T10:05:00.654321+00:00",
        "query_kind": "json",
        "owner_sub": "00000000-0000-4000-8000-000000000001",
        "version": 2,
        "folder_id": 7
      }
    }
  ]
}
```

### Portable dashboard files

- `GET /api/dashboards/:id/export` returns the published [dashboard file](/reference/dashboard-format#portable-files)
  as a JSON attachment. Requires `content.read` and view access to the dashboard and all referenced reports.
  An editor receives 409 if there is no published version or the content cannot be represented.
- `POST /api/content/apply?mode=copy` accepts the file itself as `application/json` or
  `application/vnd.cubebi.dashboard+json`. Send UTF-8 without a byte order mark, up to 1,000,000 bytes
  and 500 reports. Requires `content.write`. Browser imports and approvals require the usual session and CSRF protection. A successful transaction returns 201 with `{ "id": 42 }` for a new private
  dashboard draft. All included reports are new private copies. Invalid references, extra
  definitions and unknown modes are refused. It never overwrites existing content.

  The command-line form uses browser approval instead of a session cookie or CSRF token:

  ```sh
  node platform/dist/contentTool.js apply --copy content/sales-overview.json http://127.0.0.1:18450
  ```

  The base address must be `https`, or `http` on a loopback address. The CLI generates a random
  verifier of 32 bytes, in hex, for the exact file bytes, and computes

  ```text
  challenge = sha256Hex(verifier + ':' + sha256Hex(bytes))
  ```

  It prints an approval address of the form `/#/apply/<challenge>`. In a signed-in browser,
  enter the 12 characters after Compare in the terminal on the approval
  page before approving. Only approve an import you started.

  | Request | Permission | Answer |
  |---|---|---|
  | `POST /api/content/approve` | `content.write`, with no view-as context active | 200 with `{ "code": "…" }` |

  The JSON body is `{ "challenge": "…" }`. The `code` is 32 lowercase hex characters, is
  one-use and expires after 60 seconds. The user enters the code in the CLI, which then sends
  the exact file bytes to `POST /api/content/apply?mode=copy` with

  ```http
  Authorization: Content <code>.<verifier>.<digest>
  ```

  The digest is `sha256Hex(bytes)`. The approval is local to one platform process and lost on restart.
  Route both requests to that process. Sending cookies or an Origin header with this proof fails.
  At apply time the role, session and SQL permission are rechecked.
  The CLI needs a person at the browser and saves no credentials.

Both operations require `cube.semantic-sql` when the file contains SQL reports.

## Tiles

A tile shows one report on one dashboard. In the paths, `:id` is the dashboard and `:itemId` is the tile, not the report.

| Request | Permission | Answer |
|---|---|---|
| `POST /api/dashboards/:id/items` | `content.write` | 201 with the new tile, at the end. 404 `Referenced item not found` when the dashboard or the report does not exist |
| `PUT /api/dashboards/:id/items/:itemId` | `content.write` | 200 with the changed tile. 404 when this dashboard has no such tile |
| `DELETE /api/dashboards/:id/items/:itemId` | `content.write` | 204, also when there was no such tile. The report stays |
| `PUT /api/dashboards/:id/order` | `content.write` | 204. 404 when there is no such dashboard |

**What to send:**

| Request | Field | Type | Left out |
|---|---|---|---|
| `POST` of a tile | `report_id` | id of a report | 400 `report_id is required` |
| `POST` and `PUT` of a tile | `width` | 2 for a wide tile. Anything but the number 2 is stored as 1 | 1, also on a `PUT` |
| The order | `itemIds` | list of tile ids, at most 1000, in the order wanted | 400 `itemIds must be an array of at most 1000 ids` |

A `PUT` of a tile changes only its width. In the order, each tile gets its place in the list as its position, counted from 0. An id that is not a tile
of this dashboard is ignored without an error, and a tile that is not in the list keeps the position it had. So send all of them.

**What comes back** has two forms. Inside a dashboard a tile has `id`, `position`, `width` and `report`, the whole report. As the answer to its
own `POST` or `PUT` it has the ids instead:

```json
{ "id": 31, "dashboard_id": 4, "report_id": 12, "position": 0, "width": 2 }
```

## Folders

For a [workbook](/guide/workbooks), include `"workbook": true` when creating a folder. Move reports in with their existing `folder_id` field. A workbook holds up to 50 reports and rejects child folders and dashboards. Its `tabs` array lists the report IDs in order. To reorder, PUT only `{"tabs":[3,1,2]}` to the folder path with each current report ID once. A stale membership list returns 409.

Folders keep reports and dashboards in order and pass their content grants to items inside them. Each person sees only the folders they may view. The rules are in [Folders](/reference/configuration#folders) and [Content permissions](#content-permissions).

| Request | Permission | Answer |
|---|---|---|
| `GET /api/folders` | `content.read` | 200 with the visible tree, each folder with its `children`. An empty list when there is none |
| `POST /api/folders` | `content.write` | 201 with the new folder. 404 `Referenced item not found` when `parent_id` names no folder |
| `PUT /api/folders/:id` | `content.write` | 200 with the changed folder. 404 `Not found` when there is no such folder, 404 `Referenced item not found` when `parent_id` names none |
| `DELETE /api/folders/:id` | `content.write` | 204, also when there was no such folder. 409 while a folder, a report or a dashboard is in it |
| `POST /api/workbooks/:id/duplicate` | `content.write` | 201 with the new workbook. See [Duplicate a workbook](#duplicate-a-workbook) |

There is no `GET` for one folder, and the tree does not hold what is in the folders: the lists of reports and dashboards do, by their `folder_id`.

**What to send.** The body accepts the fields below and the placement option described after the table. Unknown fields are refused.

| Field | Type | Left out on `POST` | Left out on `PUT` |
|---|---|---|---|
| `name` | text, not blank, at most 200 characters. Space at its ends is taken off. Two folders may have the same name, also in the same place | 400 | The name stays |
| `parent_id` | id of the folder it goes into, or null for none | null | The folder stays where it is |
| `everyone` | `view`, `edit`, `full` or null | null at Home (private), refused inside a folder | Not used on an update |
| `workbook` | boolean | false | Cannot change |
| `tabs` | report IDs in order | Not accepted on creation | Order stays unchanged |

A `PUT` needs `name` or `parent_id` unless reordering workbook tabs. `access: "folder"` is allowed with a non-null `parent_id`. On a `PUT` the body is checked before the id. The `:id` of these paths is digits only, without a sign, a space or
a leading zero; any other is 400 `bad id`.

The texts of a folder, beside the shared ones:

- 400 `name or parent_id is required`, on a `PUT`
- 400 `name must be at most 200 characters`
- 400 `name must not contain a NUL character`
- 409 `Folders can be at most 10 levels deep`, on a `POST` or a `PUT`. A folder that is in no other is level 1, and a move counts the folders inside the moved one
- 409 `A folder cannot be moved into itself or a folder inside it`, on a `PUT`
- 409 `Folder is not empty`, on a `DELETE`

**What comes back:**

| Field | Type | Where |
|---|---|---|
| `id` | number | Always |
| `name` | text | Always |
| `parent_id` | number or null | Always. The folder it is in |
| `owner_sub` | text | Always. The `sub` of the person who created it. A change by someone else leaves it |
| `created_at`, `updated_at` | time | Always |
| `children` | list of folders, each in this form | Only in the tree. Empty for a folder with no folder in it |

At every level the folders are ordered by name, without regard to capitals ([the exact order](/reference/configuration#folders)).

```json
[
  {
    "id": 7,
    "name": "Sales",
    "parent_id": null,
    "owner_sub": "00000000-0000-4000-8000-000000000001",
    "created_at": "2026-12-22T10:00:00.000Z",
    "updated_at": "2026-12-22T10:00:00.000Z",
    "children": [
      {
        "id": 9,
        "name": "Europe",
        "parent_id": 7,
        "owner_sub": "00000000-0000-4000-8000-000000000001",
        "created_at": "2026-12-22T10:01:00.000Z",
        "updated_at": "2026-12-22T10:01:00.000Z",
        "children": []
      }
    ]
  }
]
```

### Duplicate a workbook

`POST /api/workbooks/:id/duplicate` copies each current tab into a new workbook in one transaction. Send a trimmed, nonblank `name` of at most 200 characters and optionally a `parent_id`. Without a parent the copy is private at Home. A copy inside a folder inherits the destination’s permissions. Grants and alerts stay with the originals, as do existing dashboard links.

The caller needs `content.write`, `view` on the source workbook, `edit` on the destination folder and `cube.semantic-sql` if any report uses Semantic SQL. Missing permission returns 403 without creating anything. A missing workbook or destination returns 404. View-as, a workbook as destination or a move beyond the folder depth limit returns 409.

A successful request returns 201 with the new folder, including `workbook: true` and `tabs` with the new report IDs in order. Each report starts at version 1 with a new UUID and belongs to the caller.

To duplicate a single report, read it and create a copy with `POST /api/reports`.

### Put something in a folder

`PUT /api/reports/:id` or `PUT /api/dashboards/:id` with the one field `folder_id` moves the report or dashboard and leaves the rest of it as it is.
Null takes it out of its folder.

```json
{ "folder_id": 7 }
```

It needs `content.write` and full access to the moved content, also for a report of the kind `sql`. The answer is that of any `PUT`: 200 with the whole report or dashboard, 404 `Not found`
when there is none, 404 `Referenced item not found` when the folder does not exist. It counts as a change, so `updated_at` moves and a report's `version` goes up by
one. With `access: "folder"` beside a non-null `folder_id`, the object takes the destination folder’s inherited access and loses its own grants. Otherwise a move preserves existing access. The folder form uses `parent_id`. Other report or dashboard fields make it a whole save, with every rule of one.

## Content permissions

Reports, dashboards and folders include `access` (the requester’s level), `everyone_access` (the effective grant for everyone, or null), and on lists `shared_with_me` (a direct grant to the person or a group, and the person is not the owner). A Viewer’s access is capped at `view`. A dashboard tile keeps its position when its report is hidden; `report` and its exposed `report_id` may be null. A saved Semantic SQL report’s query text is null for a role without `cube.semantic-sql`. Content grants never change which data rows a person sees.

| Request | Role permission | Answer |
|---|---|---|
| `GET /api/reports/:id/grants` | `content.write`, full content access | 200 with the report’s grants |
| `PUT /api/reports/:id/grants` | `content.write`, full content access | 200 with the updated grants |
| `GET /api/dashboards/:id/grants` | `content.write`, full content access | 200 with the dashboard’s grants |
| `PUT /api/dashboards/:id/grants` | `content.write`, full content access | 200 with the updated grants |
| `GET /api/folders/:id/grants` | `content.write`, full content access | 200 with the folder’s grants |
| `PUT /api/folders/:id/grants` | `content.write`, full content access | 200 with the updated grants |
| `GET /api/people?username=<exact name>` | `content.write` | 200 with at most one `{ sub, username }` object in an array |

A grant `PUT` sets a single principal’s grant. `principal_type` is `user`, `group` or `everyone`. `principal` is the subject for a person (not their username), the group name for a group, or null for everyone. `level` is `view`, `edit`, `full` or null to remove the object’s grant. Set `narrow: true` when deliberately granting less than that principal inherits. For example:

```json
{ "principal_type": "group", "principal": "finance", "level": "edit" }
```

Grant answers are no-store. They include `owners` (the object and ancestor-folder owners, their subject, username and folder information); `admins_have_access`; `grants` on the object; `inherited` grants (with their folder id and visible name); and `groups`, the caller’s eligible group names. People who have no recorded sign-in have a null username. Each dashboard grant also includes `reports_not_shared: { ids, hidden }`, identifying reports that the principal, combined with everyone, may not be able to view. Hidden reports are counted without exposing their ids.

The server rejects a new person grant without a recorded sign-in, a group with an invalid name, invalid fields or levels, and invalid placement requests with 400. A missing object returns 404. Lowering inherited access without `narrow: true` returns 409 `This would lower existing access`. Removing your own full access returns 409 `This would remove your own full access`. An object cannot receive a 101st new grant through a grant PUT (409 `This item already has 100 or more grants`). Moves that preserve prior access may exceed this cap; changes to existing grants and removals remain allowed.

An exact people lookup uses the newest recorded sign-in for that username. It can return `[]` if no match exists or that subject subsequently signed in under another name. The service cannot search the identity provider’s directory. Group grants use group names and cannot establish that a group exists. See [ADR 0041](/decisions/0041-content-permissions) for the inheritance rule and known limits. Existing UI creation explicitly sends `everyone: "full"`; API creation at Home is private by default. The share panel and private creation UI follow in package 5.

## AI provider header

Before an AI check, chat run or AI delivery request, show the user the current `aiProvider`. Send that value in `X-CubeBI-AI-Provider` on the write request. The header confirms the destination and cannot change it. A missing header means `anthropic`. If the server has switched providers, a mismatch returns 409. Refresh the settings and ask the user to review the new destination before retrying.

## AI check

Both routes require an administrator outside view-as mode. See the [AI check guide](/guide/ai-check) for data sharing and cost.

- `GET /api/admin/ai` returns `{"enabled":false}` or, for example, `{"enabled":true,"aiProvider":"deepseek"}`. The provider is `anthropic`, `openai` or `deepseek`. This reports platform configuration. It does not contact the agent.
- `POST /api/admin/ai/check` accepts an empty JSON object and no query parameters. Include the [provider header](#ai-provider-header). It records an `ai.check` audit event and returns `{"answer":"…"}` with a suggested question. Disabled checks and failures to finalize accounting return 503. Check provider usage before retrying. An agent or provider failure returns 502.

## Recurring Chat question

The standalone [question schedule](/guide/jobs#schedule-a-question) belongs to the signed-in person outside View as. `GET /api/chat/status` includes `canScheduleQuestion: true` for an eligible user with deliveries and scheduled AI enabled. Writes require CSRF protection. Both saving and requesting an extra run require `X-CubeBI-AI-Provider` matching the named provider, including for Anthropic.

| Request | Result |
|---|---|
| `GET /api/chat/schedule` | Returns `enabled`, the current `aiProvider` and `rowLimit` when enabled, and the owner’s `delivery` or null. The question is hidden when disabled or the saved role, groups or country differ. The response never includes the answer. |
| `PUT /api/chat/schedule` | Send `id` (null when creating, current numeric delivery ID when replacing), a daily, weekly or monthly `form` and a nonblank `prompt` of at most 1,000 characters. Replacement issues a new ID. |
| `POST /api/chat/schedule/now` | Send only the saved `id`. Match the returned `requestId` with `delivery.manual.requestId` on a later read. |
| `DELETE /api/chat/schedule?id=ID` | Removes the saved question and answer even with AI disabled. The response reports whether a queued request was cancelled. |

A stale ID returns 409. Reload before changing a schedule. The worker uses the saved provider and checks the current account on each run. The results are available through the Inbox only.

## Chat threads

Requires a signed-in owner outside view-as mode, with AI enabled. Write requests require CSRF protection. A missing thread and another user's thread both return 404. Only the run endpoint starts model calls. Signed-in clients can check `GET /api/chat/status` for `enabled`, `rowLimit` and `retentionDays` even when AI is disabled. When enabled, it also returns `aiProvider`. Administrators can read daily totals from `GET /api/admin/ai/usage` as described in [AI usage](/guide/ai-usage).

The run response uses newline-delimited JSON with a sequence number `n`, call number `call` and event type `t`. The first frame has ID `__cutoff__`. Append `delta.text`, reset partial text on `discard`, and pair `tool` and `result` by ID. Replace accumulated text with the final `message.content` for the same ID. Ignore heartbeat events (`beat`). The `__state__` summary excludes message history. The final `__usage__` frame includes reported token totals. This `end` event carries outcome `done`, `error` or `limit` and an optional code. Disconnect to cancel. The single platform process queues up to eight requests per thread including the active one. Each request has four minutes including queue time and at most four model calls.

| Request | Result |
|---|---|
| `GET /api/chat/menu` | Returns the session’s available `skills` and suggested questions grouped by visible view in `suggestions`. |
| `PUT /api/threads/:id/messages/:messageId/feedback` | Rate your own assistant message with `{"vote":"up","reason":"Correct totals"}`. Vote is `up` or `down`. Reason is required and limited to 500 characters. Replaces an existing rating (204). |
| `GET /api/threads?offset=0` | Up to 50 threads ordered by most recently updated, with `items` and the next offset or null in `next`. |
| `POST /api/threads` | Send `{"title":"Sales"}` to create a thread (201). Titles are limited to 200 characters. |
| `PUT /api/threads/:id` | Send the same shape to rename an owned thread. |
| `GET /api/threads/:id?after=0` | Returns `thread`, up to 50 `messages` in ascending ID order and `next`. Use the returned string cursor without converting to a number. |
| `POST /api/threads/:id/messages` | Send only `{"text":"Show sales by city"}`. Creates a user message (201) of up to 16,384 characters. Assistant messages and tool events are server-only writes. |
| `POST /api/threads/:id/run` | Send `{"text":"Show sales by city"}` with optional `skill` name and `dashboard` snapshot. Include the [provider header](#ai-provider-header). Stores the question and streams the response. |
| `DELETE /api/threads` | Send `{"confirm":true}` to clear your chats (204). Accounting records remain. |
| `DELETE /api/threads/:id` | Deletes the thread and its messages (204). |

Dashboard context accepts only `title`, `tiles` (up to 40 titles), optional `fields` (one array of up to eight field names per tile) and `controls` (up to 20 objects containing `label` and `value`). Strings must contain 1–120 characters. The final thread page and stream end include `context` with `usedBytes`, `maxBytes` and `omitted` for prior text. Successful stream ends include the assistant’s string `messageId`. The history endpoint includes saved feedback on rated answers.

## Admin directory

Only an effective Admin may read these routes. They return `Cache-Control: no-store`. Directory edits are made in Keycloak. The exact sign-in record lookup for sharing at `/api/people` remains separate.

| GET path | Result |
|---|---|
| `/api/admin/people` | `rows` of id, username, name, email, enabled and individual country, plus `truncated`. Optional `q` searches names and email, up to 100 characters. |
| `/api/admin/people/:id` | Person with groups, groupsTruncated, roles, consoleUrl and effective access. A null `effective` indicates custom claim settings. An uncertain country or null flag means the directory cannot establish that part of the result. |
| `/api/admin/groups` | Top-level groups with id, name and path in `rows`, plus `truncated`. |
| `/api/admin/groups/:id` | Group with country, roles, subgroups, subgroupsTruncated, members, truncated and consoleUrl. |

Both lists and the members of a group use `first` (default 0, range 0–100000) and `limit` (default 50, range 1–100). Person memberships and child groups stop at 100. IDs are UUIDs. A malformed page or search parameter gives 400. A missing person, service account, missing group or invalid ID gives 404. An external provider gives 501 and an unavailable directory gives 503.

## View as

An admin can have their own session answered as another role, set of groups and country would be. What that does is in
[View as](/reference/configuration#view-as).

| Request | Permission | Answer |
|---|---|---|
| `POST /api/admin/view-as` | `admin`, by the person's own role | 201 with the context |
| `DELETE /api/admin/view-as` | `admin`, by the person's own role | 204 |

The body has exactly these three fields. Another field, or one left out, is 400.

| Field | Type |
|---|---|
| `role` | `viewer`, `explorer`, `developer` or `admin` |
| `groups` | list of up to 20 different names. It may be empty. It comes back sorted |
| `country` | a name, or null |

A name has 1 to 64 characters: letters `A` to `Z` in either case, digits, and inside the name also a space, `.`, `_`, `:` and `-`. A name that looks
like a token is refused.

```json
{ "role": "viewer", "groups": ["finance"], "country": "Germany" }
```

- 400 `Not a view-as context: role, groups and country of the fixed form`
- 409 `A view-as context is already active; stop it first`, on a start
- 409 `No view-as context is active`, on a stop
- 401 when the session ended while the request ran

## Admin usage

`GET /api/admin/usage?days=7` requires Admin. End view-as first (409). The only parameter is `days`,
either `7` (default) or `30`. Unknown or repeated parameters return 400. The response has `Cache-Control: no-store`
and contains `asOf`, `days`, `retentionDays` and `series`. Each UTC day from oldest through today has
`day`, `queries`, `errors`, `events`, `denials`, `calls`, `tokens`, `costUsd` and `unpriced`.
See [Usage](/guide/query-history#usage) for coverage and cost handling.

## Query log

`GET /api/query-log` needs `query-log.read`. It answers 200 with a list in descending order by time and then by ID. Filters combine before applying the limit. The response has `Cache-Control: no-store`. A lookup by an ID that does not exist produces an empty list. See [Query history](/guide/query-history) for the corresponding page.

| Parameter | Rule |
|---|---|
| `limit` | A whole number. 100 when it is left out, is 0 or is not a number. A number that is not whole, such as `1.5`, is 400 `limit must be a whole number`. Otherwise kept within 1 to 1000 |
| `status` | `success` or `error`. Other values leave the status unrestricted |
| `id` | A positive decimal record ID up to 9223372036854775807, without leading zeros. Keep it as a string in JavaScript |
| `user` | Exact subject or latest sign-in username, case sensitive, up to 255 characters |
| `api` | Exact API type, up to 64 characters. Use `missing` for records with no API type |
| `minMs`, `maxMs` | Inclusive duration bounds in milliseconds, decimal integers from 0 through 2147483647. Either bound excludes rows without a duration |
| `from`, `to` | Include timestamps at or after `from` and strictly before `to`. Supply an ISO time with a UTC marker or explicit offset, for example `2026-12-22T10:00:00Z` |

Invalid or repeated values of `id`, `user`, `api`, either duration bound or either timestamp return 400. The start must precede the end and the minimum must be at most the maximum.

| Field | Type | Meaning |
|---|---|---|
| `id` | text | |
| `at` | time | When the record was made |
| `request_id` | text or null | The request's id ([Cube requests](#cube-requests)) |
| `status` | text | `success` or `error` |
| `event` | text | The name Cube gives the event |
| `api_type` | text or null | Which of Cube's interfaces was asked |
| `user_sub` | text or null | The `sub` of the person who asked |
| `query` | object or null | A redacted member and clause summary. In place of one that is too large or too deep, an object with `"omitted": true` ([Query-log events](/reference/configuration#query-log-events)) |
| `sql` | text or null | `[redacted]` when present |
| `duration_ms` | number or null | Total recorded duration in milliseconds |
| `queue_wait_ms` | number or null | Recorded queue wait in milliseconds, null when unknown |
| `cache_hit` | boolean or null | Whether the result came from cache, null when unknown |
| `used_pre_aggregations` | true or false | |
| `db_type` | text or null | |
| `error` | text or null | `[redacted]` when present |
| `username` | text or null | The person's username at their latest sign-in. Null when no sign-in is recorded |

```json
[
  {
    "id": "5120",
    "at": "2026-12-22T10:00:00.000Z",
    "request_id": "00000000-0000-4000-8000-0000000000aa-my-run-7",
    "status": "success",
    "event": "Load Request Success",
    "api_type": "rest",
    "user_sub": "00000000-0000-4000-8000-000000000001",
    "query": { "measures": ["sales.revenue"] },
    "sql": "SELECT …",
    "duration_ms": 42,
    "queue_wait_ms": 3,
    "cache_hit": false,
    "used_pre_aggregations": true,
    "db_type": "postgres",
    "error": null,
    "username": "ann"
  }
]
```

## Audit log

`GET /api/audit-log` needs `admin`, by the role in effect: an admin who views as a lower role is refused. It answers 200 with an
object, never a list.

Every parameter is optional, and all that are given must hold.

| Parameter | Rule |
|---|---|
| `actor_sub` | The person's `sub`, exactly. 1 to 255 characters |
| `actor_name` | Part of the username, in any case. 1 to 255 characters |
| `action`, `outcome` | One of the values in [Audit log](/reference/configuration#audit-log) |
| `from`, `to` | A time with its zone: `2026-12-22T10:00Z`, with seconds and milliseconds or without, `Z` or an offset such as `+06:00` (write the `+` as `%2B`). `from` is included, `to` is not. `from` must not be after `to` |
| `limit` | A whole number. 100 when it is left out. Kept within 1 to 200 |

A value that breaks its rule, or a parameter given twice, is 400 `Bad request`. An unknown parameter is ignored.

| Field | Type | Meaning |
|---|---|---|
| `rows` | list | The records, the newest first |
| `truncated` | true or false | True when more records match than the limit let through. Narrow the time to see them: there is no next page |

Each record has:

| Field | Type | Meaning |
|---|---|---|
| `id` | text | |
| `at` | time | |
| `actor_sub`, `actor_name` | text | The person, and their username at that time |
| `action` | text | |
| `outcome` | text | `ok`, `refused` or `failed` |
| `object_type`, `object_id` | text or null | What it was done to. `object_id` is text also when it is a number |
| `detail` | object | Depends on the action. Often empty |

```json
{
  "rows": [
    {
      "id": "90210",
      "at": "2026-12-22T10:00:00.000Z",
      "actor_sub": "00000000-0000-4000-8000-000000000001",
      "actor_name": "ann",
      "action": "report.delete",
      "outcome": "ok",
      "object_type": "report",
      "object_id": "12",
      "detail": { "cascaded_items": 1 }
    }
  ],
  "truncated": false
}
```

## Health

`GET /api/health` needs no session. It answers 200 when the platform can reach its database, else 500. It says nothing about Cube.

```json
{ "ok": true }
```

## Cube requests

The platform passes these requests on to Cube and answers with Cube's status and text. What a body and an answer hold is Cube's, described in Cube's own
documentation. Which rows a person gets is decided inside Cube, by the access policies of the views.

| Request | Permission | What it does |
|---|---|---|
| `POST /cubejs-api/v1/load` | `cube.query` | Runs a query: `{"query": {…}}` |
| `GET /cubejs-api/v1/meta` | `cube.meta` | The views, and their measures and dimensions. With anything after a `?`, even nothing, it needs `cube.meta-extended` |
| `POST /cubejs-api/v1/sql` | `cube.sql` | The SQL Cube would run for a query |
| `POST /cubejs-api/v1/dry-run` | `cube.sql` | Checks a query without running it |
| `POST /cubejs-api/v1/cubesql` | `cube.semantic-sql` | Runs a text in Semantic SQL: `{"query": "SELECT …"}` |
| `POST /cubejs-api/v1/cubesql/params` | `cube.semantic-sql` | Names the `:name` placeholders of such a text and their types |
| `POST /cubejs-api/v1/convert-query` | `cube.semantic-sql` | Turns such a text into a Cube query. It needs both `"input": "sql"` and `"output": "rest"` beside `query` |
| `POST /cubejs-api/v1/sql-filters` | `cube.semantic-sql` | Adds filters to such a text: `query` and `add` |
| `DELETE /cubejs-api/v1/running-query/:id` | `cube.cancel` | Asks Cube to cancel this session’s queued requests for a caller id |

The table shows one method for each path. The platform passes on any other method too, under the same rule for the permission, and Cube decides what it
answers; only the cancel route takes `DELETE` alone. `load`, `sql`, `dry-run` and `sql-filters` also take a `GET`, with the query in the
parameter `query` of the address. A `GET` needs no CSRF token. `sql-filters` then lists the filters the text already has. Any other path under `/cubejs-api/v1/` is 404.

What the platform adds:

- **The person's token.** The platform signs one for every request. A caller never sends one, and a caller's own `Authorization` header is not passed on.
- **The request id.** Send `x-request-id` with 1 to 64 letters, digits, `_` or `-`, and the query log's `request_id` holds it after an id of
  the platform's; Cube may add an ending of its own. Any other value is dropped.
- **Its own errors:** 400 `bad id` for the cancel route, where an id has 1 to 200 letters, digits, `_` or `-`, and 502 when Cube cannot be reached.

For cancellation, repeat the same caller `x-request-id` across all polls of a `load` or `cubesql` call. Pass that caller id
to `DELETE /cubejs-api/v1/running-query/:id` with the same session and CSRF token. The response `{"cancelled": 1}`
counts queue entries Cube reported removing. It contains no SQL or results. Unknown, expired, already cancelled
and other sessions’ ids all return 200 with `{"cancelled": 0}`. A final best-effort cleanup after pending requests
finish does not change the returned count. If a cancellation fails, the proxy attempts the remaining ids and returns 502.
Some entries may already have been removed. Database statements already started may still finish.

Two of Cube's answers are easy to misread:

- **"Continue wait".** A query that takes long is answered 200 with `{"error": "Continue wait"}`. It is not a failure. Send the same
  request again until another answer comes. The library `@cubejs-client/core` does this by itself.
- **`cubesql` answers lines, not one JSON value.** Each line is a JSON object: first the columns, then the rows in one or more lines with `data`.
  An error can arrive as a line with `error` in an answer whose status is 200, so read the lines before you trust the status.

```json
{ "query": { "measures": ["sales.revenue"], "dimensions": ["sales.channel"] } }
```

## Schedule preview

`POST /api/schedules/preview` requires `content.write` and the usual CSRF protection. Supply a [schedule form](/guide/jobs#preview-a-schedule) such as `{"every":"month","day":31,"time":"09:00","timeZone":"Asia/Dhaka"}`. The response is the next five runs in ascending order. Each has `at` in UTC, `local` including offset and `note` (null, `short-month`, `moved` or `first-of-two`). Invalid fields return 400. Previewing creates no scheduled job.

## Inbox

For a `chat_answer` notice, `object` is null. Show **Read answer** only when `available` is true. Request the text by notice ID. The list omits question and answer text and includes `hasQuestion: true` at the top level when the owner has a recurring question to manage, including when AI is disabled.

For a current `report_answer` notice, `object` names the report. The list omits the prompt, answer, run ID and delivery ID. Use the **notice ID** to request the text. The owner must still have the same report version, data access, active schedule and scheduled AI enabled. An unavailable notice has `object: null` and its answer endpoint returns 404.

For a current `dashboard_ready` notice, `object` identifies the dashboard and `detail.view` contains the saved preset query. Append a question mark and the nonempty query to the dashboard address. When the delivery is unavailable, `object` is null and `detail` is absent.

If `summaryAvailable` is true, `GET /api/inbox/:id/answer` returns the latest dashboard summary as `answer` and `answeredAt`. Use the notice ID. The list omits the text. A changed report version, missing chart access or expired summary returns 404 on read. The dashboard link has its own access check.

For a current `alert_fired` notice, `object` names the live report and `detail` includes `measure`, `rule` and the crossing `numbers`. If the current account, report, schedule and recent check no longer match, `object` is null and `detail` is absent. A `job_failed` notice carries only `kind`, `runId` and `reason` in `detail`.

Every signed-in person can use these routes. Responses are private and use `Cache-Control: no-store`. Each GET also supports HEAD.

| Method and path | Result |
| --- | --- |
| `GET /api/inbox` | `{items, viewAs}`, up to 50 notices in descending ID order. Use `?before=ID` with the last item to continue. |
| `GET /api/inbox/:id/answer` | `{answer, answeredAt}` for the owner’s latest answer, up to 24 hours old. Render the answer as plain text. Opening it does not change read state. |
| `GET /api/inbox/unread` | `{count, viewAs}`, with a count capped at 100. |
| `POST /api/inbox/read` | 204. Send `{"ids":[3,4]}` for 1–100 IDs or `{"through":4}` to include every item up to that ID. Requires the usual CSRF token and origin. |

IDs are positive integers. Unknown and foreign IDs have the same effect. In view-as mode reads return an empty inbox, a zero count and `viewAs: true`. Writes return 409. A notice has an ID, kind, repetition count, `updatedAt`, nullable `readAt` and an `object` with kind, ID and name. The object is null when deleted or inaccessible. A repeat share while unread advances the notice ID, so marking a previous page as read cannot dismiss it.
