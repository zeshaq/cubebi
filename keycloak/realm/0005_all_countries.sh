# realm: cubebi
# The group all-countries (plan 1.4 package 2, task 1.4.2, ADR 0030): a member sees every country's rows of the sample
# model's views (and, with the group finance as well, the true cost, gross_profit and gross_margin). The first
# administrator keeps seeing every row through this group, not through its realm role (a role is not a group in the
# token Cube gets, and roles are epic 1.5's).
#
# What it does, once per realm (the driver records it; on a fresh realm it runs before the driver's step 6, which then
# puts the account it creates or adopts in the group itself):
#   1. Creates the top-level group all-countries when the realm has none (by exact path /all-countries).
#   2. Adds to it the account whose id the realm attribute cubebi_first_admin names (the id is the marker's last
#      field), when the marker exists and the account does: by id, never by the name owner, which another person may
#      hold later.
#   3. Adds to it the user demo-admin (scripts/seed-users.sh), when it exists.
#   4. Reads every membership it added back.
# A read that fails is never taken for "absent": only an empty marker, an empty exact search for demo-admin, or
# Keycloak's own "Resource not found" for exactly the marker's account counts as absent; any other failure stops the
# script, unrecorded, so the next deploy runs it again. A successful read of the account is judged by its output only,
# so a line on stderr (a warning of kcadm.sh) neither stops the script nor passes a failed read. Running it again changes nothing (it adds only what is missing).
# It changes no other user, group, role or setting. Its one line of output goes to stderr (the driver discards a
# script's stdout).
GROUP=all-countries

# group_id: the id of the top-level group /all-countries, or nothing; fails when the search fails.
group_id() {
  local out
  out="$(kc get groups -r "$REALM" -q search="$GROUP" -q exact=true --fields id,path --format csv --noquotes)" || return 1
  local id path
  while IFS=, read -r id path; do [ "$path" != "/$GROUP" ] || printf '%s\n' "$id"; done <<<"$out"
}
gid="$(group_id)" || die "0005: the groups of realm $REALM could not be read."
created=no
if [ -z "$gid" ]; then
  printf '{"name":%s}' "$(json_str "$GROUP")" | kc_in create groups -r "$REALM" -f - >/dev/null ||
    die "0005: the group $GROUP could not be created."
  gid="$(group_id)" || die "0005: the group $GROUP was created, but the groups could not be read back."
  created=yes
fi
[[ "$gid" =~ ^[0-9a-f-]{36}$ ]] || die "0005: realm $REALM has no single group /$GROUP (read '$gid')."

# member_of <user id>: 0 the user is in the group, 1 not; 2 the memberships could not be read.
member_of() {
  local out
  out="$(kc get "users/$1/groups" -r "$REALM" --fields id --format csv --noquotes)" || return 2
  printf '%s\n' "$out" | grep -qxF -- "$gid" && return 0
  return 1
}
# add_member <user id> <what>: adds the user when missing and reads the membership back; sets ADDED to "added" or
# "already". Not run in a command substitution, so that its die stops the script.
add_member() {
  local rc=0
  member_of "$1" || rc=$?
  case "$rc" in
    0) ADDED=already; return 0 ;;
    1) kc update "users/$1/groups/$gid" -r "$REALM" -n >/dev/null || die "0005: $2 could not be added to $GROUP." ;;
    *) die "0005: the groups of $2 could not be read." ;;
  esac
  rc=0; member_of "$1" || rc=$?
  [ "$rc" -eq 0 ] || die "0005: $2 was added to $GROUP, but the membership did not read back."
  ADDED=added
}

# The first administrator, by the id the marker names.
marker="$(kc get "realms/$REALM" --fields 'attributes(cubebi_first_admin)' --format csv --noquotes)" ||
  die "0005: the first-administrator marker of realm $REALM could not be read."
admin="no marker"
if [ -n "$marker" ]; then
  id="${marker##* }"
  [[ "$id" =~ ^[0-9a-f-]{36}$ ]] || die "0005: the first-administrator marker does not end with a user id."
  # A successful read is judged by its output alone (a line kcadm.sh might write to stderr does not count); a failed
  # one by its message, read in a second request, which must be exactly Keycloak's "not found" for this account.
  rc=0; out="$(kc get "users/$id" -r "$REALM" --fields id --format csv --noquotes 2>/dev/null)" || rc=$?
  if [ "$rc" -eq 0 ] && [ "$out" = "$id" ]; then
    add_member "$id" "the first administrator"; admin="first administrator $ADDED"
  elif [ "$rc" -ne 0 ] && [ "$(kc get "users/$id" -r "$REALM" --fields id --format csv --noquotes 2>&1 >/dev/null | grep -v '^$')" = \
    "Resource not found for url: $KEYCLOAK_URL/admin/realms/$REALM/users/$id" ]; then
    admin="the marker's account no longer exists"
  else
    die "0005: the first administrator's account could not be read."
  fi
fi

# demo-admin, when it exists.
ids="$(kc get users -r "$REALM" -q username=demo-admin -q exact=true --fields id --format csv --noquotes)" ||
  die "0005: the exact search for demo-admin failed."
demo="no demo-admin"
if [ -n "$ids" ]; then
  [[ "$ids" =~ ^[0-9a-f-]{36}$ ]] || die "0005: more than one user, or an unexpected answer, for demo-admin."
  add_member "$ids" demo-admin; demo="demo-admin $ADDED"
fi
say "0005: group $GROUP $([ "$created" = yes ] && echo created || echo existed); $admin; $demo." >&2
unset marker id ids out rc ADDED
