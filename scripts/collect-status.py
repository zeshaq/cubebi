"""Read a bounded set of service states. Never include Docker logs, config or response bodies."""
import datetime
import json
import subprocess
import sys

# The platform has access to the private network, including Cube Store's
# unexposed health port. No service credentials or Docker socket mount needed.
PROBES = {
    "platform": ["http://127.0.0.1:8080/api/health"],
    "cube": ["http://cube:4000/livez", "http://cube:4000/readyz"],
    "cube-refresh": ["http://cube-refresh:4000/livez", "http://cube-refresh:4000/readyz"],
    "cubestore": ["http://cubestore:3031/livez", "http://cubestore:3031/readyz"],
    "keycloak": ["http://keycloak:9000/health/live", "http://keycloak:9000/health/ready"],
}
PROBE_JS = """
Promise.all(process.argv.slice(1).map(async url => {
  try {
    const response = await fetch(url, {signal: AbortSignal.timeout(3500), redirect: 'error'});
    await response.body?.cancel();
    return response.status === 200;
  } catch { return false; }
})).then(results => console.log(JSON.stringify(results)));
"""
ONCE = ("db-setup", "migrate", "realm")
OPTIONAL = ("worker", "renderer", "docs")


def command(*args):
    try:
        return subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL, text=True, check=True, timeout=8).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return None


def collect(prefix, port):
    names = ["proxy", "platform", "db", "keycloak", "cube", "cube-refresh", "cubestore", *ONCE, *OPTIONAL]
    inventory = command("docker", "ps", "-a", "--format", "{{.Names}}")
    if inventory is None:
        raise SystemExit("Cannot list Docker containers. Check the local Docker daemon and access.")
    available = set(inventory.splitlines())
    services = {}
    for name in names:
        container = prefix + "-" + name + ("-1" if name == "docs" else "")
        state, detail = ("off", "Optional") if name in OPTIONAL else ("failed", "Missing")
        if container in available:
            info = command("docker", "container", "inspect", "-f",
                           "{{.State.Status}} {{.State.ExitCode}} {{if .State.Health}}{{.State.Health.Status}}{{end}}",
                           container)
            if not info:
                state, detail = "unknown", "Inspection unavailable"
            elif name in ONCE and info == "exited 0":
                state, detail = "healthy", "Completed"
            elif info.startswith("running ") and name not in ONCE:
                state = {"healthy": "healthy", "starting": "starting", "unhealthy": "failed"}.get(
                    info.split()[-1], "unknown")
                detail = "Running" if state == "unknown" else "Docker " + info.split()[-1]
            elif info.startswith(("created ", "running ")):
                state, detail = "starting", "Starting"
            else:
                state, detail = "failed", "Stopped or failed"
        services[name] = dict(name=name, state=state, detail=detail, checks=[])

    def record(name, label, ok):
        svc = services[name]
        svc["checks"].append(dict(label=label, ok=ok))
        if not ok and svc["state"] not in ("starting", "failed"):
            svc.update(state="failed", detail="Health check failed")
        elif svc["state"] == "unknown" and svc["detail"] == "Running":
            svc["state"] = "healthy"

    urls = [url for endpoints in PROBES.values() for url in endpoints]
    raw = command("docker", "exec", prefix + "-platform", "node", "-e", PROBE_JS, *urls)
    if raw:
        results = json.loads(raw)
        if len(results) != len(urls) or not all(isinstance(v, bool) for v in results):
            raise SystemExit("Unexpected health probe output.")
        answers = iter(results)
        for name, endpoints in PROBES.items():
            for url in endpoints:
                record(name, "/" + url.split("/", 3)[3], next(answers))
    else:
        for name in PROBES:
            if services[name]["state"] == "healthy":
                services[name].update(state="unknown", detail="Probe unavailable")
    record("proxy", "/api/health", command("curl", "-q", "--noproxy", "*", "-s", "-o", "/dev/null",
           "-w", "%{http_code}", "--max-time", "4", "http://127.0.0.1:" + port + "/api/health") == "200")
    psql = ("docker", "exec", prefix + "-db", "psql", "-X", "-U", "cubebi_ops", "-d", "bi_app",
            "-At", "-v", "ON_ERROR_STOP=1", "-c")
    record("db", "SELECT 1", command(*psql, "SELECT 1") == "1")
    queued = command(*psql, "SELECT count(*) FROM public.job_runs WHERE status = 'queued'")
    return dict(generatedAt=datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
                services=list(services.values()), queueDepth=int(queued) if queued and queued.isdecimal() else None)


if __name__ == "__main__":
    print(json.dumps(collect(*sys.argv[1:])))
