# realm: cubebi
# The user profile of realm cubebi (package 2 of the 1.2 plan, step 3; ADR 0023). Keycloak's four default attributes,
# as Keycloak 26.8.2 creates them for a new realm, and the attribute country: one value, visible to the user and to
# administrators, editable by administrators only (never by the user), because it decides which rows a user sees.
# Keycloak recognises only the attributes in the user profile, and unmanaged attributes stay off (the default).
# A .sh script because the user profile is not part of a realm representation that `create realms` takes as JSON
# (it is a component holding a JSON string); the user profile endpoint takes the whole configuration and replaces it,
# so running this again gives the same profile.
kc_in update users/profile -r "$REALM" -f - <<'EOF'
{
  "attributes": [
    {
      "name": "username",
      "displayName": "${username}",
      "validations": { "length": { "min": 3, "max": 255 }, "username-prohibited-characters": {}, "up-username-not-idn-homograph": {} },
      "permissions": { "view": ["admin", "user"], "edit": ["admin", "user"] },
      "multivalued": false
    },
    {
      "name": "email",
      "displayName": "${email}",
      "validations": { "email": {}, "length": { "max": 255 } },
      "required": { "roles": ["user"] },
      "permissions": { "view": ["admin", "user"], "edit": ["admin", "user"] },
      "multivalued": false
    },
    {
      "name": "firstName",
      "displayName": "${firstName}",
      "validations": { "length": { "max": 255 }, "person-name-prohibited-characters": {} },
      "required": { "roles": ["user"] },
      "permissions": { "view": ["admin", "user"], "edit": ["admin", "user"] },
      "multivalued": false
    },
    {
      "name": "lastName",
      "displayName": "${lastName}",
      "validations": { "length": { "max": 255 }, "person-name-prohibited-characters": {} },
      "required": { "roles": ["user"] },
      "permissions": { "view": ["admin", "user"], "edit": ["admin", "user"] },
      "multivalued": false
    },
    {
      "name": "country",
      "displayName": "Country",
      "validations": { "length": { "min": 1, "max": 64 } },
      "permissions": { "view": ["admin", "user"], "edit": ["admin"] },
      "multivalued": false
    }
  ],
  "groups": [
    {
      "name": "user-metadata",
      "displayHeader": "User metadata",
      "displayDescription": "Attributes, which refer to user metadata"
    }
  ]
}
EOF
profile="$(kc get users/profile -r "$REALM")"
printf '%s\n' "$profile" | grep -q '"name" : "country"' || die "the user profile of $REALM has no attribute country after the update."
