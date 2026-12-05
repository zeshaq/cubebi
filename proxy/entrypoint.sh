#!/bin/sh
# Entry point of cubebi-proxy. Turns CUBEBI_ALLOWED_HOSTS (comma-separated, as the platform reads it) into the
# space-separated list the Caddyfile's host matcher takes (CUBEBI_PROXY_HOSTS), derives the only Host the admin
# listener accepts (CUBEBI_ADMIN_HOSTPORT, 127.0.0.1:<port>) from KEYCLOAK_ADMIN_URL and the app's one address
# (CUBEBI_PUBLIC_HOSTPORT, 127.0.0.1:<port>) from CUBEBI_PUBLIC_URL, then starts Caddy. Each derived value is placed
# into the Caddyfile as text, so a value of any other shape stops the proxy before Caddy starts (exit 1, a message
# naming the variable). scripts/test-proxy.sh tests the refusals.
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
# port_ok <port>: digits only, no leading zero, 1 to 65535.
port_ok() {
  case "$1" in "" | *[!0-9]* | 0*) return 1 ;; esac
  [ "${#1}" -le 5 ] && [ "$1" -le 65535 ]
}
admin_url="${KEYCLOAK_ADMIN_URL:-}"
case "$admin_url" in
  http://127.0.0.1:*/auth)
    admin_port="${admin_url#http://127.0.0.1:}"; admin_port="${admin_port%/auth}" ;;
  *) admin_port="" ;;
esac
if ! port_ok "$admin_port"; then
  echo "cubebi-proxy: KEYCLOAK_ADMIN_URL must look like http://127.0.0.1:<port>/auth; got '$admin_url'." >&2
  exit 1
fi
CUBEBI_ADMIN_HOSTPORT="127.0.0.1:$admin_port"
export CUBEBI_ADMIN_HOSTPORT
# CUBEBI_PUBLIC_URL is the app's one address (docker-compose.yml, plan 1.3 D-1.3-a and D-1.3-i), for example
# http://127.0.0.1:18450: exactly http://127.0.0.1:<port>, no path, no trailing slash. A page load whose Host is not
# exactly 127.0.0.1:<that port> is redirected there, and /auth answers only there (Caddyfile).
public_url="${CUBEBI_PUBLIC_URL:-}"
case "$public_url" in
  http://127.0.0.1:*) public_port="${public_url#http://127.0.0.1:}" ;;
  *) public_port="" ;;
esac
# Port 80 is refused too (G1 review of plan 1.3 package 0, note 5): a browser leaves the default port :80 out of Host,
# so every page load would arrive as Host 127.0.0.1, never equal 127.0.0.1:80, and be redirected to itself forever.
# (The admin listener has no such loop: with port 80 it would answer every request with its 403, so a wrong admin
# port fails visibly and is left to the shape check above.)
if ! port_ok "$public_port" || [ "$public_port" = 80 ]; then
  echo "cubebi-proxy: CUBEBI_PUBLIC_URL must look like http://127.0.0.1:<port> (no path, no trailing slash, not port 80); got '$public_url'." >&2
  exit 1
fi
CUBEBI_PUBLIC_HOSTPORT="127.0.0.1:$public_port"
export CUBEBI_PUBLIC_HOSTPORT
echo "cubebi-proxy: answering to localhost, 127.0.0.1, [::1]${CUBEBI_PROXY_HOSTS:+ and $CUBEBI_PROXY_HOSTS}; page loads and /auth only at $CUBEBI_PUBLIC_HOSTPORT (others redirected or refused); admin listener only to $CUBEBI_ADMIN_HOSTPORT"
exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
