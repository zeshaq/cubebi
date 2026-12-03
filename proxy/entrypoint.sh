#!/bin/sh
# Entry point of cubebi-proxy. Turns CUBEBI_ALLOWED_HOSTS (comma-separated, as the platform reads it) into the
# space-separated list the Caddyfile's host matcher takes (CUBEBI_PROXY_HOSTS), then starts Caddy.
# Every entry is trimmed and lower-cased, empty entries are dropped, and the proxy refuses to start on an entry that
# is not a plain host name (letters, digits, dots and hyphens): the list is placed into the Caddyfile as text, so
# anything else could change its meaning (a wildcard, a brace, a space). A port is not part of an entry.
set -eu
set -f
hosts=""
old_ifs=$IFS
IFS=','
for entry in ${CUBEBI_ALLOWED_HOSTS:-}; do
  IFS=$old_ifs
  name=$(printf '%s' "$entry" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' | tr 'A-Z' 'a-z')
  [ -n "$name" ] || continue
  case "$name" in
    *[!a-z0-9.-]* | .* | *. | -* | *..*)
      echo "cubebi-proxy: CUBEBI_ALLOWED_HOSTS has an entry that is not a plain host name: '$name'." >&2
      echo "cubebi-proxy: give host names only (letters, digits, dots, hyphens; no port, no wildcard), comma-separated." >&2
      exit 1 ;;
  esac
  hosts="$hosts $name"
done
IFS=$old_ifs
CUBEBI_PROXY_HOSTS="${hosts# }"
export CUBEBI_PROXY_HOSTS
echo "cubebi-proxy: answering to localhost, 127.0.0.1, [::1]${CUBEBI_PROXY_HOSTS:+ and $CUBEBI_PROXY_HOSTS}"
exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
