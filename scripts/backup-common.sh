# Shared by backup.sh and restore.sh. The checkout determines every path and
# target. Only the slot and the explicit --live switch participate in binding.
backup_die() {
  printf 'CubeBI backup/restore refused: %s\n' "$*" >&2
  exit 1
}

backup_regular() {
  [[ -f $1 && ! -L $1 && -r $1 && -s $1 ]] || backup_die "expected a readable, nonempty regular file at $1"
}

backup_bind() {
  local live=$1 name
  umask 077
  set -o noclobber
  for name in "${!COMPOSE_@}" "${!DOCKER_@}" "${!GIT_@}" "${!CUBEBI_@}" DUMP KEYCLOAK_DUMP; do
    [[ $name == CUBEBI_SLOT || ! -v $name ]] || backup_die "unset $name first"
  done
  backup_regular scripts/slots.sh
  # shellcheck source=scripts/slots.sh
  source scripts/slots.sh
  slot_bind "$PWD" "${0##*/}"
  runbook=docs/runbooks/backup-restore.md
  [[ ! -L docs && ! -L docs/runbooks ]] || backup_die "symlink in runbook path"
  backup_regular "$runbook"
  backup_regular .env
  backup_regular docker-compose.yml
  backup_regular scripts/verify.sh
  case "$SLOT_KIND:$SLOT:$live" in
    main:0:yes)
      project=cubebi
      revision="$(_slot_git rev-parse --verify HEAD)"
      _slot_git show "$revision:$runbook" | cmp -s - "$runbook" ||
        backup_die "the runbook must match HEAD"
      ;;
    main:*) backup_die "the main stack requires --live" ;;
    copy:?:no)
      [[ ! -e .git && ! -L .git ]] || backup_die "expected an exported rehearsal copy"
      project="$(slot_copy_project "$SLOT")"
      ;;
    *) backup_die "use a rehearsal export or the main checkout with --live" ;;
  esac

  # Compose must use this tree and the same project as the named containers.
  # Keep caller-supplied dump paths, verification settings and shell startup
  # files out of the child bash. An export must never find a parent checkout.
  stack_env=(env -i "PATH=$PATH" "HOME=$HOME" "CUBEBI_SLOT=$SLOT"
    "GIT_CEILING_DIRECTORIES=${PWD%/*}" "COMPOSE_PROJECT_NAME=$project"
    COMPOSE_FILE=docker-compose.yml DOCKER_CONTEXT=default)
}

# Match the six verifier settings of the slot's rehearsal.
backup_verify_env() {
  stack_env+=("CUBEBI_PREFIX=$project"
    "CUBEBI_URL=http://127.0.0.1:$(slot_port "$SLOT" 18550)"
    "CUBE_URL=http://127.0.0.1:$(slot_port "$SLOT" 18551)"
    "CUBEBI_ADMIN_URL=http://127.0.0.1:$(slot_port "$SLOT" 18556)"
    "CUBEBI_SUBNET=$(slot_copy_subnet "$SLOT")"
    "CUBEBI_ENV_FILE=$PWD/.env")
}

backup_directory() {
  local entry
  if [[ $1 == create && ! -e backups && ! -L backups ]]; then
    mkdir -m 700 backups
  fi
  [[ -d backups && ! -L backups && -O backups ]] || backup_die "unsafe backups directory"
  exec 9< backups
  flock -n 9 || backup_die "another backup or restore is in progress"
  if [[ $1 == create ]]; then
    chmod 700 backups
    # noclobber alone does not protect devices or named pipes.
    entry="$(find backups -mindepth 1 -maxdepth 1 ! -type f \
      \( -name 'bi_app-*' -o -name 'keycloak-*' -o -name 'env-*' -o -name 'source-*' -o -name 'SHA256SUMS-*' \) -print -quit)"
    [[ -z $entry ]] || backup_die "unsafe backup path: $entry"
  fi
  [[ $(stat -c %a backups) == 700 ]] || backup_die "backups must have mode 700"
}

backup_stack() {
  local binding running container owner service
  binding="$("${stack_env[@]}" docker container inspect --format \
    '{{index .Config.Labels "com.docker.compose.project"}}|{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$project-db")"
  [[ $binding == "$project|$PWD" ]] || backup_die "database does not belong to this project and directory"
  running="$("${stack_env[@]}" docker ps --format \
    '{{.Names}}|{{.Label "com.docker.compose.project"}}|{{.Label "com.docker.compose.service"}}')"
  while IFS='|' read -r container owner service; do
    if [[ $container == "$project-worker" || ( $owner == "$project" && $service == worker ) ]]; then
      backup_die "stop the optional worker first, as described in the runbook"
    fi
  done <<< "$running"
}

# Accept exactly one complete shell fence starting with the requested marker.
# Capture the whole result before starting bash, even on a malformed document.
backup_block() {
  local block
  block="$(awk -v mark="# runbook-block: $1" '
    $0 == mark {
      if (++seen != 1 || !shell || NR != start + 1) exit 1
      emit = 1
    }
    /^```/ {
      if (!inside) {
        inside = 1
        shell = ($0 ~ /^```(sh|bash)$/)
        start = NR
      } else if ($0 ~ /^```[[:space:]]*$/) {
        if (emit) complete = (NR > start + 2)
        emit = inside = shell = 0
      } else if (emit) exit 1
      next
    }
    emit { print }
    END { if (!complete || seen != 1) exit 1 }
  ' "$runbook")" || backup_die "missing, duplicate or malformed $1 block"
  if [[ $SLOT_KIND == copy ]]; then
    block=${block//cubebi-/$project-}
  fi
  "${stack_env[@]}" bash -c "$block" </dev/null
}

backup_paths() {
  [[ $1 =~ ^[0-9]{8}T[0-9]{6}Z-([0-9a-f]{4,64}|nogit)$ ]] || backup_die "invalid backup stamp"
  stamp=$1
  app_dump="backups/bi_app-$stamp.dump"
  kc_dump="backups/keycloak-$stamp.dump"
  archive="backups/source-$stamp.tar.gz"
  manifest="backups/SHA256SUMS-$stamp"
  files=("$app_dump" "$kc_dump" "backups/env-$stamp" "$archive")
}

backup_private() {
  local file
  for file in "$@"; do
    backup_regular "$file"
    [[ -O $file && $(stat -c %a:%h "$file") == 600:1 ]] || backup_die "expected a private, unlinked file at $file"
  done
}
