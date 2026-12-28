"""Read a bounded set of service states. Never include Docker logs, config or response bodies."""
import datetime
import json
import re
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
BASE = ("proxy", "platform", "db", "keycloak", "cube", "cube-refresh", "cubestore", *ONCE)
EXTRA = ("mailpit", "https-entry", "smtp-egress", "directory-egress", "agent", "egress")
OVERLAYS = {
    "docs": ("docs",),
    "mailpit": ("mailpit", "worker"),
    "delivery-ai": ("worker", "agent", "egress"),
    "worker": ("worker",),
    "deliveries": ("worker",),
    "renderer": ("renderer",),
    "standalone-https": ("worker",),
    "isolated": ("https-entry",),
    "isolated-smtp": ("https-entry", "worker", "smtp-egress"),
    "isolated-keycloak-smtp": ("https-entry", "directory-egress"),
    "ai": ("agent", "egress"),
}
STATE = "{{.State.Status}} {{.State.ExitCode}} {{if .State.Health}}{{.State.Health.Status}}{{end}}"
# Only the proxy's public origin and TLS switch are needed. Never dump the environment.
FRONT = ('{{range .Config.Env}}{{if or (eq . "CUBEBI_PROXY_TLS=1") '
         '(eq (index (split . "=") 0) "CUBEBI_PUBLIC_URL")}}{{println}}{{.}}{{end}}{{end}}')
DNS_LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
HTTPS_ORIGIN = re.compile(rf"https://({DNS_LABEL}(?:\.{DNS_LABEL})+)(?::([1-9][0-9]{{0,4}}))?")


def command(*args):
    try:
        return subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL, text=True, check=True, timeout=8).stdout.strip()
    except (OSError, subprocess.SubprocessError, UnicodeError):
        return None


def inventory_for(prefix):
    # Compose records the overlay list on sibling containers too, even when
    # the service we need to report has been removed.
    inventory = command("docker", "ps", "-a", "--filter", "name=^/" + prefix + "-",
                        "--format", '{{.Names}}|{{.Label "com.docker.compose.project.config_files"}}')
    if inventory is None:
        raise SystemExit("Cannot list Docker containers. Check the local Docker daemon and access.")
    names = {prefix + "-" + name + suffix: name
             for name in (*BASE, *OPTIONAL, *EXTRA) for suffix in ("", "-1")}
    containers, files = {}, set()
    for line in inventory.splitlines():
        container, _, paths = line.partition("|")
        if container in names:
            containers[names[container]] = container
            files.update(p.rsplit("/", 1)[-1] for p in paths.split(","))
    overlays = {key for key in OVERLAYS if f"docker-compose.{key}.yml" in files}
    required = {name for key in overlays for name in OVERLAYS[key]}
    if "agent" in containers or "egress" in containers:
        required.update(OVERLAYS["ai"])
    tls = "standalone-https" in overlays or "https-entry" in required or "https-entry" in containers
    return containers, required, tls


def front_probe(port, settings, tls):
    if not re.fullmatch(r"[0-9]{1,5}", port) or not 1 <= int(port) <= 65535:
        return False
    curl = ("curl", "-q", "--noproxy", "*", "-s", "-o", "/dev/null",
            "-w", "%{http_code}", "--max-time", "4", "--max-redirs", "0")
    origin = settings.get("CUBEBI_PUBLIC_URL", "")
    if tls or settings.get("CUBEBI_PROXY_TLS") == "1" or origin.startswith("https:"):
        match = HTTPS_ORIGIN.fullmatch(origin)
        # Match the canonical public origins accepted by the platform.
        if (not match or len(match[1]) > 253 or re.search(r"\.(?:localhost|[0-9]+)$", match[1])
                or match[2] == "443" or int(match[2] or "443") > 65535):
            return False
        # Keep Host, SNI and curl's normal trust and hostname checks. Override
        # only the TCP destination, including when the public port differs.
        return command(*curl, "--proto", "=https", "--connect-to", "::127.0.0.1:" + port,
                       origin + "/api/health") == "200"
    return command(*curl, "http://127.0.0.1:" + port + "/api/health") == "200"


def collect(prefix, port):
    containers, required, tls = inventory_for(prefix)
    names = [*BASE, *OPTIONAL, *(n for n in EXTRA if n in required or n in containers)]
    services = {}
    front = None
    for name in names:
        optional = name in OPTIONAL and name not in required
        state, detail = ("off", "Optional") if optional else ("failed", "Missing")
        if name in containers:
            template = STATE + FRONT if name == "proxy" else STATE
            info = command("docker", "container", "inspect", "-f", template, containers[name])
            if info and name == "proxy" and info.startswith("running "):
                info, *settings = info.splitlines()
                front = dict(item.split("=", 1) for item in settings if "=" in item)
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
    raw = None
    if "platform" in containers:
        raw = command("docker", "exec", containers["platform"], "node", "-e", PROBE_JS, *urls)
    try:
        results = json.loads(raw or "null")
    except ValueError:
        results = None
    if isinstance(results, list) and len(results) == len(urls) and all(isinstance(v, bool) for v in results):
        answers = iter(results)
        for name, endpoints in PROBES.items():
            for url in endpoints:
                record(name, "/" + url.split("/", 3)[3], next(answers))
    else:
        for name in PROBES:
            if services[name]["state"] == "healthy":
                services[name].update(state="unknown", detail="Probe unavailable")
    if front is not None:
        record("proxy", "/api/health", front_probe(port, front, tls))
    queued = None
    if "db" in containers:
        psql = ("docker", "exec", containers["db"], "psql", "-X", "-U", "cubebi_ops", "-d", "bi_app",
                "-At", "-v", "ON_ERROR_STOP=1", "-c")
        record("db", "SELECT 1", command(*psql, "SELECT 1") == "1")
        queued = command(*psql, "SELECT count(*) FROM public.job_runs WHERE status = 'queued'")
    return dict(generatedAt=datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
                services=list(services.values()), queueDepth=int(queued) if queued and queued.isdecimal() else None)


if __name__ == "__main__":
    print(json.dumps(collect(*sys.argv[1:])))
