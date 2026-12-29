# Check service status

On the Docker host, open a shell in the main checkout and run

```sh
(umask 077
CUBEBI_SLOT=0 ./scripts/status.sh > "$HOME/cubebi-status.html")
```

Open the file locally in a browser. Its timestamp is in UTC. Regenerate it to see changes. Use `--json` for machine-readable output or `--copy --json` for a rehearsal from its matching checkout and slot. A successful command means it collected a report. Check individual states to decide whether the stack is ready.

The report uses local Docker access, Python 3 and curl. It adds no public endpoint. Keep the file private because it describes service availability.

On HTTPS installations the collector uses the configured public hostname and connects to the local
loopback listener. It checks the certificate and hostname using curl’s trust store and requires a
direct 200 response from the health endpoint. Install the issuing CA in the operator’s trust store
if needed. A redirect, wrong certificate or missing HTTPS origin fails the check.

The report includes services required by the active Compose overlays, including private HTTPS
and mail relays. A stopped or missing required relay is a failure. If Docker cannot list containers,
the command exits with a diagnostic. Discard any empty output file and restore collector access.

- **Healthy** includes completed database setup, migration and realm jobs. Check **Starting** again after initialization.
- **Failed** can mean a missing required container, stopped process or unsuccessful probe. Check the affected service first. An unreachable database can also make the platform and proxy checks fail.
- **Unknown** means the probe could not run or the service has no health check. The platform checks Cube, its refresh worker and Cube Store on both `/livez` and `/readyz`, plus Keycloak on its private management port. If the platform is down those probes are unavailable.
- **Off** applies to optional services such as documentation, rendering and the worker with no container and no enabled overlay requiring them.
- **Queue depth** counts queued CubeBI job runs. Unknown means the query or the table was unavailable. It excludes active runs and Cube's analytical queries.

## Stale or missing results and elevated latency

For standalone PostgreSQL installations, follow these checks in order.

1. Regenerate the status report. Investigate failed readiness checks first and treat unknown health as inconclusive. Healthy services can still have unavailable data while a summary table is rebuilding.
2. For missing or stale results after a rebuild, compare totals against the source for each affected role and time zone. Keep an unavailable result separate from a measured zero. See [Empty stores and interrupted refresh](standalone-v1-assessment#empty-stores-and-interrupted-refresh).
3. For elevated latency, open **Monitor → Performance** as a Developer or Admin. Compare query volume, errors, median, p95 and pre-aggregation rate. Check the [retained period](../guide/query-performance) before interpreting gaps or zeros. Open slow requests in [Query history](../guide/query-history) to inspect recorded details. Missing records or measurements leave the activity or duration uncertain.
4. If symptoms followed an upgrade or model change, review the [upgrade runbook](version-upgrade) and [semantic model guide](../guide/semantic-model#changing-the-model) for the relevant checks.

After fixing a fault, rerun the report and use `./scripts/verify.sh` with the correct slot and environment for a deeper check.
