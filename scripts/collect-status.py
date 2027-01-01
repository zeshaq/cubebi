"""Read a bounded set of service states. Never include Docker logs, config or response bodies."""
import datetime
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile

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


SERVICE_NAMES = frozenset((*BASE, *OPTIONAL, *EXTRA))
WORKER_ID = ('{{.Id}}|{{.State.Running}}|{{index .Config.Labels "com.docker.compose.project"}}'
             '|{{index .Config.Labels "com.docker.compose.service"}}')


def transitions(report, previous):
    states = {item["name"]: item["state"] for item in report["services"]}
    failed = {name for name, state in states.items() if state == "failed"}
    recovered = {name for name in previous if states.get(name) == "healthy"}
    # Keep an incident open during a restart or missing probe. Retiring
    # an optional service clears its state without claiming it recovered.
    pending = failed | {name for name in previous if states.get(name) in ("unknown", "starting")}
    return sorted(failed - previous), sorted(recovered), sorted(pending)


def send_changes(prefix, sub, failed, recovered):
    # Pin the configured project's running worker, even if a container is
    # replaced between inspection and delivery. No log or probe details cross.
    worker = command("docker", "container", "inspect", "-f", WORKER_ID, prefix + "-worker")
    if not worker or not re.fullmatch(r"[0-9a-f]{64}\|true\|" + re.escape(prefix) + r"\|worker", worker):
        raise SystemExit("A running delivery worker for this installation is required.")
    payload = dict(sub=sub, copy=prefix != "cubebi", failed=failed, recovered=recovered)
    try:
        sent = subprocess.run(["docker", "exec", "-i", worker.split("|")[0], "node", "dist/status-mail-main.js"],
                              input=json.dumps(payload), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              text=True, check=True, timeout=55)
        if sent.stdout.strip() == "accepted":
            return
    except (OSError, subprocess.SubprocessError, UnicodeError):
        pass
    raise SystemExit("Cannot confirm status mail. Check the worker, directory and mailbox before retrying.")


def read_incidents(path):
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        return set()
    with os.fdopen(fd, "rb") as source:
        info = os.fstat(fd)
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077
                or info.st_size > 1024):
            raise ValueError("Unsafe state")
        previous = json.loads(source.read(1025))
        if (not isinstance(previous, list) or
                not all(isinstance(name, str) and name in SERVICE_NAMES for name in previous)):
            raise ValueError("Invalid state")
        return set(previous)


def write_incidents(path, pending):
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as output:
        try:
            json.dump(pending, output)
            output.flush()
            os.fsync(output.fileno())
            os.replace(output.name, path)
        finally:
            Path(output.name).unlink(missing_ok=True)


def notify(prefix, port, sub, directory):
    if not re.fullmatch(r"cubebi(?:-rb[1-9]?)?", prefix):
        raise SystemExit("Unknown installation.")
    if not re.fullmatch(r"[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}", sub):
        raise SystemExit("Set CUBEBI_STATUS_ADMIN_SUB to a local administrator's user ID.")
    account = hashlib.sha256(sub.lower().encode("ascii")).hexdigest()
    try:
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            info = os.fstat(fd)
            if info.st_uid != os.getuid() or info.st_mode & 0o077:
                raise ValueError("Unsafe directory")
            # Serialise collection and sending, so a delayed stale report
            # cannot announce a recovery after a newer observation.
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            path = directory / (prefix + "-" + account + ".json")
            previous = read_incidents(path)
            failed, recovered, pending = transitions(collect(prefix, port), previous)
            if failed or recovered:
                send_changes(prefix, sub, failed, recovered)
            if set(pending) != previous:
                write_incidents(path, pending)
            return "Status mail accepted." if failed or recovered else "No new service failures or recoveries."
        finally:
            os.close(fd)
    except BlockingIOError:
        raise SystemExit("Another status notification is in progress.") from None
    except (ValueError, OSError):
        raise SystemExit("Cannot use the private status state. Check permissions and the mailbox before retrying.") from None


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[3] == "--notify":
        sub = os.environ.pop("CUBEBI_STATUS_ADMIN_SUB", "")
        state = Path(os.environ.get("XDG_STATE_HOME") or Path.home() / ".local/state")
        if not state.is_absolute():
            raise SystemExit("XDG_STATE_HOME must be an absolute directory.")
        print(notify(sys.argv[1], sys.argv[2], sub, state / "cubebi-status"))
    elif len(sys.argv) == 3:
        print(json.dumps(collect(*sys.argv[1:])))
    else:
        raise SystemExit("Use scripts/status.sh to check service status.")
