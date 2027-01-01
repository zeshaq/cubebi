# Schedules and worker

The optional worker provides dispatch, retry and recovery for CubeBI jobs. The worker alone leaves unregistered schedules untouched. Enable the [standalone delivery overlays](/runbooks/standalone) to run personal report and dashboard schedules with local Keycloak and PostgreSQL.

## Where to check for a notification

- **SMTP email** goes only to the schedule owner's verified address. For a report it links to the live report. For a dashboard, choose an Inbox reminder or, if enabled, [PDF, PNG or CSV files](#receive-a-dashboard-file-by-email).
- The private [Inbox](/guide/inbox) can show one summary to the owner when a top-level job fails with no retry left. It lists the job kind, run number and reason. Child runs and intermediate retries produce no notices. An empty Inbox does not confirm delivery.
- [Report alerts](/guide/report-alerts#daily-checks) support private daily checks with the optional alerts overlay. A new match sends one linked Inbox notice. **Check now** runs separately and stays silent.

## Choose a delivery time

For reports, dashboards and recurring questions, pick **Daily**, **Weekly** or **Monthly** under **Repeat**. Set the local time and time zone. Weekly schedules need at least one day. Monthly schedules use the last day of shorter months, so choosing the 31st gives you a month-end delivery. Review the summary before saving. The next run appears after you save.

## Schedule a dashboard

On a standalone installation with the [delivery worker](/runbooks/standalone#test-dashboard-links-locally), any reader of a published dashboard can schedule a private Inbox link.

1. Open the dashboard in its normal view. Set the controls, date range and tabs you want. Leave editing, presentation and View As first. Reset any temporary chat view.
2. Choose **Schedule** beside the presets. Choose a repeat interval, time and time zone. To get a reminder at your verified address, select **Email an Inbox reminder** if available. On installations that offer attachments, select **Email me** and leave **Reminder only** selected. Choose **Save schedule**. Saving again replaces the previous controls and invalidates earlier Inbox links.
3. Choose **Run now** for an extra delivery using the saved view. The dialog shows the manual outcome separately from the latest scheduled run. Choose **Refresh** if the worker takes longer to finish.
4. Open **Dashboard ready** in your [Inbox](/guide/inbox#dashboard-links). The dashboard uses live data, your current permissions and the saved controls. A relative date range moves with the date.
5. With download access and the renderer enabled, you can also [export the scheduled view](/guide/downloads#download-a-scheduled-view) from your Inbox.

Email is off by default. A reminder carries only a sign-in link to your Inbox. It omits dashboard names, filters, rows and files. If email becomes unavailable, clear the reminder and save again to continue with Inbox delivery alone. A failed mail submission fails the run. A message may already have reached the relay if the worker failed during the final Inbox update. Check your mail and the run status before choosing **Run now** again.

Use **Remove schedule** to stop deliveries and cancel a queued request. Let a running request finish first. Removal remains available when the worker is off. If your account, access or the published dashboard changes, reload the dashboard, review the controls and save again. Clear some controls if the current view is too long to save.

Dashboard, report and question schedules share a limit of 20 per person. Each dashboard schedule has one owner. Keep your own link private. Its address can contain filter values.

## Send an Inbox link to colleagues

Explorers, Developers and Admins can add up to 19 other people to a published dashboard schedule on a standalone installation.

1. Under **Schedule**, expand **Other Inbox recipients**. Enter the exact username of someone who has signed in to this installation. Choose **Find**, check the name and choose **Add**. Repeat for each person.
2. Review the list and choose **Save schedule**. Removing a name takes effect when you save. If the list changed in another tab, close and reopen the dialog first.
3. Choose **Run now** or wait for the scheduled time. Shared schedules allow one manual run every five minutes. Choose **Refresh** to check again.

Only people who can view the dashboard receive a [link in their own Inbox](/guide/inbox#dashboard-links). It opens the published dashboard with each person’s own permissions. Adding someone does not grant access. Your controls, private summary, email reminder and attachments stay yours. Each reader can set up a personal schedule for their own view.

Readers can leave permanently. The list shows the names you chose, even if someone left or lost access. A successful run confirms your own delivery. It does not tell you who else received a link. If you lose permission to name people, choose **Remove all** to save a personal schedule.

## Receive a dashboard file by email

An administrator can [enable scheduled files](/runbooks/standalone#test-scheduled-files-locally) for standalone PostgreSQL. Use an Explorer, Developer or Admin account with permission to download. You need access to every published chart. The dashboard must have 1 to 40 charts backed by JSON reports. An unreadable report or a SQL report makes the dashboard ineligible, even if it is on another tab.

1. Check the dashboard, its controls and your account address. Choose **Schedule → Email me**.
2. Under **Dashboard email**, choose **PDF**, **PNG** or **CSV per visible tile**. For CSV, expand the file count to review the chart names and filenames. Review your address, then choose **Save schedule**. **Run now** sends a copy using the saved settings. Changing a setting in the dialog takes effect only after you save.
3. The file shows the saved view with the data you could see when the job ran. Open the Inbox link to see current data instead. A PDF includes up to 500 rows per table and a PNG up to 100. For CSV, the whole set of files and its transfer encoding must fit within 10 MiB. A PDF or PNG has the same size limit.
4. To stop sending files, choose **Reminder only** or clear the email checkbox and save. You can remove the schedule even if the feature was switched off.

**CSV per visible tile** sends one email with a separate spreadsheet file for each chart on the selected tabs. For example, `tile-7.csv` might contain the Top products table. Each file includes all rows loaded for that chart, up to the query limit, even those beyond the table preview. An empty result produces a header row. Any comparison with all rows is excluded. Masked values stay blank.

If a chart cannot load or the saved set of visible charts no longer matches, the worker sends no files. Open the right tabs, review the list and save again. To get just one chart on demand, [download that tile](/guide/downloads#save-the-rows-from-one-tile).

**Anyone who gets a copy can read it.** Revoking access cannot recall a file. For sensitive dashboards, use Inbox links so access is checked when opened. The email contains no AI summary.

If your account address, access, dashboard or reports change, open the current dashboard and review the schedule again. A stale tab cannot approve a different attachment. If a run fails, check your mailbox before requesting another copy. An unavailable renderer or failed relay can fail the run. A message may also arrive before a later Inbox update fails.

## Add a private dashboard summary

With [scheduled AI enabled](/runbooks/standalone#enable-scheduled-ai-on-a-development-copy), an Explorer, Developer or Admin can request a short analysis with a dashboard link.

1. Choose **Schedule** on the published dashboard. Expand **Preview dashboard details** to check the titles, visible fields and control values. These can include private filter values. Check the provider and row limit.
2. Select **Include a private AI summary**, then **Save schedule**. The option starts off. Each scheduled or manual run uses AI budget, including while you are signed out.
3. In the Inbox, choose **Read summary** above the download buttons. Verify figures in the dashboard. The model requests data separately and may miss chart-specific calculations or filters. Only the latest result is available for up to 24 hours.

You need access to every chart. A dashboard must contain 1 to 40 published charts, each with a JSON report and at least one visible field. A report change can require you to reopen the dashboard, review the preview and save again. If the provider changes, review it before saving. To keep only the link, clear the checkbox and save. An optional email reminder never includes the summary.

## Schedule a question

Ask a question regularly without creating a report. An Explorer, Developer or Admin can do this on a standalone installation with [scheduled AI enabled](/runbooks/standalone#enable-scheduled-ai-on-a-development-copy).

1. Sign in as yourself and open the full **Chat** page. Choose **Schedule question**.
2. Write a self-contained question of up to 1,000 characters. For example, “Which product categories grew the most last month compared with the previous month?” Each run starts fresh. It cannot see your current chat, unsent draft or shared dashboard.
3. Choose the frequency, local time and time zone. Review the named provider and row limit. Each run can send the question, metadata, SQL and query results while you are signed out and counts toward your [AI spending limits](/guide/ai-usage).
4. Choose **Save schedule** to start recurring runs. To request an extra run of the saved settings, choose **Run now**. Check **Refresh** before resubmitting a request whose outcome is uncertain.
5. Look for **Scheduled question answered** in your [Inbox](/guide/inbox#recurring-questions). Verify important figures against the data.

You can have one recurring question per account. Saving a replacement ends access to its previous answer. Review and save again after an AI provider change. If your role, groups or country change, the worker stops the schedule when it detects the change. Review your new access and enter the question again to restart.

To stop the question, choose **Inbox → Schedule question → Remove schedule** and confirm. This also works when AI is disabled. A queued run can be cancelled. Wait for a running request to finish. Deleting a chat does not stop a schedule.

## Schedule a report

1. Sign in as yourself, end **View as**, then choose **Reports → Schedule** beside a saved Cube query you can view. Semantic SQL reports are excluded.
2. Pick a repeat interval, time and time zone. Select **Email report link**, enter an **AI prompt** of up to 1,000 characters or choose both. Viewers can use email only. The available channels depend on your installation.
3. Choose **Save schedule**. Each person can have one schedule per report and up to 20 schedules overall. A schedule the worker has stopped for lost access no longer uses a slot. Saving again replaces an idle schedule and clears the previous answer.
4. Choose **Run now** for an extra run or wait for the next scheduled time. The dialog follows that request and shows its outcome separately from a missed scheduled run. Choose **Refresh** if the check times out or after the one-minute wait between requests.
5. Choose **Remove schedule** to stop future runs and cancel any queued run. If a run has started, wait for it to finish before removing the schedule. An accepted run blocks replacement until it finishes or you cancel it.

A manual run expires if it has waited **more than six hours** since acceptance, including time before the worker started or while the run was queued. At exactly six hours it can still start. A scheduled run keeps its own due time and can be skipped if it overlaps the extra run. A paused or stopped schedule shows its reason. It has no upcoming run until reactivated.

The schedule belongs to the person who saved it. The worker checks the current account and report permissions at run time. Delivery jobs have no automatic retry.

If the directory confirms that your account is disabled, the worker stops the schedule on the first affected run. The same applies if you lose report access. After access returns, review your settings and choose **Save schedule** again. Re-enabling the account alone leaves the schedule stopped. If the worker cannot reach the directory, the run fails and the next scheduled time remains eligible unless the schedule has reached the failure limit.

When you select both channels, the worker checks the email configuration and address first. It runs the AI analysis and saves the answer before sending the link. A failed analysis prevents the email. A mail failure can leave the answer available in the app.

An AI prompt starts a fresh analysis under your access rules and [AI limits](/guide/ai-usage). Report data can reach the provider shown when you save. Choose **Read answer** in the [Inbox](/guide/inbox#private-report-answers) after a successful delivery or reopen **Schedule** for the private answer. It is available for up to 24 hours while your report version, role, groups and country still match and AI is enabled. Anyone else sharing the report has their own schedule and results.

Each AI schedule keeps its saved provider. Earlier schedules use Anthropic. If the administrator switches providers, review the new destination under **Schedule** and choose **Save schedule** again to allow future runs. Until then, the schedule cannot send data to the new provider.

## Run a prompt only when a condition holds

To ask for an explanation only when a number changes, start with a saved report that supports [report alerts](/guide/report-alerts). For example, choose total revenue without splitting it by product. In **Reports → Schedule**, leave **Email report link** unchecked, enter an AI prompt and select **Only when a condition holds**. Choose a measure and a rule. Review the provider and schedule before saving.

An **Above** threshold of 20 skips the analysis at 20. At 21 the worker sends the rule, checked values, prompt and bounded report data to the approved provider and delivers the answer to your [Inbox](/guide/inbox#private-report-answers). Each matching check can incur a charge, even if the last check also matched. **Run now** uses the same rule.

**Last condition check** explains when the worker skipped analysis. A false condition or insufficient data makes no model request and clears the previous answer. A skipped analysis counts as a completed check. A failed query or a spending refusal fails the run.

A time series uses complete periods in the report’s time zone. For a single total, a change rule needs a previous observation and an unusual-value rule needs at least eight. This schedule keeps its own history, separate from alerts. Saving again resets it. If your role, groups, country or report version changes, review and save the condition again. To remove the condition while keeping the prompt, clear the checkbox and save. The prompt will then run on every occurrence.

## Preview a schedule

On an updated development stack run the following from the project root to see the next five times.

```sh
docker compose exec platform node dist/schedule-main.js preview '{"every":"week","days":[1,2,3,4,5],"time":"09:00","timeZone":"Asia/Dhaka"}'
```

Use `UTC` or a named zone such as `Europe/Berlin`. Hourly schedules take a minute from 0 to 59. Daily schedules use a 24-hour time. Weekly schedules add weekday numbers from Monday (1) to Sunday (7). Monthly schedules add a day from 1 to 31, using the last day of shorter months.

Preview returns UTC and local times. Daily, weekly and monthly times in a clock gap move forward by the gap. When a clock repeats a time they use the first occurrence. Hourly schedules follow the actual hours.

## Operate the worker

Use the same revision for the platform and worker. Build the platform image and run migrations first. The commands below start the worker alone. For active deliveries use the [combined Compose commands](/runbooks/standalone).

```sh
docker compose -f docker-compose.yml -f docker-compose.worker.yml up -d --wait worker
docker compose -f docker-compose.yml -f docker-compose.worker.yml ps worker
```

A healthy worker has ticked or checked its standby lock within the last minute. Only the worker holding the database lock dispatches jobs. It checks for up to two jobs about every 20 seconds once the previous batch finishes. At most two jobs run at once and only one per person. Busy queues can delay starts by several ticks. Stagger scheduled times when prompt delivery matters.

For repeatable jobs, the worker retries after one and five minutes, with at most three attempts. Delivery jobs and daily alerts get one attempt. Each attempt has a five-minute deadline. Five consecutive failures stop a schedule.

For an existing schedule, an operator with local container access can pause or resume future runs. Replace 42 with its numeric ID. Pausing leaves dispatched deliveries alone. A daily alert must still be active to publish its result. Resume calculates the next time from the current database clock. A stopped schedule cannot be resumed this way.

```sh
docker compose exec platform node dist/schedule-main.js pause 42
docker compose exec platform node dist/schedule-main.js resume 42
```

To test worker operations with synthetic jobs in an isolated PostgreSQL container, build the platform with Node 22 and run `./scripts/test-worker.sh`.

## Check delivery after a restart or restore

For standalone HTTPS, [stop the worker and entry](/runbooks/version-upgrade#stage-the-isolated-restart) before recovery. Keep both stopped while [matching receipts](/runbooks/version-upgrade#reconcile-delivery-receipts). Never replay a confirmed delivery. For standalone v1.0, each replay, cancellation or schedule change during recovery needs explicit owner approval.

On the base stack, stop the worker before [restoring data](/runbooks/backup-restore). Reconcile outstanding sends before restarting it. Backups omit the queue. On restart the worker rebuilds dispatch entries from stored runs. After downtime only the latest due time within six hours is eligible for catch-up. The missed count is capped at 1,000.

After reconciliation and restart, verify delivery in the app and with the recipient.

1. Check worker health and confirm the [delivery overlays](/runbooks/standalone#check-a-missing-delivery) are active. In [Jobs](#view-jobs), open **Schedules** and check the next time, last result and runs. A paused or stopped schedule has no next run.
2. Match the scheduled time to its run, accounting for the browser and schedule time zones. Have the owner choose **Refresh** in **Reports → Schedule** to check the manual request separately. A scheduled run marked missed with `still_running` can overlap a successful **Run now** request, as seen in [standalone acceptance testing](/runbooks/standalone-v1-assessment).
3. Have the owner check the mailbox before requesting another run. A connection loss can follow a successful send, and restored records cannot establish what was sent after the backup.

## Preview in the browser

An Explorer, Developer or Admin can open **Reports → Preview schedule**. Select a frequency and time zone, enter the local time or minute, then choose **Show next five runs**. The preview includes UTC offsets and explains adjustments for clock changes and short months. Editing a field clears the old times. Press Escape to return to the report list. No job is created.

## View jobs

Admins can open **Jobs** (`#/jobs`) to see runs and schedules, newest ID first. Choose **Schedules** to check the next time and last result, then open a schedule’s runs. Open child runs to see individual outcomes. Times use the browser’s local zone. A schedule description uses its configured zone.

The owner name comes from the most recent sign-in record and can be unavailable. The page omits target names, data, and raw errors. It is read-only. Use the [worker commands](#operate-the-worker) to pause or resume a schedule.

The admin endpoint `GET /api/admin/jobs` returns up to 25 items and a `next` cursor. Set `before` to that cursor for older entries. Use `view=schedules` for schedules, or `view=runs` (default) for top-level runs. Filter runs with either `schedule` for one schedule or `parent` for one run’s children.
