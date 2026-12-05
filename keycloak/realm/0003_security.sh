# realm: cubebi
# The security settings of realm cubebi (package 4 of the 1.2 plan, task 1.2.4; the numbers are recorded in ADR 0023,
# "Security settings"). Applied before any user is seeded (scripts/seed-users.sh runs after cubebi-realm).
#   - Password policy: at least 12 and at most 128 characters, not the user name, not the e-mail address, none of the
#     last 3 passwords. No rules on character classes (a long random password passes, as epic 1.3's tests need).
#   - Brute-force detection (strategy MULTIPLE: the wait is 60 s times the number of failures divided by 5, rounded
#     down; Keycloak's DefaultBruteForceProtector). Wrong passwords or one-time codes in a row: the 1st to the 4th lock
#     nothing; the 5th to the 9th each lock the user out for 60 s, the 10th to the 14th for 120 s, the 15th to the 19th
#     for 180 s (attempts while locked out are refused and not counted, so these take 30 minutes of waiting); each of
#     those 15 is a temporary lockout, and the 20th, a 16th lockout, more than maxTemporaryLockouts 15, disables the
#     user until an administrator enables it. Two failures less than 1 s apart lock for 60 s without counting as a
#     temporary lockout. A successful sign-in resets everything, and so does a failure more than 12 h after the one
#     before; a test that signs in several times in a row with the right password is never locked out.
#     maxFailureWaitSeconds stays at Keycloak's default 900, which these numbers never reach.
#   - The OTP policy (time-based, HMAC-SHA1, 6 digits, 30 s, one period of look-around, a code cannot be used twice)
#     and Keycloak's default conditional second factor: the browser flow "browser", whose subflow "Browser -
#     Conditional 2FA" asks for a one-time code only of a user who has set one up. Checked here, not changed: a realm
#     created by 0001 has it as Keycloak 26.8.2 makes it. WebAuthn stays off (its step in that subflow stays
#     DISABLED): security keys and passkeys are deferred to task 6.1.5, with HTTPS and a passkey policy.
#   - The realm's built-in client admin-cli loses its direct access grant (G1 review of package 2, S4), so nothing in
#     cubebi-net can get a user's tokens with a password and no browser. No client of realm cubebi allows one now.
# The realm's session settings (SSO idle 1800 s, SSO maximum 36000 s, remember-me off) are not touched: epic 1.3 pins
# them. Every write is a merge of fixed values (realm_update, client update --merge), so running this again gives the
# same realm.
realm_update "$REALM" <<'EOF'
{
  "passwordPolicy": "length(12) and maxLength(128) and notUsername(undefined) and notEmail(undefined) and passwordHistory(3)",
  "bruteForceProtected": true,
  "bruteForceStrategy": "MULTIPLE",
  "failureFactor": 5,
  "waitIncrementSeconds": 60,
  "maxFailureWaitSeconds": 900,
  "maxDeltaTimeSeconds": 43200,
  "quickLoginCheckMilliSeconds": 1000,
  "minimumQuickLoginWaitSeconds": 60,
  "permanentLockout": true,
  "maxTemporaryLockouts": 15,
  "otpPolicyType": "totp",
  "otpPolicyAlgorithm": "HmacSHA1",
  "otpPolicyDigits": 6,
  "otpPolicyPeriod": 30,
  "otpPolicyLookAheadWindow": 1,
  "otpPolicyCodeReusable": false,
  "browserFlow": "browser"
}
EOF

# admin-cli of realm cubebi: no direct access grant.
cid="$(kc get clients -r "$REALM" -q clientId=admin-cli --fields id --format csv --noquotes)"
[ -n "$cid" ] && [ "$(printf '%s\n' "$cid" | wc -l)" -eq 1 ] || die "realm $REALM has no single client admin-cli."
printf '%s' '{"directAccessGrantsEnabled":false}' | kc_in update "clients/$cid" -r "$REALM" --merge -f - >/dev/null
[ "$(kc get "clients/$cid" -r "$REALM" --fields directAccessGrantsEnabled --format csv --noquotes)" = false ] ||
  die "admin-cli of realm $REALM still allows a direct access grant."

# Read back: the policy and the brute-force settings.
got="$(kc get "realms/$REALM" --fields passwordPolicy,bruteForceProtected,permanentLockout,failureFactor,maxTemporaryLockouts,browserFlow --format csv --noquotes)"
[ "$got" = "length(12) and maxLength(128) and notUsername(undefined) and notEmail(undefined) and passwordHistory(3),true,true,5,15,browser" ] ||
  die "realm $REALM reads back its security settings as '$got'."

# The conditional second factor in the browser flow, as Keycloak made it: a CONDITIONAL subflow holding the condition
# "user configured" and the OTP form (enabled), with WebAuthn disabled. kcadm.sh's csv lists one execution per line:
# level, requirement, provider (empty for a subflow), display name.
flow="$(kc get authentication/flows/browser/executions -r "$REALM" --fields level,requirement,providerId,displayName --format csv --noquotes)"
printf '%s\n' "$flow" | grep -qx '1,CONDITIONAL,,Browser - Conditional 2FA' ||
  die "the browser flow of $REALM has no CONDITIONAL subflow 'Browser - Conditional 2FA'."
# The steps of that subflow: the lines after it up to the next line of level 0 or 1.
steps="$(printf '%s\n' "$flow" | sed -n '/^1,CONDITIONAL,,Browser - Conditional 2FA$/,/^[01],/p' | grep '^2,' || true)"
printf '%s\n' "$steps" | grep -qx '2,REQUIRED,conditional-user-configured,Condition - user configured' ||
  die "the browser flow of $REALM does not ask for a second factor only of users who set one up."
printf '%s\n' "$steps" | grep -qE '^2,(ALTERNATIVE|REQUIRED),auth-otp-form,OTP Form$' ||
  die "the OTP form of the browser flow of $REALM is not enabled."
printf '%s\n' "$steps" | grep -qx '2,DISABLED,webauthn-authenticator,WebAuthn Authenticator' ||
  die "WebAuthn in the browser flow of $REALM is not DISABLED."
