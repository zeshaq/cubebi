# Size a standalone CubeBI deployment

Use this guide for a single host running CubeBI and its local PostgreSQL database. Count concurrent users as active dashboard sessions. A dashboard view can issue several queries, and scheduled refreshes add load independently of user count.

Plan initially for eight users with time between interactions. Confirm response times
and resource headroom on the proposed host. Keep the request limits in place.
Repeat the [mixed workload](version-upgrade#replay-dashboard-traffic) for at least
eight hours at sixteen sessions before considering a larger target. Include rapid,
synchronised opens as a separate stress case. Measure p95 from the dashboard click to the final paint and from list navigation
to the same paint. The second interval includes any wait for the link. Report both
with queue, database and rendering observations. Do not count an absent timing as zero.

See the [single-host workload measurements](standalone-v1-assessment#workload) for the isolated candidate. Repeat them on the intended host before changing the planning assumption.

## Provisional starting hosts

These are estimates for the first rehearsal with a small dataset similar to the seeded copy. They are neither minimum requirements nor capacity ratings. SSD space is free space before installing the stack. Increase it when the storage budget below exceeds the estimate.

| Concurrent users to rehearse | Host vCPU | Host RAM | Free SSD space |
| ---: | ---: | ---: | ---: |
| 1 | 4 | 16 GiB | 50 GiB |
| 8 | 8 | 24 GiB | 75 GiB |
| 16 | 12 | 32 GiB | 100 GiB |

The short [local upgrade replay](version-upgrade#replay-dashboard-traffic) recorded 3, 48 and 96 successful views with zero failures at 1, 8 and 16 sessions respectively. The p95 API latencies were 1040, 1329 and 2049 ms. The runs used a seven-tile dashboard, shared the host with other tests and used progressively warmer caches. They excluded sign-in and browser painting. Use them to choose replay levels. They do not establish resource requirements or sustained capacity.

## Try the pilot profile

On a prepared, isolated copy, append `-f docker-compose.pilot.yml` to the usual Compose files. For a base copy run

```sh
docker compose -f docker-compose.yml -f docker-compose.pilot.yml up -d --wait
```

The profile caps Cube API concurrency at 4 with a database pool of 12. Cube refresh uses concurrency 2, a pool of 8 and one refresh worker slot. Cube Store gets 2 CPUs and two event loop threads. Base settings remain available by omitting this overlay and running the copy's usual Compose command again. Keep the same project, network, volumes and other overlays across comparisons.

On 26 December 2026 an isolated PostgreSQL copy ran ten waves at each level after a warm-up. One synthetic developer identity queried units by country with a Germany restriction through Cube's load API. Every response contained only the expected country. Each configuration completed 250 requests. The table gives nearest-rank p95 in milliseconds.

| Concurrent requests | Requests per configuration | Base | Pilot |
| ---: | ---: | ---: | ---: |
| 1 | 10 | 55 | 73 |
| 8 | 80 | 132 | 127 |
| 16 | 160 | 148 | 179 |

This short single-query check ran the pilot first on a shared host. It excludes browser sessions, varied queries and sustained refresh contention. Keep base settings unless a representative replay confirms the smaller limits meet the installation's targets. Use the [local counters](monitoring) to identify pool pressure.

## Budget shared resources

- The Compose CPU and memory ceilings are 2 CPUs and 2 GiB for PostgreSQL, 4 CPUs and 4 GiB each for Cube API, Cube refresh and Cube Store, 2 CPUs and 1 GiB for platform, 2 CPUs and 1.5 GiB for Keycloak, and 2 CPUs and 0.5 GiB for the proxy. Startup jobs have separate ceilings. The long-running ceilings add up to 20 CPUs and 17 GiB. They are limits, so the provisional hosts rely on services peaking at different times. Leave room for the OS, Docker and filesystem cache. Watch both host pressure and container throttling or memory limits. A larger host alone will not relieve a service that has reached its ceiling.
- Measure the raw dataset and its growth over the planning period. Measure PostgreSQL table and index sizes after a representative import, including warehouse, app and identity data. Project their growth from that footprint and include any raw files staged on the host. Allow for WAL, temporary query and import files, Cube Store data and overlap when pre-aggregations rebuild. Include Docker images, rotated container logs, retained database query logs and temporary backup and restore space. Budget retained backups on their destination filesystem and count local staging against local space. Compare the projected peak with actual free space on each filesystem and keep a reserve for unexpected growth.
- Check PostgreSQL's effective `max_connections` and reserved slots. Budget the sum of configured pool maxima across processes, including 10 per platform pool, 6 per worker pool if the worker runs (one connection holds its leader lock), a separate pg-boss pool for the active worker (allow another 10 at the default), and 20 per Keycloak instance. Verify the effective pool limits for Cube API and Cube refresh separately. Allow for concurrent backup, migration, administration and monitoring sessions. Keep ordinary demand below the non-reserved slots with spare room. Check observed sessions and pool waits before increasing any pool. More active queries can consume more memory and increase CPU and disk contention.
- Cube API handles interactive requests while the refresh worker builds pre-aggregations. Both share PostgreSQL and Cube Store. Measure interactive traffic alone and again while refresh runs. If overlap breaches the latency or refresh window, try moving refresh to quieter hours or reducing overlapping work using settings verified for the installed version. Include imports and backups in the overlap test when they can coincide with traffic.

## Measure and roll back on an isolated copy

1. Record the revision, image digests, host resources, effective service limits, pool sizes and refresh schedule. Use separate volumes, ports and credentials for the copy. Seed it with representative data or restore approved data using the [backup and restore runbook](backup-restore). Verify that you can restore the baseline on the copy before changing it.
2. Set acceptable dashboard p95 latency, failure rate, refresh completion time and spare disk before the run. Follow the [dashboard replay procedure](version-upgrade#replay-dashboard-traffic) with 1, 8 and 16 distinct sessions. Use representative dashboards, filters and roles. Repeat with cold and warm caches, and run long enough to include a full refresh cycle and any expected overlapping jobs. Measure sign-in and browser rendering separately if they are part of the operator's targets.
3. Record latency, throughput and errors alongside host and container CPU, throttling, memory, restarts, disk space and I/O wait. Track PostgreSQL sessions, pool waits, query waits, WAL and temporary file growth, plus Cube refresh duration and backlog. Change one resource or scheduling setting at a time on the copy and repeat under matching conditions.
4. Stop the replay if it exceeds the agreed limits or threatens the copy's free-space reserve. Restore the recorded settings and restart only the copy. If the run changed persisted state needed for comparison, restore the saved baseline into isolated volumes. Verify sign-in, dashboard results and refresh completion, then repeat the baseline replay. Keep live services and volumes outside the rehearsal.
