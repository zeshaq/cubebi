#!/usr/bin/env python3
"""Check a private, offline CubeBI test candidate against independently supplied pins."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess


BASE_TAGS = {f'cubebi-{name}:local' for name in (
    'cube', 'db-setup', 'docs', 'keycloak', 'platform', 'postgres', 'proxy', 'realm', 'store'
)}
EXTENDED_TAGS = BASE_TAGS | {'cubebi-agent:local', 'cubebi-egress:local'}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def files(root):
    for path in root.iterdir():
        require(not path.is_symlink(), 'unexpected symbolic link')
        if path.is_dir():
            yield from files(path)
        else:
            require(path.is_file(), 'expected regular files only')
            yield path


def digest(path):
    result = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            result.update(chunk)
    return result.hexdigest()


def manifest(path, names):
    # Match only known local names, in the builder's LC_ALL=C order. Never open a
    # path from a checksum file. Both manifests must describe the same bundle.
    lines = path.read_bytes().split(b'\n')
    require(lines.pop() == b'' and len(lines) == len(names), 'incomplete ' + path.name)
    entries = {}
    for name, line in zip(sorted(names), lines):
        require(re.fullmatch(b'[a-f0-9]{64}', line[:64]) and line[64:] == b'  ./' + name.encode(),
                'file list mismatch in ' + path.name)
        entries[name] = line[:64].decode()
    return entries


def image_tags(path, revision):
    sources = set()
    targets = set()
    for line in path.read_text().splitlines():
        fields = line.split()
        require(len(fields) == 2, 'invalid image mapping')
        source, target = fields
        require(target in EXTENDED_TAGS and target not in targets, 'duplicate or unexpected target')
        pattern = 'cubebi-build-' + revision[:12] + '-[a-z0-9]+-' + re.escape(target.removeprefix('cubebi-'))
        require(re.fullmatch(pattern, source) and source not in sources, 'invalid build tag')
        sources.add(source)
        targets.add(target)
    require(targets in (BASE_TAGS, EXTENDED_TAGS), 'incomplete image list')
    return targets


def verify(root, fingerprint, revision):
    require(re.fullmatch('[0-9a-f]{64}', fingerprint), 'expected a SHA-256 public key fingerprint')
    require(re.fullmatch('[0-9a-f]{40}', revision), 'expected a full Git revision')
    require(not root.is_symlink() and root.is_dir(), 'expected a private candidate directory')
    names = {path.relative_to(root).as_posix() for path in files(root)}
    required = {'signer-public.pem', 'RELEASE.sha256', 'RELEASE.sha256.sig', 'bundle.sig',
                'inventory.sig', 'SECURITY-REVIEW.md', 'VERIFY.md', 'bundle/SHA256SUMS',
                'bundle/REVISION', 'bundle/IMAGES', 'bundle/images.tar', 'inventory/inventory.json'}
    require(required <= names, 'missing candidate files')

    key = subprocess.check_output(['openssl', 'pkey', '-pubin', '-in', root / 'signer-public.pem',
                                   '-outform', 'DER'])
    require(hashlib.sha256(key).hexdigest() == fingerprint, 'public key fingerprint mismatch')
    for document, signature in [('RELEASE.sha256', 'RELEASE.sha256.sig'),
                                ('bundle/SHA256SUMS', 'bundle.sig'),
                                ('inventory/inventory.json', 'inventory.sig')]:
        result = subprocess.run(['openssl', 'pkeyutl', '-verify', '-pubin', '-keyform', 'DER',
                                 '-inkey', '/dev/stdin', '-rawin', '-in', root / document,
                                 '-sigfile', root / signature], input=key, stdout=subprocess.DEVNULL)
        require(result.returncode == 0, 'signature failed for ' + document)

    outer = manifest(root / 'RELEASE.sha256', names - {'RELEASE.sha256', 'RELEASE.sha256.sig'})
    bundle = {name.removeprefix('bundle/'): value for name, value in outer.items()
              if name.startswith('bundle/') and name != 'bundle/SHA256SUMS'}
    require(manifest(root / 'bundle/SHA256SUMS', bundle) == bundle, 'bundle checksums disagree')
    for name, expected in outer.items():
        require(digest(root / name) == expected, 'candidate checksum mismatch')

    require((root / 'bundle/REVISION').read_text().strip() == revision, 'unexpected bundle revision')
    index = json.loads((root / 'inventory/inventory.json').read_bytes())
    require(index['revision'] == revision and index['manifestSha256'] == outer['bundle/SHA256SUMS'],
            'inventory does not match bundle')
    tags = image_tags(root / 'bundle/IMAGES', revision)
    require(sorted(image['tag'] for image in index['images']) == sorted(tags), 'inventory image mismatch')
    reports = {name for name in names if name.startswith('inventory/') and name != 'inventory/inventory.json'}
    require(len(reports) == len(tags), 'unexpected inventory files')
    for image in index['images']:
        name = image['tag'].split(':')[0] + '.cdx.json'
        require(image['file'] == name and 'inventory/' + name in reports and
                outer['inventory/' + name] == image['sha256'],
                'inventory report mismatch')
        reports.remove('inventory/' + name)
    print(f'Verified test candidate {revision}: 3 signatures, {len(outer)} files, {len(tags)} image reports.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('candidate', type=Path)
    parser.add_argument('key_sha256', help='trusted SHA-256 of the DER public key')
    parser.add_argument('revision', help='expected full Git commit')
    args = parser.parse_args()
    try:
        verify(args.candidate, args.key_sha256, args.revision)
    except (ValueError, KeyError, IndexError, TypeError, OSError, subprocess.SubprocessError) as error:
        parser.exit(1, 'Test candidate verification failed: ' + str(error) + '\n')
