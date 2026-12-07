# realm: cubebi
# No offline tokens for bi-platform (plan 1.3, decision D-1.3-l; spike Q11). On a realm made by 0001, offline_access is
# an optional client scope of bi-platform, so an authorization request with scope=openid offline_access got a refresh
# token of type Offline, which is not bound to the sign-in session's idle and maximum (D-1.3-c). The platform asks for
# scope=openid only and alone holds the client secret, so this is defence in depth: after this script no request,
# whatever its URL asks for, can produce a token that outlives D-1.3-c's limits.
#
# It reads bi-platform's default and optional client scopes first and stops (die), changing nothing, unless they are
# exactly what the spike found: default acr, basic, email, profile, roles, web-origins; optional address,
# microprofile-jwt, organization, phone, with offline_access among them or already gone (gate P pass 4 note 3). Then it
# removes offline_access from the optional client scopes, if it is there, and reads both lists back. It changes
# nothing else: the realm's own default optional scopes, the realm role offline_access and the session settings stay
# (they equal D-1.3-c; spike Q11). Running it again changes nothing.
DEFAULT_SCOPES="acr,basic,email,profile,roles,web-origins"
OPTIONAL_SCOPES="address,microprofile-jwt,organization,phone"

cid="$(kc get clients -r "$REALM" -q clientId=bi-platform --fields id --format csv --noquotes)"
[ -n "$cid" ] && [ "$(printf '%s\n' "$cid" | wc -l)" -eq 1 ] || die "realm $REALM has no single client bi-platform."

# scopes <default|optional>: the client's scopes of that kind, by name, sorted and comma-separated.
scopes() {
  kc get "clients/$cid/$1-client-scopes" -r "$REALM" --fields name --format csv --noquotes | LC_ALL=C sort | paste -sd, -
}

defaults="$(scopes default)" || die "the default client scopes of bi-platform could not be read."
optional="$(scopes optional)" || die "the optional client scopes of bi-platform could not be read."
[ "$defaults" = "$DEFAULT_SCOPES" ] ||
  die "bi-platform's default client scopes are '$defaults', not '$DEFAULT_SCOPES'; nothing was changed."
case "$optional" in
  "address,microprofile-jwt,offline_access,organization,phone" | "$OPTIONAL_SCOPES") ;;
  *) die "bi-platform's optional client scopes are '$optional', not '$OPTIONAL_SCOPES' with or without offline_access; nothing was changed." ;;
esac

if [ "$optional" != "$OPTIONAL_SCOPES" ]; then
  sid="$(kc get "clients/$cid/optional-client-scopes" -r "$REALM" --fields id,name --format csv --noquotes |
    sed -n 's/^\([^,]*\),offline_access$/\1/p')"
  [ -n "$sid" ] && [ "$(printf '%s\n' "$sid" | wc -l)" -eq 1 ] ||
    die "the client scope offline_access of bi-platform could not be found; nothing was changed."
  kc delete "clients/$cid/optional-client-scopes/$sid" -r "$REALM" >/dev/null
fi

# Read back.
[ "$(scopes default)" = "$DEFAULT_SCOPES" ] || die "bi-platform's default client scopes read back as '$(scopes default)'."
[ "$(scopes optional)" = "$OPTIONAL_SCOPES" ] ||
  die "bi-platform's optional client scopes read back as '$(scopes optional)', not '$OPTIONAL_SCOPES'."
