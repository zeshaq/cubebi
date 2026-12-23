# Check service status

On the Docker host, open a shell in the main checkout and run

```sh
(umask 077
CUBEBI_SLOT=0 ./scripts/status.sh > "$HOME/cubebi-status.html")
```

Open the file locally in a browser. Its timestamp is in UTC. Regenerate it to see changes. Use `--json` for machine-readable output or `--copy --json` for a rehearsal from its matching checkout and slot. A successful command means it collected a report. Check individual states to decide whether the stack is ready.

The report uses local Docker access, Python 3 and curl. It adds no public endpoint. Keep the file private because it describes service availability.

- **Healthy** includes completed database setup, migration and realm jobs. Check **Starting** again after initialization.
- **Failed** can mean a missing required container, stopped process or unsuccessful probe. Check the affected service first. An unreachable database can also make the platform and proxy checks fail.
- **Unknown** means the probe could not run or the service has no health check. The platform checks Cube, its refresh worker and Cube Store on both `/livez` and `/readyz`, plus Keycloak on its private management port. If the platform is down those probes are unavailable.
- **Off** applies to optional services such as documentation, rendering and the worker that have no container.
- **Queue depth** counts queued CubeBI job runs. Unknown means the query or the table was unavailable. It excludes active runs and Cube's analytical queries.

After fixing a fault, rerun the report and use `./scripts/verify.sh` with the correct slot and environment for a deeper check.
