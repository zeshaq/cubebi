#!/usr/bin/env bash
# CUBEBI_SLOT=N bash scripts/backup.sh [--live] [--scheduled KEEP]
# Run in an exported rehearsal tree, or explicitly opt into main (slot 0).
# Keep the four artifacts and SHA256SUMS-STAMP together under backups/.
set -euo pipefail
unset CDPATH
[[ ! -L ${BASH_SOURCE[0]} ]] || exit 1
cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
[[ ! -L scripts && ! -L scripts/backup-common.sh ]] || exit 1
# shellcheck source=scripts/backup-common.sh
source scripts/backup-common.sh

live=no
keep=
if [[ ${1-} == --live ]]; then
  live=yes
  shift
fi
if [[ $# == 2 && $1 == --scheduled && $2 =~ ^[1-9][0-9]{0,2}$ ]] && (( $2 >= 2 && $2 <= 365 )); then
  keep=$2
  backup_regular scripts/backup-retention.py
elif (( $# )); then
  backup_die "usage: bash scripts/backup.sh [--live] [--scheduled KEEP] (2 to 365 sets)"
fi
backup_bind "$live"
backup_stack
backup_directory create

# Only a completed runbook block prints the stamp. Never select by mtime or
# reconstruct it from a second clock reading.
result="$(backup_block backup)"
[[ $result =~ backups/bi_app-([[:alnum:]-]+)\.dump, ]] || backup_die "could not identify the completed backup"
backup_paths "${BASH_REMATCH[1]}"
backup_private "$app_dump" "$kc_dump" "backups/env-$stamp"
if [[ $SLOT_KIND == main ]]; then
  [[ $revision == "${stamp#*-}"* ]] || backup_die "HEAD changed during the backup"
  _slot_git archive --format=tar.gz "$revision" > "$archive"
else
  [[ $stamp == *-nogit ]] || backup_die "unexpected checkout in the rehearsal export"
  # Rehearsals contain an export, with copy-specific Compose configuration.
  # Take only model and configuration sources, never the whole working folder.
  shopt -s nullglob
  sources=(docker-compose*.yml)
  for path in cube model models config cube.js; do
    if [[ -e $path || -L $path ]]; then sources+=("$path"); fi
  done
  unsafe="$(find "${sources[@]}" ! -type f ! -type d -print -quit)"
  [[ -z $unsafe ]] || backup_die "unsafe path in exported source: $unsafe"
  env -i "PATH=$PATH" tar --exclude=.env --exclude=node_modules --exclude=.git \
    -czf - -- "${sources[@]}" > "$archive"
fi
backup_private "$archive"
sha256sum -- "${files[@]}" > "$manifest"
backup_private "$manifest"
if [[ -n $keep ]]; then
  # The helper shares fd 9 and the existing exclusive lock through registration and pruning.
  python3 -I scripts/backup-retention.py "$stamp" "$keep"
fi
printf '%s\nSource archive: %s\nManifest: %s\nStamp: %s\n' "$result" "$archive" "$manifest" "$stamp"
