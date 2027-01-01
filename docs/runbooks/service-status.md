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

## Email changes to an administrator

Use `--notify` for one check when you intend to send mail. The HTML and JSON commands never send mail. This command installs no timer. Run it again under the same host account to check for changes.

First enable the standalone worker, deliveries and [mail transport](standalone#test-scheduled-mail-locally). In the local Keycloak realm, find the **ID** of an enabled CubeBI administrator with a verified email address. Use the user ID, a UUID. The worker looks up the account, role and verified mailbox again before each send.

From the main checkout on the Docker host, use Bash to run

```bash
(
  read -r -p 'Local administrator user ID? ' CUBEBI_STATUS_ADMIN_SUB
  export CUBEBI_STATUS_ADMIN_SUB
  CUBEBI_SLOT=0 ./scripts/status.sh --notify
)
```

The first check lists any failed services. Later checks send one message for new failures and confirmed recoveries. Only service names and their changes appear in the message. **Starting** and **Unknown** leave a failure open. Turning off an optional service clears it without announcing a recovery. Check the local report for queue depth and probe details.

- **Status mail accepted** means the relay accepted the message. Check the mailbox to confirm delivery.
- **No new service failures or recoveries** means there was no change to email. The command skips the directory and mail transport in this case.
- If the command fails, check the report, worker, directory, relay and mailbox before retrying. A lost response or failure to save local state after acceptance can cause a duplicate. Keep a separate monitoring path for loss of the host, Docker, worker, directory or mail service.

The host stores only unresolved service names in a private file per Compose project and administrator under `$XDG_STATE_HOME/cubebi-status` (default `~/.local/state/cubebi-status`). Keep the directory at mode `0700` and files at `0600`. Only one notification check can use the directory at a time. Removing state makes the next check treat current failures as new.

For a rehearsal use the matching slot with `--copy --notify`. A copy requires the worker and local Mailpit at `mailpit:1025` and refuses external SMTP. The default rehearsal does not enable delivery.

## Stale or missing results and elevated latency

For standalone PostgreSQL installations, follow these checks in order.

1. Regenerate the status report. Investigate failed readiness checks first and treat unknown health as inconclusive. Healthy services can still have unavailable data while a summary table is rebuilding.
2. For missing or stale results after a rebuild, compare totals against the source for each affected role and time zone. Keep an unavailable result separate from a measured zero. See [Empty stores and interrupted refresh](standalone-v1-assessment#empty-stores-and-interrupted-refresh).
3. For elevated latency, open **Monitor → Performance** as a Developer or Admin. Compare query volume, errors, median, p95 and pre-aggregation rate. Check the [retained period](../guide/query-performance) before interpreting gaps or zeros. Open slow requests in [Query history](../guide/query-history) to inspect recorded details. Missing records or measurements leave the activity or duration uncertain.
4. If symptoms followed an upgrade or model change, review the [upgrade runbook](version-upgrade) and [semantic model guide](../guide/semantic-model#changing-the-model) for the relevant checks.

After fixing a fault, rerun the report and use `./scripts/verify.sh` with the correct slot and environment for a deeper check.
