"""Report severity counts for every standalone runtime image on a disposable CI runner."""
import json
import re
import subprocess
import sys

BUILT = {'cube', 'db-setup', 'docs', 'keycloak', 'platform', 'proxy', 'realm', 'agent', 'egress'}
UPSTREAM = {'postgres': 'postgres', 'cubejs/cubestore': 'store'}


def inventory(lines):
    # Compose repeats platform for migrations and Cube for refresh.
    images = {}
    for ref in set(lines):
        local = re.fullmatch(r'cubebi-([a-z-]+):local', ref)
        pinned = re.fullmatch(r'([^:]+):[A-Za-z0-9_.-]+@sha256:[0-9a-f]{64}', ref)
        if local and local[1] in BUILT:
            name = local[1]
        elif pinned and pinned[1] in UPSTREAM:
            name = UPSTREAM[pinned[1]]
        else:
            raise ValueError('unexpected image')
        if name in images:
            raise ValueError('conflicting versions')
        images[name] = ref
    if images.keys() != BUILT | set(UPSTREAM.values()):
        raise ValueError('incomplete image list')
    return images


def counts(report):
    if report['ArtifactType'] != 'container_image' or not report['Results']:
        raise ValueError('missing image results')
    totals = {'HIGH': 0, 'CRITICAL': 0}
    for result in report['Results']:
        if not result['Target']:
            raise ValueError('missing scan target')
        findings = result.get('Vulnerabilities', [])
        if not isinstance(findings, list):
            raise ValueError('invalid findings')
        for finding in findings:
            totals[finding['Severity']] += 1
    return totals


def main():
    try:
        images = inventory(sys.stdin.read().splitlines())
    except ValueError:
        sys.exit('Expected the complete standalone image inventory with pinned upstreams.')
    for name, ref in sorted(images.items()):
        # Never fall back to a registry for a missing build. Keep the full
        # report and diagnostics out of public Actions logs and artifacts.
        try:
            scan = subprocess.run([
                'trivy', 'image', '--image-src', 'docker', '--scanners', 'vuln',
                '--severity', 'HIGH,CRITICAL', '--format', 'json', '--exit-code', '0',
                '--timeout', '10m', ref,
            ], check=True, capture_output=True)
            totals = counts(json.loads(scan.stdout))
        except (OSError, subprocess.CalledProcessError, ValueError, TypeError, KeyError, AttributeError):
            sys.exit(f'Image scan failed or returned an invalid report for {name}.')
        print(f"{name} HIGH={totals['HIGH']} CRITICAL={totals['CRITICAL']}", flush=True)


if __name__ == '__main__':
    main()
