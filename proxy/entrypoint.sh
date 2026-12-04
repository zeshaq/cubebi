#!/bin/sh
# Entry point of cubebi-proxy. Turns CUBEBI_ALLOWED_HOSTS (comma-separated, as the platform reads it) into the
# space-separated list the Caddyfile's host matcher takes (CUBEBI_PROXY_HOSTS), derives the only Host the admin
# listener accepts (CUBEBI_ADMIN_HOSTPORT, 127.0.0.1:<port>) from KEYCLOAK_ADMIN_URL, then starts Caddy.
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
# KEYCLOAK_ADMIN_URL is the admin console's public base URL (docker-compose.yml; ADR 0022), for example
# http://127.0.0.1:18456/auth. The admin listener answers only to the Host 127.0.0.1:<that port>. The value is placed
# into the Caddyfile as text, so anything but this exact shape stops the proxy.
admin_url="${KEYCLOAK_ADMIN_URL:-}"
case "$admin_url" in
  http://127.0.0.1:*/auth)
    admin_port="${admin_url#http://127.0.0.1:}"; admin_port="${admin_port%/auth}" ;;
  *) admin_port="" ;;
esac
case "$admin_port" in
  "" | *[!0-9]* | 0*)
    echo "cubebi-proxy: KEYCLOAK_ADMIN_URL must look like http://127.0.0.1:<port>/auth; got '$admin_url'." >&2
    exit 1 ;;
esac
CUBEBI_ADMIN_HOSTPORT="127.0.0.1:$admin_port"
export CUBEBI_ADMIN_HOSTPORT
echo "cubebi-proxy: answering to localhost, 127.0.0.1, [::1]${CUBEBI_PROXY_HOSTS:+ and $CUBEBI_PROXY_HOSTS}; admin listener only to $CUBEBI_ADMIN_HOSTPORT"
exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
