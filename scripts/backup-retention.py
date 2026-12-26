"""Register a completed backup and prune scheduled sets under backup.sh's lock."""

import datetime
import fcntl
import hashlib
import os
import re
import stat
import sys


DIRECTORY = 9
MARKER = "scheduled-"


def require(condition, message):
    if not condition:
        raise SystemExit("CubeBI backup retention refused: " + message)


def timestamp(stamp):
    require(re.fullmatch(r"[0-9]{8}T[0-9]{6}Z-(?:[0-9a-f]{4,64}|nogit)", stamp),
            "invalid backup stamp")
    return datetime.datetime.strptime(stamp[:16], "%Y%m%dT%H%M%SZ")


def check_directory():
    info = os.fstat(DIRECTORY)
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.geteuid()
            and stat.S_IMODE(info.st_mode) == 0o700
            and os.path.samestat(info, os.stat("backups", follow_symlinks=False)),
            "unsafe backups directory or wrong lock descriptor")


def snapshot(info):
    require(stat.S_ISREG(info.st_mode) and info.st_uid == os.geteuid()
            and stat.S_IMODE(info.st_mode) == 0o600 and info.st_nlink == 1
            and info.st_size > 0, "unsafe or empty backup file")
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def current(name):
    return snapshot(os.stat(name, dir_fd=DIRECTORY, follow_symlinks=False))


def verify_file(name, checked, expected=None):
    before = current(name)
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_NOCTTY
    with os.fdopen(os.open(name, flags, dir_fd=DIRECTORY), "rb") as source:
        require(snapshot(os.fstat(source.fileno())) == before, "backup file changed")
        if expected is None:
            digest = hashlib.sha256()
            for chunk in iter(lambda: source.read(1024 * 1024), b""):
                digest.update(chunk)
        else:
            require(source.read(len(expected) + 1) == expected, "manifest or marker mismatch")
        require(snapshot(os.fstat(source.fileno())) == before, "backup file changed")
    checked[name] = before
    if expected is None:
        return digest.hexdigest()


def verify_set(stamp, checked):
    # Reproduce backup.sh's sha256sum output without opening paths from a manifest.
    names = (f"bi_app-{stamp}.dump", f"keycloak-{stamp}.dump",
             f"env-{stamp}", f"source-{stamp}.tar.gz")
    manifest = "".join(f"{verify_file(name, checked)}  backups/{name}\n"
                       for name in names).encode("ascii")
    verify_file("SHA256SUMS-" + stamp, checked, manifest)
    return (hashlib.sha256(manifest).hexdigest() + "\n").encode("ascii")


def main():
    require(len(sys.argv) == 3, "usage: backup-retention.py STAMP KEEP")
    stamp, count = sys.argv[1:]
    require(re.fullmatch(r"[1-9][0-9]{0,2}", count) and 2 <= int(count) <= 365,
            "KEEP must be a decimal integer from 2 to 365")
    fresh = timestamp(stamp)
    check_directory()
    fcntl.flock(DIRECTORY, fcntl.LOCK_EX | fcntl.LOCK_NB)
    checked = {}
    marker = verify_set(stamp, checked)
    older = sorted(name[len(MARKER):] for name in os.listdir(DIRECTORY)
                   if name.startswith(MARKER))
    expired = {}
    for index, previous in enumerate(older):
        require(timestamp(previous) < fresh, "new stamp must be later than all scheduled backups")
        files = {}
        expected = verify_set(previous, files)
        verify_file(MARKER + previous, files, expected)
        checked.update(files)
        if index < len(older) + 1 - int(count):
            expired.update(files)

    check_directory()
    for name, before in checked.items():
        require(current(name) == before, "backup file changed")
    name = MARKER + stamp
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW
    with os.fdopen(os.open(name, flags, 0o600, dir_fd=DIRECTORY), "wb") as output:
        output.write(marker)
        output.flush()
        os.fsync(output.fileno())
    verify_file(name, checked, marker)
    os.fsync(DIRECTORY)

    # Remove each marker last so an interrupted prune stays visible.
    for name, before in expired.items():
        require(current(name) == before, "backup file changed")
        os.unlink(name, dir_fd=DIRECTORY)
    os.fsync(DIRECTORY)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError):
        sys.exit("CubeBI backup retention refused: invalid date or backup file operation failed")
