#!/usr/bin/env python3
"""Render a CubeBI operator status report as a single offline HTML page.

Reads a JSON object from stdin and writes HTML to stdout. Stdlib only.
"""
import html
import json
import sys

STATES = ("healthy", "failed", "unknown", "off", "starting")
LABELS = {"healthy": "Healthy", "failed": "Failed", "unknown": "Unknown",
          "off": "Off", "starting": "Starting"}

CSS = """
:root{color-scheme:light dark;--bg:#f2f5f7;--card:#fff;--text:#17202a;--muted:#5b6b7a;
--border:#d7e0e7;--accent:#0b6bcb;--healthy:#177245;--healthy-bg:#e3f4ea;
--failed:#b42318;--failed-bg:#fdecea;--unknown:#6b7280;--unknown-bg:#eceff1;
--off:#4b5563;--off-bg:#e5e7eb;--starting:#8a5a00;--starting-bg:#fff3cd}
@media(prefers-color-scheme:dark){:root{--bg:#0f151c;--card:#182230;--text:#eef3f7;
--muted:#a9b8c6;--border:#2b3b4d;--accent:#6cb2ff;--healthy:#5fd598;--healthy-bg:#123528;
--failed:#ff8a80;--failed-bg:#4a1712;--unknown:#cbd5e1;--unknown-bg:#263241;
--off:#cbd5e1;--off-bg:#263241;--starting:#ffd166;--starting-bg:#4a380a}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);
font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
.skip{position:absolute;left:-999px;top:0;background:var(--accent);color:#fff;padding:.5rem 1rem;z-index:2}
.skip:focus{left:0}main{max-width:1100px;margin:0 auto;padding:1.25rem}
header,footer{max-width:1100px;margin:0 auto;padding:1.25rem 1.25rem 0}
h1{font-size:clamp(1.6rem,4vw,2.4rem);margin:.2rem 0;line-height:1.2}
h2{margin-top:0}.eyebrow{color:var(--accent);font-weight:700;letter-spacing:.08em;
text-transform:uppercase;font-size:.8rem;margin:0}.muted{color:var(--muted)}
.banner{border:1px solid var(--border);border-left:.45rem solid var(--accent);
background:var(--card);border-radius:.75rem;padding:1rem 1.25rem;margin:1.25rem 0}
.banner.failed{border-left-color:var(--failed)}.banner.healthy{border-left-color:var(--healthy)}
.stats,.counts{display:flex;flex-wrap:wrap;gap:.75rem;list-style:none;margin:0 0 1.25rem;padding:0}
.stats li,.counts li{background:var(--card);border:1px solid var(--border);border-radius:.75rem;
padding:.8rem 1rem;min-width:8.5rem}.stats strong,.counts strong{display:block;font-size:1.35rem}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,290px),1fr));gap:1rem}
.card{background:var(--card);border:1px solid var(--border);border-radius:.9rem;
padding:1rem;box-shadow:0 2px 10px rgba(0,0,0,.06)}
.card h3{margin:.15rem 0 .5rem;font-size:1.15rem;overflow-wrap:anywhere}
.card-head{display:flex;justify-content:space-between;align-items:flex-start;gap:.75rem}
.badge{flex:none;font-size:.8rem;font-weight:700;padding:.25rem .6rem;border-radius:999px}
.badge.healthy{color:var(--healthy);background:var(--healthy-bg)}
.badge.failed{color:var(--failed);background:var(--failed-bg)}
.badge.unknown{color:var(--unknown);background:var(--unknown-bg)}
.badge.off{color:var(--off);background:var(--off-bg)}
.badge.starting{color:var(--starting);background:var(--starting-bg)}
.checks{list-style:none;margin:.75rem 0 0;padding:0}.checks li{padding:.3rem 0;border-top:1px solid var(--border)}
.checks .pass{color:var(--healthy);font-weight:700}.checks .fail{color:var(--failed);font-weight:700}
code{background:var(--unknown-bg);padding:.15rem .4rem;border-radius:.35rem;overflow-wrap:anywhere}
footer{padding-bottom:2rem}
@media(max-width:560px){.stats li,.counts li{flex:1 1 40%;min-width:0}main,header{padding-inline:.85rem}}
"""


