# The audit log

For admins. CubeBI writes down who signed in and out, who changed or moved which report, folder or dashboard, who was given access to one, who was refused something
by their role or because it was not shared with them, and every use of ["View as"](/guide/view-as). The page **Audit log** (in the navigation under "Manage") lists
these records, newest first, and lets you search them. People with another role do not see the page, and its address answers
"Your role does not allow this"; so does an admin who is viewing as a lower role, until they stop.

## Search

Fill in what you know and choose **Search**. All the filters you fill must hold; the ones you leave empty do not count.

| Filter | What it does |
|---|---|
| Name | A part of the username, in capitals or not: `ann` finds `Joanna`. Every character counts as itself, so `%` and `_` are no wildcards |
| Subject | The person's identifier, whole. It stands beside the name in the list: copy it from there. It stays the same when a username changes |
| Action | What happened, for example `sign-in` or `report.delete` |
| Outcome | `ok`, `refused` (by the person's role, or because the content was not shared with them) or `failed` (a sign-in that could not be completed) |
| From, To | A time in your browser's time zone. "From" is part of the window, "To" is not: from the 1st at 00:00 to the 2nd at 00:00 is exactly one day |
| Show | How many records at most: 25, 50, 100 or 200 |

When more records match than are shown, the page says **"Only the newest … records are shown, and there are more"**. There is
no second page: narrow the time or another filter. Without that line you see everything that matches.

## What a record says

| Column | Meaning |
|---|---|
| Time | When, in your browser's time zone |
| Person | The username at that time, and the subject |
| Action, Outcome | What happened, and how it ended |
| Object | The kind and number of the report, folder, dashboard or tile; for a refusal, the route that was refused |
| Detail | A few fixed facts: the reason a session ended, the role a refusal was decided with, how many tiles a delete removed, the folders of a move, who got which access, or the context of a "View as" |

Every action and its details are in the [reference](/reference/configuration#audit-log).

## Model draft saves

On standalone installations, filter **Action** to `model.draft.save` to find the administrator, time, view and revision of a shared model draft save. The record excludes YAML and query results. Use [Revision history](/guide/semantic-model#review-earlier-drafts) in the model editor to see the changes. Earlier saves made before this action was added still appear in revision history.

For [model review](/guide/semantic-model#review-and-publish-a-model-change), filter on `model.review.submit`, `model.review.approve`, `model.review.reject` or `model.review.publish`. Compare the actor, view and revision across records. Publication means an administrator released the candidate for Git review. Git commits, merges and deployments have their own histories.

Viewing, validating or loading a revision into the editor leaves the shared draft unchanged. Only a successful **Save draft** records this action.

## What it does not say

- **Not what was in it.** A record names a report by its number. It holds no name of a report, no query, no data, no password and no
  IP address. A deleted report's number leads nowhere.
- **Not where something was moved before December 2026.** Such a move is an ordinary `report.update`, `dashboard.update` or
  `folder.update`. Since then it is `report.move`, `dashboard.move` or `folder.move`, with the numbers of the old and the new folder.
- **Not which rule refused.** A refusal does not say whether the role or the content's access decided.
- **Reports were charts** until December 2026. Records from then say `chart.create`, `chart.update` or `chart.delete`: choose
  those actions to find them. New records say `report.…`.
- **Not every refusal.** The same refusal of the same sign-in is written once a minute at most. A sign-out, an ended session, a
  failed sign-in and a refusal still happen when their record could not be written, so a missing record proves nothing.
- **Not wrong passwords.** They stay at the sign-in service and never reach CubeBI.
- **Not who has access today.** `report.grant`, `dashboard.grant` and `folder.grant` say what one person (by their subject), group or everyone was
  given, and what they had before. What people had when permissions arrived in December 2026 has no record.
- **Not changes of people.** Roles, groups and countries are changed in Keycloak's admin console, which keeps
  [events of its own](/decisions/0032-audit-log#keycloak-s-admin-events-task-1-7-3).
- **Not who read the log.** A search is not written down.
- Queries are in the query log, which Developers can read through the API (`GET /api/query-log`). It names each person by the username of
  their latest sign-in in this log.

Records are kept for good. Nobody can change or delete one in CubeBI; a restore of a backup puts the log back to the
backup's time.

More: why it works this way in [ADR 0032](/decisions/0032-audit-log), the route and its rules in the
[reference](/reference/configuration#the-search), the protections on the [security page](/guide/security#the-audit-log).
