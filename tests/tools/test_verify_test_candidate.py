"""Exercise the offline verifier with a throwaway key and synthetic files only."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[2] / 'scripts/verify-test-candidate.py'
REVISION = 'ab' * 20
BASE_IMAGES = ('cube', 'db-setup', 'docs', 'keycloak', 'platform', 'postgres', 'proxy', 'realm', 'store')
EXTENDED_IMAGES = BASE_IMAGES + ('agent', 'egress')


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def manifest(root, excluded):
    return ''.join(f'{digest(path)}  ./{path.relative_to(root)}\n'
                   for path in sorted(root.rglob('*'), key=str)
                   if path.is_file() and path not in excluded)


class CandidateTest(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.key = Path(work.name) / 'test.key'
        self.root = Path(work.name) / 'candidate'
        self.bundle = self.root / 'bundle'
        self.bundle.mkdir(parents=True)
        inventory = self.root / 'inventory'
        inventory.mkdir()
        self.index = inventory / 'inventory.json'
        self.release = self.root / 'RELEASE.sha256'
        self.sums = self.bundle / 'SHA256SUMS'
        subprocess.check_call(['openssl', 'genpkey', '-algorithm', 'Ed25519', '-out', self.key])
        args = ['openssl', 'pkey', '-in', self.key, '-pubout']
        subprocess.check_call([*args, '-out', self.root / 'signer-public.pem'])
        self.pin = hashlib.sha256(subprocess.check_output([*args, '-outform', 'DER'])).hexdigest()
        (self.root / 'VERIFY.md').write_text('instructions')
        (self.root / 'SECURITY-REVIEW.md').write_text('test only')
        (self.bundle / 'REVISION').write_text(REVISION + '\n')
        (self.bundle / 'images.tar').write_text('stand-in for Docker save')
        self.mappings = self.bundle / 'IMAGES'
        self.write_images(BASE_IMAGES)

    def write_images(self, names):
        for report in self.index.parent.glob('*.cdx.json'):
            report.unlink()
        images = []
        lines = []
        for name in names:
            tag = f'cubebi-{name}:local'
            report = self.index.parent / f'cubebi-{name}.cdx.json'
            report.write_text(name)
            images.append({'tag': tag, 'file': report.name, 'sha256': digest(report)})
            lines.append(f'cubebi-build-{REVISION[:12]}-test01-{name}:local {tag}\n')
        self.mappings.write_text(''.join(lines))
        self.metadata = dict(images=images, revision=REVISION)
        self.sign_bundle()

    def sign_bundle(self):
        self.sums.write_text(manifest(self.bundle, [self.sums]))
        self.metadata['manifestSha256'] = digest(self.sums)
        self.sign(self.sums, 'bundle.sig')
        self.sign_inventory()

    def sign_inventory(self):
        self.index.write_text(json.dumps(self.metadata))
        self.sign(self.index, 'inventory.sig')
        self.seal()

    def sign(self, source, output):
        subprocess.check_call(['openssl', 'pkeyutl', '-sign', '-rawin', '-inkey', self.key,
                               '-in', source, '-out', self.root / output])

    def seal(self):
        self.release.write_text(manifest(self.root, [self.release, self.root / 'RELEASE.sha256.sig']))
        self.sign(self.release, 'RELEASE.sha256.sig')

    def check(self, error=None, pin=None, revision=REVISION):
        result = subprocess.run([SCRIPT, self.root, pin or self.pin, revision], capture_output=True,
                                text=True, timeout=10)
        self.assertEqual(result.returncode, int(error is not None), result.stderr)
        if error:
            self.assertIn(error, result.stderr)
        else:
            self.assertIn('3 signatures', result.stdout)
            self.assertIn(f"{len(self.metadata['images'])} image reports", result.stdout)

    def test_valid_and_read_only(self):
        before = manifest(self.root, [])
        self.check()
        self.assertEqual(before, manifest(self.root, []))

    def test_valid_extended_images(self):
        self.write_images(EXTENDED_IMAGES)
        self.metadata['images'].reverse()
        self.sign_inventory()
        self.check()

    def test_signed_incomplete_sets_with_matching_inventory(self):
        for names in (BASE_IMAGES[:-1], BASE_IMAGES + ('agent',), BASE_IMAGES + ('egress',),
                      BASE_IMAGES[:-2] + ('agent', 'egress')):
            with self.subTest(names=names):
                self.write_images(names)
                self.check('incomplete image list')

    def test_signed_unknown_images_with_matching_inventory(self):
        for names in (BASE_IMAGES, EXTENDED_IMAGES):
            with self.subTest(names=names):
                self.write_images(names[:-1] + ('unknown',))
                self.check('duplicate or unexpected target')

    def test_signed_invalid_mappings(self):
        lines = self.mappings.read_text().splitlines()
        source, target = lines[0].split()
        other_source = lines[1].split()[0]
        other_build = lines[1].replace('test01', 'test02')
        for case, replacement, error in (
            ('wrong revision', lines[0].replace(REVISION[:12], '0' * 12), 'invalid build tag'),
            ('bad identifier', lines[0].replace('test01', 'BAD!'), 'invalid build tag'),
            ('wrong image', f'{other_build.split()[0]} {target}', 'invalid build tag'),
            ('duplicate source', f'{other_source} {target}', 'invalid build tag'),
            ('duplicate target', other_build, 'duplicate or unexpected target'),
            ('missing target', source, 'invalid image mapping'),
            ('extra field', lines[0] + ' extra', 'invalid image mapping'),
        ):
            with self.subTest(case=case):
                self.mappings.write_text('\n'.join([replacement, *lines[1:]]) + '\n')
                self.sign_bundle()
                self.check(error)

    def test_signed_extended_inventory_missing_image(self):
        self.write_images(EXTENDED_IMAGES)
        self.metadata['images'].pop()
        self.sign_inventory()
        self.check('inventory image mismatch')

    def test_signed_extended_inventory_wrong_report_name(self):
        self.write_images(EXTENDED_IMAGES)
        agent, egress = self.metadata['images'][-2:]
        agent['tag'], egress['tag'] = egress['tag'], agent['tag']
        self.sign_inventory()
        self.check('inventory report mismatch')

    def test_independent_pins(self):
        self.check('fingerprint mismatch', pin='0' * 64)
        self.check('unexpected bundle revision', revision='0' * 40)

    def test_each_signature_required(self):
        for name in ('RELEASE.sha256.sig', 'inventory.sig', 'bundle.sig'):
            with self.subTest(name=name):
                sig = self.root / name
                saved = sig.read_bytes()
                sig.write_bytes(bytes(len(saved)))
                self.check('signature failed')
                sig.write_bytes(saved)

    def test_changed_file(self):
        (self.bundle / 'images.tar').write_text('changed')
        self.check('checksum mismatch')

    def test_extra_missing_and_linked_files(self):
        extra = self.bundle / '.hidden'
        extra.touch()
        self.check('incomplete RELEASE')
        extra.unlink()
        report = self.root / 'inventory/cubebi-cube.cdx.json'
        report.unlink()
        self.check('incomplete RELEASE')
        report.symlink_to(self.sums)
        self.check('symbolic link')

    def test_special_file(self):
        os.mkfifo(self.root / 'pipe')
        self.check('regular files only')

    def test_duplicate_manifest_path(self):
        lines = self.release.read_text().splitlines(keepends=True)
        lines[1] = lines[0]
        self.release.write_text(''.join(lines))
        self.sign(self.release, 'RELEASE.sha256.sig')
        self.check('file list mismatch')

    def test_extra_signed_inventory_file(self):
        (self.root / 'inventory/extra.cdx.json').touch()
        self.seal()
        self.check('unexpected inventory files')

    def test_mismatched_signed_manifests(self):
        (self.bundle / 'images.tar').write_text('different copy')
        self.seal()
        self.check('bundle checksums disagree')

    def test_signed_inventory_from_different_build(self):
        self.metadata['manifestSha256'] = '0' * 64
        self.sign_inventory()
        self.check('inventory does not match')

    def test_signed_report_mismatch(self):
        (self.root / 'inventory/cubebi-cube.cdx.json').write_text('changed')
        self.seal()
        self.check('report mismatch')

    def test_duplicate_inventory_entry(self):
        self.metadata['images'][0] = self.metadata['images'][1]
        self.sign_inventory()
        self.check('inventory image mismatch')


if __name__ == '__main__':
    unittest.main()
