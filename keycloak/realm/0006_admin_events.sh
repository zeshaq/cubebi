# realm: cubebi
# Keycloak's admin events on, for realm cubebi (plan 1.7 package 3, task 1.7.3, ADR 0032; decisions D-1.7-g and
# D-1.7-h). Every change made in realm cubebi through the admin API (the admin console, kcadm.sh) then leaves an admin
# event in Keycloak's database: the operation, the resource type and path (which holds the ids of the users and groups
# changed), the time, and who made it (realm, client, user id and the IP address Keycloak sees). It is a second store
# beside CubeBI's own audit_log, and the rules of plan 1.7 for audit_log do not cover it: it holds an IP address, the
# master administrator can clear it or turn it off, and it lives in the keycloak database.
#
# Target: admin events on (adminEventsEnabled), details off (adminEventsDetailsEnabled: no representation of the changed
# object is kept, D-1.7-g), no expiration (no realm attribute adminEventsExpiration, the key the admin console writes and
# Keycloak 26.8.2's clean-up reads: events are kept forever, D-1.7-h), and login events off (eventsEnabled; CubeBI
# records its own sign-ins).
#
# It reads the settings first and stops (die), changing nothing, unless they are what a realm made by 0001 holds (all
# three switches off, no attribute whose name holds "admin" and "expir" in any case) or already the target (admin events
# on, the rest as before). Then it writes the one field it changes, adminEventsEnabled, through realm_update (a merge),
# and reads the settings back. It changes nothing else. Running it again changes nothing.

# events_state: "<adminEventsEnabled>,<adminEventsDetailsEnabled>,<eventsEnabled> <expiration>", where <expiration> is
# "none" when the realm's attributes hold no key whose name holds both "admin" and "expir" (any case), and "set"
# otherwise. Fails when a read fails. The attributes are read from the whole realm representation: kcadm.sh's
# "--fields attributes" answers an empty map (spike of plan 1.7 package 3), which would hide an expiration. The answer
# must hold Keycloak's own attribute cibaBackchannelTokenDeliveryMode, which every realm of Keycloak 26.8.2 has, the proof
# that the attributes were read.
events_state() {
  local flags doc keys
  flags="$(kc get "realms/$REALM" --fields adminEventsEnabled,adminEventsDetailsEnabled,eventsEnabled --format csv --noquotes)" || return 1
  [[ "$flags" =~ ^(true|false),(true|false),(true|false)$ ]] || return 1
  doc="$(kc get "realms/$REALM")" || return 1
  printf '%s\n' "$doc" | grep -q '"cibaBackchannelTokenDeliveryMode" *:' || return 1
  keys="$(printf '%s\n' "$doc" | grep -oE '"[^"]*" *:' | grep -iE 'admin' | grep -icE 'expir' || true)"
  printf '%s %s' "$flags" "$([ "$keys" = 0 ] && echo none || echo set)"
}

before="$(events_state)" || die "0006: the events settings of realm $REALM could not be read; nothing was changed."
case "$before" in
  "false,false,false none") ;;
  "true,false,false none") ;;
  *) die "0006: realm $REALM's events settings are '$before' (adminEventsEnabled,adminEventsDetailsEnabled,eventsEnabled and the admin events expiration), not 'false,false,false none' as 0001 leaves them or 'true,false,false none'; nothing was changed." ;;
esac
if [ "$before" != "true,false,false none" ]; then
  printf '%s' '{"adminEventsEnabled":true}' | realm_update "$REALM" >/dev/null ||
    die "0006: admin events of realm $REALM could not be turned on."
fi
after="$(events_state)" || die "0006: the events settings of realm $REALM could not be read back."
[ "$after" = "true,false,false none" ] ||
  die "0006: realm $REALM's events settings read back as '$after', not 'true,false,false none'."
say "0006: admin events of realm $REALM on (they were $([ "$before" = "true,false,false none" ] && echo on || echo off)); details off, no expiration, login events off." >&2
unset before after
