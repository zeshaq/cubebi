# Inbox

The **Inbox** page, first in the Look group of the navigation, lists direct shares, dashboard links, private report answers, new daily alert matches and failed jobs. The navigation shows
the number of unread items, in the name of the entry and, when the navigation is narrow, in the bar.

## Shared with you

An item appears when someone shares a report, dashboard or folder with you by name and you get access to it. It says
what was shared and, when the same thing is shared with you again while the item is still unread, how many times.
It does not say who shared it.

Opening an item marks it as read and takes you to the report, dashboard or folder. **Mark all as read** marks as read
every item up to and including the newest one shown, even on older pages.

The list is newest first. The unread count refreshes when you change pages or return to this tab. In standalone
CubeBI, quick moves between dashboards share a count refresh within ten seconds. Opening the Inbox, marking items
as read or returning to the tab still requests a count immediately.

## Dashboard links

If you [requested a private summary](/guide/jobs#add-a-private-dashboard-summary), choose **Read summary** to see the analysis above the download buttons. **Hide summary** clears it from the page. The latest result is available for up to 24 hours. CubeBI checks the dashboard and every chart again when you open it. A report change can hide the summary even when the link still works. Downloads use current data and omit the summary.

Your own [scheduled dashboard](/guide/jobs#schedule-a-dashboard) appears as **Dashboard ready**. Open it to see the saved view with current data. Each tile still requires access.

If someone else scheduled it, the link opens the published dashboard with your own access. You receive no private filters, files, emails or AI answers from that person. To get your own view or attachments, [create a personal schedule](/guide/jobs#schedule-a-dashboard).

Choose **Leave schedule** and confirm to stop links to this dashboard from this sender permanently. You can leave even if you have lost access and the name is hidden. This also marks the matching entries read. If the sender has already replaced the schedule, use the latest entry. Recreating a schedule cannot undo your choice.

A dashboard email reminder takes you to this page. Sign in as the person who saved the schedule. The [reminder preference](/guide/jobs#schedule-a-dashboard) is off by default and the message includes no dashboard details. If you chose a [dashboard attachment](/guide/jobs#receive-a-dashboard-file-by-email) instead, the PDF, PNG or CSV files are in your email. The Inbox keeps the link.

If downloads are enabled and you have permission, choose [PDF or PNG](/guide/downloads#download-a-scheduled-view) to export the saved view with current data. A successful download also marks the notification as read.

To [save one tile as CSV](/guide/downloads#save-the-rows-from-one-tile), open the dashboard, check its filters and choose **CSV** on the tile. This action needs download permission and works even if image downloads are off.

A removed or replaced schedule invalidates older links. A paused or stopped schedule, lost access, a changed data role, group or country, or a new published version can also make a link unavailable. In that case the Inbox hides the dashboard name and controls.

## Private report answers

After your [scheduled report prompt](/guide/jobs#schedule-a-report) succeeds, choose **Read answer** beside **Report answer**. You can also follow the report name to check the result against current data. **Hide answer** clears the text from the page. Each time you reopen it, CubeBI checks your access again.

Only the latest answer for that schedule is available, for up to 24 hours. A new answer, a changed report, lost access or a removed schedule makes the old item unavailable. You also need an active schedule, matching role, groups and country, and scheduled AI enabled. Sharing the report does not share the answer.

## Recurring questions

For a [scheduled question](/guide/jobs#schedule-a-question), choose **Read answer** beside **Scheduled question answered**. Only the latest answer is available, for up to 24 hours. **Hide answer** clears it from the page. Each read checks your current access and makes no model call.

Choose **Schedule question** at the top of the Inbox to manage an existing schedule. You can remove it even if Chat is disabled. Removing it deletes the question and makes its earlier answers unavailable.

## Daily report alerts

A new [daily match](/guide/report-alerts#daily-checks) shows the report, measure and size of the crossing. Open it to see the current report. Its data may have changed since the check. Manual checks send no notices.

The Inbox retrieves the numbers from your last 30 daily outcomes. If the matching check has expired, the schedule has been paused, stopped or removed, or the report query or your access no longer matches, you see **This alert is no longer available.** The entry has no link or numbers.

## Job failures

When a top-level run fails and won’t retry, its owner receives one notification with the job kind, run number and reason. It contains no content title, link or raw error. Individual child runs and intermediate retries do not send notices.

With [standalone delivery](/guide/jobs) enabled, check **Reports → Schedule** for the result of your request.
A missed scheduled run or an email-only delivery can leave the Inbox empty. If email failed after the analysis finished, the schedule may still hold the answer.

## When access changes

The name of a report, dashboard or folder is looked up when you open the Inbox, with the access you have at that
moment. If the thing has been deleted, or you no longer have access to it, the item stays but shows no name.

Sharing with a group or with everyone makes no item: CubeBI does not know who that is. Raising the level of access
you already have, and sharing something with yourself, make no item either.

## View as

While an admin is viewing as another role, the Inbox is empty and says that this is not the context's inbox. Nothing
can be marked as read, and nothing is. Stop viewing as to see your own inbox.

## What the Inbox does not keep

Items are hints, not a record. An item older than 90 days goes, and a person keeps only the newest 500 items. The
audit log is the record of what was shared.
