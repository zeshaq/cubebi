# Schedules and worker

The optional worker provides dispatch, retry and recovery for CubeBI jobs. The worker alone leaves unregistered schedules untouched. Enable the [standalone delivery overlays](/runbooks/standalone) to run daily report schedules with local Keycloak and PostgreSQL.

## Schedule a report

1. Sign in as yourself, end **View as**, then choose **Reports → Schedule** beside a saved Cube query you can view. Semantic SQL reports are excluded.
2. Pick a daily time and zone. Select **Email report link**, enter an **AI prompt** of up to 1,000 characters or choose both. Viewers can use email only. The available channels depend on your installation.
3. Choose **Save schedule**. Each person can have one schedule per report and up to 20 schedules overall. A schedule the worker has stopped for lost access no longer uses a slot. Saving again replaces an idle schedule and clears the previous answer.
4. Choose **Run now** for an extra run or wait for the next daily time. The dialog follows that request and shows its outcome separately from a missed daily run. Choose **Refresh** if the check times out or after the one-minute wait between requests.
5. Choose **Remove schedule** to stop future runs and cancel any queued run. If a run has started, wait for it to finish before removing the schedule. An accepted run blocks replacement until it finishes or you cancel it.

A manual run expires if it has waited **more than six hours** since acceptance, including time before the worker started or while the run was queued. At exactly six hours it can still start. A daily run keeps its own due time and can be skipped if it overlaps the extra run. A paused or stopped schedule shows its reason. It has no upcoming run until reactivated.

The schedule belongs to the person who saved it. The worker checks the current account and report permissions at run time. Email goes only to that person's verified address and contains a sign-in link to the live report. The report shows current data when opened. A delivery attempt can have sent a message even if the worker subsequently loses its connection, so check the mailbox before requesting another run. Delivery jobs have no automatic retry.

When you select both channels, the worker checks the email configuration and address first. It runs the AI analysis and saves the answer before sending the link. A failed analysis prevents the email. A mail failure can leave the answer available in the app.

An AI prompt starts a fresh analysis under your access rules and [AI limits](/guide/ai-usage). Report data can reach the provider shown when you save. Reopen **Schedule** for the private answer. It is available for up to 24 hours while your report version, role, groups and country still match and AI is enabled. Anyone else sharing the report has their own schedule and results.

Each AI schedule keeps its saved provider. Earlier schedules use Anthropic. If the administrator switches providers, review the new destination under **Schedule** and choose **Save schedule** again to allow future runs. Until then, the schedule cannot send data to the new provider.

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

A healthy worker has ticked or checked its standby lock within the last minute. Only one worker owns the database lock. It checks every 20 seconds. Two jobs can run at once, with a limit of one per person. After downtime, only the latest due time within six hours runs. A missed count is capped at 1,000. Repeatable failures retry after one and five minutes, with at most three attempts. The deadline per attempt is five minutes. Five consecutive failures stop a schedule.

For an existing schedule, an operator with local container access can pause or resume future runs. Replace 42 with its numeric ID. Pause leaves work already dispatched alone. Resume calculates the next time from the current database clock. A stopped schedule cannot be resumed this way.

```sh
docker compose exec platform node dist/schedule-main.js pause 42
docker compose exec platform node dist/schedule-main.js resume 42
```

Stop the worker before [restoring data](/runbooks/backup-restore). The worker rebuilds dispatch entries from stored runs on restart. To test worker operations with synthetic jobs in an isolated PostgreSQL container, build the platform with Node 22 and run `./scripts/test-worker.sh`.

## Preview in the browser

An Explorer, Developer or Admin can open **Reports → Preview schedule**. Select a frequency and time zone, enter the local time or minute, then choose **Show next five runs**. The preview includes UTC offsets and explains adjustments for clock changes and short months. Editing a field clears the old times. Press Escape to return to the report list. No job is created.

## View jobs

Admins can open **Jobs** (`#/jobs`) to see runs and schedules, newest ID first. Choose **Schedules** to check the next time and last result, then open a schedule’s runs. Open child runs to see individual outcomes. Times use the browser’s local zone. A schedule description uses its configured zone.

The owner name comes from the most recent sign-in record and can be unavailable. The page omits target names, data, and raw errors. It is read-only. Use the [worker commands](#operate-the-worker) to pause or resume a schedule.

The admin endpoint `GET /api/admin/jobs` returns up to 25 items and a `next` cursor. Set `before` to that cursor for older entries. Use `view=schedules` for schedules, or `view=runs` (default) for top-level runs. Filter runs with either `schedule` for one schedule or `parent` for one run’s children.
