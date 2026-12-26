import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[2] / "scripts/bundle-sbom.py"
REVISION = "0123456789abcdef" * 2 + "01234567"
PREFIX = f"cubebi-build-{REVISION[:12]}-abcdefghij"
NAMES = "cube db-setup docs keycloak platform proxy realm store postgres".split()
AI_NAMES = NAMES + ["agent", "egress"]


def digest(data):
    return hashlib.sha256(data).hexdigest()


def blob_path(data):
    return "blobs/sha256/" + digest(data)


def add_file(archive, path, data):
    member = tarfile.TarInfo(path)
    member.size = len(data)
    archive.addfile(member, io.BytesIO(data))


SYFT = r'''
import hashlib, json, os, sys, tarfile
from pathlib import Path

scan, source, n, name, v, version, out, dest, quiet = sys.argv[1:]
assert (scan, n, v, out, quiet) == ("scan", "--source-name", "--source-version", "-o", "--quiet")
assert source.startswith("docker-archive:") and dest.startswith("cyclonedx-json=")
assert name.startswith("cubebi-") and version == "0123456789abcdef" * 2 + "01234567"
assert os.environ["SYFT_CHECK_FOR_APP_UPDATE"] == "false"
assert os.environ["SYFT_JAVA_USE_NETWORK"] == "false"
assert "SCAN_MODE" not in os.environ
service = name[len("cubebi-"):]
with tarfile.open(source.split(":", 1)[1]) as archive:
    image, = json.load(archive.extractfile("manifest.json"))
    tag, = image["RepoTags"]
    assert tag in (f"cubebi-build-{version[:12]}-abcdefghij-{service}:local", name + ":local")
    layer, = image["Layers"]
    for path, kind in ((image["Config"], "config"), (layer, "layer")):
        data = archive.extractfile(path).read()
        assert data == f"{kind}-{service}".encode()
        assert path == "blobs/sha256/" + hashlib.sha256(data).hexdigest()

log = Path(__file__).with_name("scans")
mode = log.with_name("mode").read_text() if log.exists() else "ok"
with log.open("a") as stream:
    print(name, file=stream)
if mode == "fail":
    sys.exit(7)
bom = {
    "bomFormat": "CycloneDX",
    "specVersion": "1.5",
    "version": 1,
    "metadata": {"component": {"type": "container", "name": name, "version": version}},
    "components": [] if mode == "empty" else [{"type": "library", "name": service}],
}
Path(dest.split("=", 1)[1]).write_text(json.dumps(bom))
'''


class BundleSbomTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.bundle = self.root / "bundle"
        self.bundle.mkdir()
        self.output = self.root / "sboms"
        self.log = self.root / "scans"
        syft = self.root / "syft"
        syft.write_text(f"#!{sys.executable}\n" + SYFT)
        syft.chmod(0o700)
        (self.root / "python3").symlink_to(sys.executable)
        (self.bundle / "REVISION").write_text(REVISION + "\n")
        self.write_mapping(NAMES)

    def write_mapping(self, names):
        (self.bundle / "IMAGES").write_text("".join(
            f"{PREFIX}-{name}:local cubebi-{name}:local\n" for name in names
        ))

    def make_bundle(self, names=NAMES):
        manifest = []
        with tarfile.open(self.bundle / "images.tar", "w") as archive:
            written = set()
            for name in names:
                config = f"config-{name}".encode()
                layer = f"layer-{name}".encode()
                for data in (config, layer):
                    if data not in written:
                        add_file(archive, blob_path(data), data)
                        written.add(data)
                manifest.append({
                    "RepoTags": [f"{PREFIX}-{name}:local"],
                    "Config": blob_path(config),
                    "Layers": [blob_path(layer)],
                })
            add_file(archive, "manifest.json", json.dumps(manifest).encode())
        sums = "".join(
            f"{digest((self.bundle / path).read_bytes())}  ./{path}\n"
            for path in ("IMAGES", "REVISION", "images.tar")
        ).encode()
        (self.bundle / "SHA256SUMS").write_bytes(sums)
        return digest(sums)

    def invoke(self, checksum, mode="ok"):
        (self.root / "mode").write_text(mode)
        return subprocess.run(
            [SCRIPT, self.bundle, checksum, self.output], cwd=self.root,
            env={"PATH": str(self.root), "SCAN_MODE": mode},
            capture_output=True, text=True, timeout=30,
        )

    def reject(self, checksum, mode="ok"):
        result = self.invoke(checksum, mode)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(os.path.lexists(self.output))

    def test_inventory(self):
        self.assert_inventory(NAMES)

    def test_ai_inventory(self):
        self.write_mapping(AI_NAMES)
        self.assert_inventory(AI_NAMES)

    def assert_inventory(self, names):
        checksum = self.make_bundle(names)
        result = self.invoke(checksum)
        self.assertEqual(result.returncode, 0, result.stderr)
        inventory = json.loads((self.output / "inventory.json").read_bytes())
        self.assertEqual(inventory["revision"], REVISION)
        self.assertEqual(inventory["manifestSha256"], checksum)
        images = inventory["images"]
        self.assertCountEqual([i["tag"] for i in images], [f"cubebi-{n}:local" for n in names])
        self.assertCountEqual(self.log.read_text().splitlines(), [f"cubebi-{n}" for n in names])
        for entry in images:
            name = entry["tag"].split(":")[0]
            service = name[len("cubebi-"):]
            path = (self.output / entry["file"]).resolve()
            self.assertIn(self.output.resolve(), path.parents)
            data = path.read_bytes()
            bom = json.loads(data)
            self.assertEqual(bom["bomFormat"], "CycloneDX")
            component = bom["metadata"]["component"]
            self.assertEqual((component["name"], component["version"]), (name, REVISION))
            self.assertEqual(entry["sha256"], digest(data))
            self.assertEqual(entry["components"], len(bom["components"]))
            self.assertGreater(entry["components"], 0)
            self.assertEqual(entry["config"], blob_path(f"config-{service}".encode()))

    def test_wrong_manifest_digest(self):
        self.make_bundle()
        self.reject("0" * 64)

    def test_tampered_archive(self):
        checksum = self.make_bundle()
        with (self.bundle / "images.tar").open("ab") as archive:
            archive.write(b"tampered")
        self.reject(checksum)

    def test_modified_tag_map(self):
        checksum = self.make_bundle()
        (self.bundle / "IMAGES").write_text("")
        self.reject(checksum)
        self.assertFalse(self.log.exists())

    def test_unexpected_mapping(self):
        mapping = self.bundle / "IMAGES"
        mapping.write_text(mapping.read_text().replace(" cubebi-cube:local", " cubebi-extra:local"))
        self.reject(self.make_bundle())
        self.assertFalse(self.log.exists())

    def test_incomplete_ai_pair(self):
        for service in ("agent", "egress"):
            with self.subTest(only=service):
                names = NAMES + [service]
                self.write_mapping(names)
                self.reject(self.make_bundle(names))
                self.assertFalse(self.log.exists())

    def test_ai_bundle_requires_all_base_images(self):
        names = AI_NAMES[1:]
        self.write_mapping(names)
        self.reject(self.make_bundle(names))
        self.assertFalse(self.log.exists())

    def test_extra_ai_bundle_image(self):
        names = AI_NAMES + ["extra"]
        self.write_mapping(names)
        self.reject(self.make_bundle(names))
        self.assertFalse(self.log.exists())

    def test_duplicate_ai_mapping(self):
        self.write_mapping(AI_NAMES + ["agent"])
        self.reject(self.make_bundle(AI_NAMES))
        self.assertFalse(self.log.exists())

    def test_input_symlink(self):
        checksum = self.make_bundle()
        path = self.bundle / "images.tar"
        path.rename(self.root / "elsewhere")
        path.symlink_to(self.root / "elsewhere")
        self.reject(checksum)

    def test_output_inside_bundle(self):
        self.output = self.bundle / "reports"
        self.reject(self.make_bundle())
        self.assertFalse(self.log.exists())

    def test_duplicate_image(self):
        self.reject(self.make_bundle(NAMES[:-1] + NAMES[:1]))

    def test_missing_image(self):
        self.reject(self.make_bundle(NAMES[:-1]))

    def test_scanner_failure(self):
        self.reject(self.make_bundle(), "fail")
        self.assertGreaterEqual(len(self.log.read_text().splitlines()), 2)

    def test_empty_components(self):
        self.reject(self.make_bundle(), "empty")
        self.assertGreaterEqual(len(self.log.read_text().splitlines()), 2)

    def test_existing_output(self):
        self.output.mkdir()
        marker = self.output / "keep"
        marker.write_bytes(b"original")
        result = self.invoke(self.make_bundle())
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(list(self.output.iterdir()), [marker])
        self.assertEqual(marker.read_bytes(), b"original")


if __name__ == "__main__":
    unittest.main()
