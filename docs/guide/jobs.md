# Schedules and worker

The optional worker provides dispatch, retry and recovery for CubeBI jobs. The initial release has no registered job types. It leaves unregistered schedules alone. Scheduling real reports, delivering messages and evaluating alerts require later handlers.

## Preview a schedule

On an updated development stack run the following from the project root to see the next five times.

```sh
docker compose exec platform node dist/schedule-main.js preview '{"every":"week","days":[1,2,3,4,5],"time":"09:00","timeZone":"Asia/Dhaka"}'
```

Use `UTC` or a named zone such as `Europe/Berlin`. Hourly schedules take a minute from 0 to 59. Daily schedules use a 24-hour time. Weekly schedules add weekday numbers from Monday (1) to Sunday (7). Monthly schedules add a day from 1 to 31, using the last day of shorter months.

Preview returns UTC and local times. Daily, weekly and monthly times in a clock gap move forward by the gap. When a clock repeats a time they use the first occurrence. Hourly schedules follow the actual hours.

## Operate the worker

Use the same revision for the platform and worker. Build the platform image and run migrations first.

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
