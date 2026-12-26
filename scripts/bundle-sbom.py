#!/usr/bin/env python3
"""Catalog a verified CubeBI docker-save archive without loading images or changing the bundle."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile

IMAGES = {'cube', 'db-setup', 'docs', 'keycloak', 'platform', 'postgres', 'proxy', 'realm', 'store'}
AI_TARGETS = {'cubebi-agent:local', 'cubebi-egress:local'}
INPUTS = ('REVISION', 'IMAGES', 'images.tar')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def snapshot(bundle, expected, work):
    """Use only fixed filenames and scan the very bytes checked against the supplied manifest digest."""
    source = bundle / 'SHA256SUMS'
    require(not source.is_symlink() and source.is_file(), 'expected a regular manifest')
    manifest = source.read_bytes()
    require(hashlib.sha256(manifest).hexdigest() == expected, 'manifest digest mismatch')
    for name in INPUTS:
        source = bundle / name
        require(not source.is_symlink() and source.is_file(), 'expected regular bundle inputs')
        digest = hashlib.sha256()
        with source.open('rb') as src, (work / name).open('xb') as dst:
            for chunk in iter(lambda: src.read(1024 * 1024), b''):
                digest.update(chunk)
                dst.write(chunk)
        suffix = b'  ./' + name.encode()
        lines = [line for line in manifest.splitlines() if line.endswith(suffix)]
        require(lines == [digest.hexdigest().encode() + suffix], 'checksum mismatch for ' + name)


def mappings(work, revision):
    tags = {}
    remaining = {'cubebi-' + image + ':local' for image in IMAGES} | AI_TARGETS
    for line in (work / 'IMAGES').read_text().splitlines():
        source, target = line.split()
        require(target in remaining, 'duplicate or unexpected target')
        remaining.remove(target)
        pattern = 'cubebi-build-' + revision[:12] + '-[a-z0-9]+-' + re.escape(target.removeprefix('cubebi-'))
        require(re.fullmatch(pattern, source) and source not in tags, 'invalid build tag')
        tags[source] = target
    require(not remaining or remaining == AI_TARGETS, 'incomplete image list')
    return tags


def read_entries(archive, tags):
    members = archive.getmembers()
    require(len({item.name for item in members}) == len(members), 'duplicate archive member')
    manifest = archive.getmember('manifest.json')
    require(manifest.isfile() and manifest.size < 1024 * 1024, 'invalid image manifest')
    entries = json.load(archive.extractfile(manifest))
    require(isinstance(entries, list) and len(entries) == len(tags), 'unexpected image count')
    result = {}
    for entry in entries:
        labels = entry['RepoTags']
        require(isinstance(labels, list) and len(labels) == 1, 'expected one tag per image')
        target = tags[labels[0]]
        require(target not in result, 'duplicate image')
        layers = entry['Layers']
        require(isinstance(layers, list) and layers, 'missing image layers')
        for path in [entry['Config'], *layers]:
            require(re.fullmatch(r'blobs/sha256/[a-f0-9]{64}', path) and archive.getmember(path).isfile(),
                    'expected a regular image blob')
        result[target] = entry
    return result


def single_image(archive, entry, path):
    # Syft's docker-archive source reads one image. Repack only its manifest and referenced blobs.
    with tarfile.open(path, 'w') as output:
        data = json.dumps([entry]).encode()
        item = tarfile.TarInfo('manifest.json')
        item.size = len(data)
        output.addfile(item, io.BytesIO(data))
        for path in dict.fromkeys([entry['Config'], *entry['Layers']]):
            blob = archive.getmember(path)
            item = tarfile.TarInfo(path)
            item.size = blob.size
            with archive.extractfile(blob) as stream:
                output.addfile(item, stream)


def scan(work, output, tag, revision, entry):
    name = tag.split(':')[0]
    filename = name + '.cdx.json'
    # An empty working directory and private HOME keep user and bundle configuration out of Syft.
    env = {'PATH': os.environ['PATH'], 'HOME': str(work), 'TMPDIR': str(work)}
    for option in ('CHECK_FOR_APP_UPDATE', 'JAVA_USE_NETWORK', 'CPP_VCPKG_ALLOW_GIT_CLONE',
                   'GOLANG_USE_PACKAGES_LIB', 'GOLANG_SEARCH_REMOTE_LICENSES',
                   'JAVASCRIPT_SEARCH_REMOTE_LICENSES', 'PYTHON_SEARCH_REMOTE_LICENSES'):
        env['SYFT_' + option] = 'false'
    subprocess.run(['syft', 'scan', 'docker-archive:image.tar', '--source-name', name,
                    '--source-version', revision, '-o', 'cyclonedx-json=' + filename, '--quiet'],
                   env=env, cwd=work, check=True, timeout=300)
    report = work / filename
    data = report.read_bytes()
    doc = json.loads(data)
    component = doc['metadata']['component']
    require(doc['bomFormat'] == 'CycloneDX' and component['name'] == name and component['version'] == revision,
            'unexpected scanner output')
    require(isinstance(doc['components'], list) and doc['components'], 'empty component list')
    report.rename(output / filename)
    return {'tag': tag, 'file': filename, 'config': entry['Config'], 'components': len(doc['components']),
            'sha256': hashlib.sha256(data).hexdigest()}


def generate(bundle, expected, destination):
    require(not destination.exists() and not destination.is_symlink(), 'output path already exists')
    require(not destination.resolve().is_relative_to(bundle.resolve()), 'output must be outside the bundle')
    with tempfile.TemporaryDirectory(dir=destination.parent.resolve()) as temp:
        work = Path(temp)
        snapshot(bundle, expected, work)
        revision = (work / 'REVISION').read_text().strip()
        require(re.fullmatch('[0-9a-f]{40}', revision), 'invalid revision')
        tags = mappings(work, revision)
        results = []
        output = work / 'reports'
        output.mkdir()
        with tarfile.open(work / 'images.tar', 'r:') as archive:
            for tag, entry in sorted(read_entries(archive, tags).items()):
                single_image(archive, entry, work / 'image.tar')
                results.append(scan(work, output, tag, revision, entry))
                (work / 'image.tar').unlink()
                print(tag, results[-1]['components'], flush=True)
        index = {'revision': revision, 'manifestSha256': expected, 'images': results}
        (output / 'inventory.json').write_text(json.dumps(index, indent=2) + '\n')
        output.rename(destination)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('bundle', type=Path)
    parser.add_argument('manifest_sha256', help='separately retained SHA256SUMS digest')
    parser.add_argument('destination', type=Path, help='new directory outside the bundle')
    args = parser.parse_args()
    os.umask(0o077)
    try:
        generate(args.bundle, args.manifest_sha256, args.destination)
    except (ValueError, KeyError, TypeError, OSError, tarfile.TarError, subprocess.SubprocessError) as error:
        parser.exit(1, 'Bundle inventory failed: ' + str(error) + '\n')