def esc(value):
    return html.escape("" if value is None else str(value), quote=True)


def main():
    try:
        data = json.load(sys.stdin)
    except (json.JSONDecodeError, ValueError) as exc:
        print(f"status-page: invalid JSON on stdin: {exc}", file=sys.stderr)
        return 2
    if not isinstance(data, dict):
        print("status-page: expected a JSON object on stdin", file=sys.stderr)
        return 2

    generated_at = data.get("generatedAt")
    services = data.get("services") if isinstance(data.get("services"), list) else []
    queue = data.get("queueDepth")
    queue_text = ("Unknown" if isinstance(queue, bool) or not isinstance(queue, (int, float))
                  else str(int(queue)) if float(queue).is_integer() else str(queue))

    counts = {state: 0 for state in STATES}
    cards = []
    for service in services:
        if not isinstance(service, dict):
            service = {}
        state = str(service.get("state", "")).strip().lower()
        if state not in STATES:
            state = "unknown"
        counts[state] += 1
        checks = service.get("checks") if isinstance(service.get("checks"), list) else []
        if checks:
            items = []
            for check in checks:
                if not isinstance(check, dict):
                    continue
                ok = check.get("ok") is True
                mark = '<span class="pass">✓ Passed</span>' if ok else '<span class="fail">✗ Failed</span>'
                items.append(f"<li>{mark} — {esc(check.get('label'))}</li>")
            checks_html = f'<ul class="checks" aria-label="Checks">{"".join(items)}</ul>' if items else '<p class="muted">No checks reported.</p>'
        else:
            checks_html = '<p class="muted">No checks reported.</p>'
        detail = service.get("detail")
        detail_html = f"<p>{esc(detail)}</p>" if detail not in (None, "") else ""
        cards.append(
            f'<article class="card"><div class="card-head"><h3>{esc(service.get("name") or "Unnamed service")}</h3>'
            f'<span class="badge {state}">{LABELS[state]}</span></div>{detail_html}{checks_html}</article>')

    if counts["failed"]:
        overall, overall_class = "Attention needed — one or more services have failed.", "failed"
    elif counts["unknown"] or counts["starting"]:
        overall, overall_class = "Partial status — some services are unknown or still starting.", "starting"
    elif not services:
        overall, overall_class = "No services were reported.", ""
    elif counts["off"]:
        overall, overall_class = "All required services are healthy. Optional services are off.", ""
    else:
        overall, overall_class = "All reported services are healthy.", "healthy"

    count_items = "".join(
        f'<li><span class="muted">{LABELS[state]}</span> <strong>{counts[state]}</strong></li>'
        for state in STATES)
    observed = (f'<time datetime="{esc(generated_at)}">{esc(generated_at)}</time>'
                if generated_at else "Unknown")
    body = f"""<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark"><title>CubeBI status</title>
<style>{CSS}</style></head>
<body><a class="skip" href="#main">Skip to status</a>
<header><p class="eyebrow">CubeBI operator report</p><h1>Status</h1>
<p class="muted">Observed at: {observed}</p></header>
<main id="main" tabindex="-1">
<div class="banner {overall_class}" role="status"><strong>{overall}</strong></div>
<ul class="stats" aria-label="Summary">
<li><span class="muted">Services</span> <strong>{len(services)}</strong></li>
<li><span class="muted">Queue depth</span> <strong>{esc(queue_text)}</strong></li></ul>
<h2 id="counts-heading">Status counts</h2>
<ul class="counts" aria-labelledby="counts-heading">{count_items}</ul>
<h2 id="services-heading">Services</h2>
{('<div class="grid">' + "".join(cards) + "</div>") if cards else '<p class="muted">No services to show.</p>'}
</main>
<footer><h2>Refresh this report</h2>
<p>This snapshot stays fixed. To refresh the main installation, run</p>
<p><code>CUBEBI_SLOT=0 ./scripts/status.sh &gt;status.html</code></p>
<p class="muted">For a rehearsal use the matching slot and --copy. Reopen <code>status.html</code> in a browser.</p></footer>
</body></html>
"""
    sys.stdout.write(body)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
