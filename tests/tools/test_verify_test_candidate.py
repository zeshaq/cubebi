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
        images = []
        for number in range(9):
            name = f'cubebi-{number}'
            report = inventory / (name + '.cdx.json')
            report.write_text(str(number))
            images.append({'tag': name + ':local', 'file': report.name, 'sha256': digest(report)})
        (self.bundle / 'IMAGES').write_text(''.join(f"build-{i} {image['tag']}\n"
                                                    for i, image in enumerate(images)))
        self.sums.write_text(manifest(self.bundle, []))
        self.metadata = dict(images=images, revision=REVISION, manifestSha256=digest(self.sums))
        self.index.write_text(json.dumps(self.metadata))
        self.sign(self.index, 'inventory.sig')
        self.sign(self.sums, 'bundle.sig')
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

    def test_valid_and_read_only(self):
        before = manifest(self.root, [])
        self.check()
        self.assertEqual(before, manifest(self.root, []))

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
        report = self.root / 'inventory/cubebi-0.cdx.json'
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
        self.index.write_text(json.dumps(self.metadata))
        self.sign(self.index, 'inventory.sig')
        self.seal()
        self.check('inventory does not match')

    def test_signed_report_mismatch(self):
        (self.root / 'inventory/cubebi-0.cdx.json').write_text('changed')
        self.seal()
        self.check('report mismatch')

    def test_duplicate_inventory_entry(self):
        self.metadata['images'][0] = self.metadata['images'][1]
        self.index.write_text(json.dumps(self.metadata))
        self.sign(self.index, 'inventory.sig')
        self.seal()
        self.check('inventory image mismatch')


if __name__ == '__main__':
    unittest.main()
