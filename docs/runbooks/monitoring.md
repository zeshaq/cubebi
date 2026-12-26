# Monitor a standalone installation

## Enable local measurements

Set `CUBEBI_OBSERVABILITY=true` in the installation's private environment file. Include the same Compose files normally used for that installation. Schedule the container restart and apply [the upgrade procedure](/guide/releases#upgrade-an-existing-installation) including migration 0031. On a prepared copy with the worker, the command is

```sh
docker compose -f docker-compose.yml -f docker-compose.worker.yml up -d --build --wait
```

Keep any delivery and AI overlays in the command when those features are installed. Remove the setting or set it to `false` and recreate the affected containers to turn off the extra events and metrics. The migration stays in place.

## Follow one request

For a platform request, copy the `X-CubeBI-Request-Id` response header from the browser's network panel. The platform creates a random UUID after the host check. The proxy passes it back without recording access logs. Static files and requests rejected before the platform middleware have no such ID.

Filter the container output locally. Supply only the UUID, with no headers or query text.

```sh
docker compose -f docker-compose.yml -f docker-compose.worker.yml logs --no-log-prefix --since 15m platform worker cube |
  grep -F "\"requestId\":\"$REQUEST_ID\""
```

The JSON events identify the service, event and request ID. Platform records a broad route group, status and elapsed milliseconds. Cube records query outcomes using the UUID prefix. A report's immediate run transfers the ID through the database to the worker. A timed run gets a fresh ID when claimed. Retries reuse the run ID for correlation. Worker attempts report outcome and elapsed time. A summary reads from Cube using the same ID. Link-only emails need no query.

The ID grants no access. These events omit recipient, query, prompt and user details. Other diagnostic output, query history and application audit records can contain sensitive material. Restrict log access, keep normal log levels and share only selected, redacted events.

## Read the counters

Each enabled process serves Prometheus text at `GET http://127.0.0.1:9090/metrics` inside its own container. No metrics port is published or proxied. If the port is occupied, the service logs a listener warning and keeps processing work. Resolve the conflict in that container and restart the service to restore metrics. An example for a local operator follows. Substitute `worker` with its overlay or `agent` with the enabled AI overlay as applicable.

```sh
docker compose exec -T -e NODE_USE_ENV_PROXY=0 platform node -e '
fetch("http://127.0.0.1:9090/metrics").then(async r => {
  if (!r.ok) throw Error(String(r.status))
  process.stdout.write(await r.text())
})'
```

- Compare increases in completed, aborted and 5xx requests against normal rates. Check in-flight counts and platform database waiters when latency rises. Counters restart with each process. Health probes count as requests.
- Check that one worker is leader and its last successful tick advances. Investigate a minute without ticks, growing database waits or repeated failed attempts. Inspect the admin job history before retrying deliveries.
- Compare agent completions by status class with aborted and active requests. Keep model spend controls separate from service counters.

## Watch disk use

The base services, worker and agent use Docker's rotating JSON logs with three files of 10 MiB per container. Budget about 30 MiB per container plus overhead. Check other overlays separately. Rotation does not limit PostgreSQL tables, WAL, Cube Store files, build cache, dumps or copies of exported logs.

Check `docker system df -v`, `df -h` and `df -i` on the Docker data and backup filesystems. Record daily growth and verify the [sizing budget](sizing) before upgrades or refreshes. Alert before free space falls below the largest planned rebuild, backup or restore plus a reserve. If space is tight, pause optional work, verify recent backups and increase storage or apply the configured retention policy. Never prune live volumes or edit Docker log files.
