# realm: cubebi
# The directory reads users and groups only. kc-admin-api is required by Keycloak 26.8's audience check.
# Keycloak generates the initial secret. The driver reconciles it after recording the migration.
lookup_client() {
  kc get clients -r "$REALM" -q "clientId=$1" --fields id --format csv --noquotes
}
client=$(lookup_client bi-directory)
if [[ -z "$client" ]]; then
  kc_in create clients -r "$REALM" -f - <<'JSON'
{
  "clientId":"bi-directory", "protocol":"openid-connect", "enabled":true,
  "publicClient":false, "clientAuthenticatorType":"client-secret",
  "serviceAccountsEnabled":true, "standardFlowEnabled":false,
  "directAccessGrantsEnabled":false, "implicitFlowEnabled":false,
  "fullScopeAllowed":false, "defaultClientScopes":["basic","roles","kc-admin-api"],
  "optionalClientScopes":[], "redirectUris":[], "webOrigins":[]
}
JSON
  client=$(lookup_client bi-directory)
fi
management=$(lookup_client realm-management)
[[ "$client" =~ ^[a-f0-9-]{36}$ && "$management" =~ ^[a-f0-9-]{36}$ ]] || die "0007: expected unique directory and management clients."
settings=$(kc get "clients/$client" -r "$REALM")
for field in '"enabled" : true' '"serviceAccountsEnabled" : true' '"publicClient" : false' \
  '"clientAuthenticatorType" : "client-secret"' '"protocol" : "openid-connect"' \
  '"standardFlowEnabled" : false' '"implicitFlowEnabled" : false' '"directAccessGrantsEnabled" : false' \
  '"fullScopeAllowed" : false' '"redirectUris" : [ ]' '"webOrigins" : [ ]' '"optionalClientScopes" : [ ]'; do
  [[ "$settings" == *"$field"* ]] || die "0007: unexpected bi-directory setting (expected $field)."
done
[[ "$settings" != *'"authorizationServicesEnabled" : true'* && "$settings" != *'"protocolMappers" : [ {'* &&
   "$settings" != *'"oauth2.device.authorization.grant.enabled" : "true"'* &&
   "$settings" != *'"oidc.ciba.grant.enabled" : "true"'* &&
   "$settings" != *'"standard.token.exchange.enabled" : "true"'* ]] || die "0007: unexpected additional flow or mapper."
scopes=$(printf '%s\n' "$settings" | grep '"defaultClientScopes" :' | cut -d '[' -f2 | cut -d ']' -f1 | tr -d ' "' | tr ',' '\n' | LC_ALL=C sort | tr '\n' ',')
[[ "$scopes" == basic,kc-admin-api,roles,service_account, ]] || die "0007: unexpected client scopes."
account=$(kc get "clients/$client/service-account-user" -r "$REALM" --fields id --format csv --noquotes)
[[ "$account" =~ ^[a-f0-9-]{36}$ ]] || die "0007: missing service account."
groups=$(kc get "users/$account/groups" -r "$REALM" --fields id --format csv --noquotes)
[[ -z "$groups" ]] || die "0007: unexpected service account groups."
role=$(kc get "clients/$management/roles/view-users" -r "$REALM" --fields id --format csv --noquotes)
[[ "$role" =~ ^[a-f0-9-]{36}$ ]] || die "0007: missing view-users."
paths=("clients/$client/scope-mappings" "users/$account/role-mappings")
pending=()
for path in "${paths[@]}"; do
  mappings=$(kc get "$path" -r "$REALM")
  names=$(printf '%s\n' "$mappings" | grep '"name" :' | grep -vE '"name" : "(view-users|default-roles-cubebi)"' || :)
  [[ -z "$names" ]] || die "0007: unexpected additional role mapping."
  ids=$(kc get "$path/clients/$management" -r "$REALM" --fields id --format csv --noquotes)
  if [[ -z "$ids" ]]; then pending+=("$path"); elif [[ "$ids" != "$role" ]]; then die "0007: unexpected management role."; fi
done
for path in "${pending[@]}"; do
  printf '[{"id":"%s","name":"view-users"}]' "$role" | kc_in create "$path/clients/$management" -r "$REALM" -f -
  ids=$(kc get "$path/clients/$management" -r "$REALM" --fields id --format csv --noquotes)
  [[ "$ids" == "$role" ]] || die "0007: failed to read back view-users."
done
