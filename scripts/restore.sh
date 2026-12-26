#!/usr/bin/env bash
# CUBEBI_SLOT=N bash scripts/restore.sh [--live] --confirm {bi_app|keycloak} STAMP
# Take a fresh backup first. Restore one database only. Follow the runbook
# for checks and put-back or cleanup. Never unpack source or replace .env.
set -euo pipefail
unset CDPATH
[[ ! -L ${BASH_SOURCE[0]} ]] || exit 1
cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
[[ ! -L scripts && ! -L scripts/backup-common.sh ]] || exit 1
# shellcheck source=scripts/backup-common.sh
source scripts/backup-common.sh

live=no
if [[ ${1-} == --live ]]; then
  live=yes
  shift
fi
[[ $# == 3 && $1 == --confirm && ( $2 == bi_app || $2 == keycloak ) ]] ||
  backup_die "usage: bash scripts/restore.sh [--live] --confirm {bi_app|keycloak} STAMP"
backup_paths "$3"
backup_bind "$live"
backup_directory read
backup_private "${files[@]}" "$manifest"
# Compare the exact list, order, paths and digests. Never ask sha256sum to
# open paths supplied by the manifest. This checks integrity, not provenance.
sha256sum -- "${files[@]}" | cmp -s - "$manifest" || backup_die "backup integrity check failed"
backup_stack
if [[ $SLOT_KIND == copy ]]; then
  backup_verify_env
fi
case $2 in
  bi_app)
    stack_env+=("DUMP=$app_dump")
    backup_block restore
    ;;
  keycloak)
    stack_env+=("KEYCLOAK_DUMP=$kc_dump")
    backup_block restore-keycloak
    ;;
esac
