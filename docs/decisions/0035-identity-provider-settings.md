# ADR 0035: The identity provider as settings

**Status:** Accepted (D-1.4-o to D-1.4-s and D-1.4-u taken by the orchestrator for the owner on 2026-12-19, under the
owner's standing instruction to take the recommended option; each reported to the owner and open to change before the
build's merge) · **Date:** 2026-12-19 · **Applies from:** epic 1.4, package 4 (task 1.4.8) · **Changes:**
[ADR 0025](/decisions/0025-sign-in-and-sessions) (the facts of the provider it fixed become settings, and sessions carry
their issuer) and [ADR 0031](/decisions/0031-roles-and-permissions) (where the role names are read)

**2026-12-25 update.** [ADR 0076](/decisions/0076-provider-client-authentication) extends D-1.4-r with opt-in form credentials for external providers.

## Context

Until task 1.4.8 every fact about the identity provider was a constant of the platform: realm `cubebi` and its issuer,
the five endpoints built from `KEYCLOAK_PUBLIC_URL` and `KEYCLOAK_URL`, the client `bi-platform`, the scope `openid`, the
claims `groups`, `country` and `roles`, and the cookies `cubebi_session`, `cubebi_signin_…` and `cubebi_signed_out`.
CubeBI is to sign people in through DataMesh's provider once it is registered there (owner decisions O11 and O16; the
live switch is task 5.10.5), and DataMesh asked CubeBI on 2026-12-12 to take the provider's addresses as settings rather
than read a discovery document, to trust a private certificate authority on the back channel, and to keep its cookies
apart from other applications on the same host name. This record makes every one of those facts a setting whose default
is the constant it replaces, so that with none set nothing changes and CubeBI's own Keycloak stays the provider of
development, CI and the copies.

## Decisions taken for the owner (2026-12-19)

- **D-1.4-o: no discovery document, and no half configuration.** The five addresses are settings; either none is set
  (CubeBI's own Keycloak, as before) or all five are, and the platform stops at start otherwise, naming the missing
  keys. Not taken: reading the provider's discovery document, which DataMesh asked CubeBI not to do and which lets a
  document fetched at start decide where the client secret is sent.
- **D-1.4-p: roles come from a claim and four names that are settings.** The claim that carries role names (default
  `roles`) and the provider's name for each of the four roles (default: the role's own name). A provider that carries
  roles as groups is served by naming the groups claim and four group names. ADR 0031's rules stay: exact,
  case-sensitive match; a missing or malformed claim gives no role, a Viewer; the highest role counts. Not taken: a free
  mapping of many provider names to one role.
- **D-1.4-q: sign-out stays what it is.** Sign-out and "sign out everywhere" end CubeBI's sessions and revoke each
  refresh token at the configured revocation address; the provider's end-session page is not used and the client does
  not change. If a deployment needs the provider's own sign-out page, that is the live switch's revision (5.10.5).
- **D-1.4-r: a confidential client only.** The client authenticates with its secret (HTTP Basic), with PKCE S256 on
  every sign-in. A public client is not offered.
- **D-1.4-s: one prefix names the three cookies.** `CUBEBI_COOKIE_PREFIX` (default `cubebi`) names `<prefix>_session`,
  `<prefix>_signin_<8 hex>` and `<prefix>_signed_out`, so two applications on one host name do not read each other's
  (cookies are shared across ports). Not taken: a free name for the session cookie alone, which leaves the other two
  shared. Found in the build: `cubebi-proxy` removes the app's cookies on the way to CubeBI's own Keycloak by the name
  `cubebi_…` (`proxy/Caddyfile`, which this package does not change), so another prefix is refused at start unless
  another provider's addresses are set (fail closed); with another provider and another prefix, CubeBI's own Keycloak,
  still in the stack until task 5.10.4, would receive the app's cookies if a browser opened its pages, a limit the live
  switch closes by making the proxy's rule follow the prefix.
- **D-1.4-u: the certificate authority is carried by one new runtime dependency, `undici` 8.14.1.** Node's own `fetch`
  takes no authority per call (the pinned Node 22.23.5 exposes no dispatcher constructor, and its
  `tls.setDefaultCACertificates` changes the whole process). `undici`, the HTTP client Node is built on, from the Node.js
  project, is pinned at one exact version in `platform/package.json` and its lock file (integrity
  `sha512-mZ8eZekRw1Cv94xAigmXNwZJqvLz8VSt4w61TYkf61twqjTMog818vNzOIbnnuUeyWE5VrKQHG3607WVwRHEGQ==`, no dependencies of
  its own, checked by a unit test beside `openid-client`'s); its `fetch` with a dispatcher that trusts the file's
  certificates is the transport of the provider's back channel **only when `CUBEBI_OIDC_CA_FILE` is set**. Without the
  key the package is never loaded and the transport is Node's own, as before; with it, every other outbound call of the
  process (the Cube proxy's among them) keeps Node's own `fetch` and dispatcher.

  How the global dispatcher is kept (found at G1, pass 1): `undici` 8, when it loads and finds its own global slot
  (`Symbol.for('undici.globalDispatcher.2')`) unset, which is always the case on Node 22, puts a new `Agent` there and a
  wrapper of it in the older slot `Symbol.for('undici.globalDispatcher.1')`, which is where Node 22's own `fetch` (its
  bundled `undici` 6) reads its dispatcher. A plain `import` of the package would so move every `fetch` of the process
  onto `undici` 8.14.1, in every deployment. The platform therefore loads the package only on demand, inside the
  back channel's fetch for the certificate file (`loadUndici` in `platform/src/oidc.ts`), and puts both slots back to
  what they held before the load, refusing to start when one cannot be put back; `undici`'s own `fetch` is always
  handed the file's dispatcher. `platform/test/transport.test.ts` and `transportPlanted.test.ts` load the real modules
  without and with the file, in a test process and in plain Node processes as the platform starts, and fail when what
  the global `fetch` dispatches through changes. Not taken: a hand-written `fetch` over `node:https` in the path that
  carries the client secret, the codes and the refresh tokens; and `NODE_EXTRA_CA_CERTS`, which adds the authority to
  the trust of every outbound call of the process. It is one more thing the build downloads (task 5.10.4's list).

## Decision

**The settings** (read in `platform/src/config.ts` only, passed to `cubebi-platform` by `docker-compose.yml` with empty
defaults; an empty value means unset; `scripts/init-env.sh` generates none and `.env.example` lists them commented out;
every key, default and rule is in [Configuration](/reference/configuration#the-identity-provider)):

| Key | Default | What it sets |
|---|---|---|
| `CUBEBI_OIDC_ISSUER` | `KEYCLOAK_PUBLIC_URL` + `/realms/cubebi` | the exact `iss` of the provider's tokens and authorization responses |
| `CUBEBI_OIDC_AUTHORIZATION_URL` | the issuer + `/protocol/openid-connect/auth` | where the browser is sent |
| `CUBEBI_OIDC_TOKEN_URL`, `…_JWKS_URL`, `…_REVOCATION_URL` | under `KEYCLOAK_URL` | the back channel |
| `CUBEBI_OIDC_CLIENT_ID` | `bi-platform` | the client, also in the `azp` check |
| `CUBEBI_OIDC_CLIENT_SECRET` | `KEYCLOAK_PLATFORM_CLIENT_SECRET` | the secret sent with HTTP Basic; required with the five addresses |
| `CUBEBI_OIDC_SCOPES` | `openid` | the scope asked for |
| `CUBEBI_OIDC_CA_FILE` | unset | a PEM file inside the container: the only authorities the back channel trusts |
| `CUBEBI_OIDC_GROUPS_CLAIM`, `…_COUNTRY_CLAIM`, `…_ROLES_CLAIM` | `groups`, `country`, `roles` | the claim names; country `-` means the provider has none (nobody has a country then, except under an admin's view-as context, audited, which carries the country the admin chose; [ADR 0036](/decisions/0036-view-as)) |
| `CUBEBI_OIDC_ROLE_NAMES` | each role's own name | `viewer=<name>,explorer=<name>,developer=<name>,admin=<name>` |
| `CUBEBI_COOKIE_PREFIX` | `cubebi` | the three cookies' names |

`KEYCLOAK_PUBLIC_URL`, `KEYCLOAK_URL` and `KEYCLOAK_PLATFORM_CLIENT_SECRET` stay required, because the stack still holds
CubeBI's own Keycloak (a package without it is task 5.10.4); with another provider's addresses set they are not used for
sign-in.

**Validation, at start.** Each failure stops the platform with a message that names the key and never holds a value:
the issuer and the authorization address absolute, with no user part, query or fragment, `https` or `http` on
`127.0.0.1` only, the authorization address on the issuer's origin, the issuer used as written; the three back-channel
addresses the same, `https` for any host or `http` only for a single-label container name that begins with a letter
(an all-digit or `0x…` label is an address to the URL parser and is refused); all five or none; the client id and claim
names plain identifiers (letters, digits, `_`, `-`, `.`, at most 255); the prefix a letter, then letters, digits and
`_`, at most 32 (so never `__`), and other than `cubebi` only with another provider's addresses; the four role names all named once, four different names of 1 to 64 letters, digits,
`_`, `-`, `.` with an optional leading `/`; the certificate file readable and holding certificates that all parse, and
refused when no back-channel address in use is `https`; with another provider's addresses, `CUBEBI_OIDC_CLIENT_SECRET`
set (the Keycloak client's secret is never sent to another provider by default), in the same shape as today's secret; the
scopes names of lower-case letters, digits, `_`, `.`, `:` and `-` separated by single spaces, with `openid` among them
and `offline_access` refused (D-1.3-l).

**Where they are used.** `platform/src/oidc.ts` builds the library's configuration from the five addresses (no
discovery), the client id and the secret; the comparisons of `iss`, `aud`, `azp`, the algorithm, the nonce, `max_age`
and the clock rules are unchanged. The library's permission for plain `http` (`allowInsecureRequests`) is given only
when the authorization address or a back-channel address is `http`: the pinned library holds it per configuration and
checks the authorization address against it too, not only the addresses it calls (step 1 of the plan found this), so an
`http` authorization address on `127.0.0.1` needs it as well, and an all-`https` provider runs without it. The claim
names apply only where the ID token's raw claims are read (`idClaims`, `cubeIdentity`), each one top-level key read as an
own property (a `.` is part of the name); the session row keeps its fixed keys `groups`, `roles` and `country` and is read
by them with no second mapping, so the token for Cube, the gate and the hook in `cube/` do not change. A provider name
that equals the configured name of a role, exactly, is that role; any other entry is ignored, as before. The cookie names
follow the prefix in `platform/src/cookies.ts` and `signinCookies.ts`, with the seals' associated data following the
names. A failed TLS connection is logged by a fixed word (`tls_untrusted`, `tls_host_name`, `tls_other`).

**Sessions carry their issuer; one database belongs to one issuer.** Migration `0005_session_issuer.sql` deletes the
existing sessions (a frozen migration cannot know each install's issuer; sessions live ten hours at most and are never
backed up, so everyone signs in once more) and adds a non-null `issuer` column with no default. The platform writes the
configured issuer on every new session, and every statement that reads or changes rows for use takes it (`load`,
`touch`, `claimCheck`, `recordCheck`, `deleteForPlainSignOut`, `deleteByUser`), so a refresh token is only ever sent to
the provider it came from; the purge of expired rows and the delete of one row by its exact hash take none. `sub` is
unique per issuer only, and the audit log's rows and the sign-out cut-off (`signed_out_everywhere`) carry no issuer, so
changing an install's issuer is a new install as far as people's identities go: a limit, named here, not closed.

## What another provider must offer

Nothing turns one of these off. Each is required by the code (`platform/src/routes/auth.ts`, `session.ts`, `oidc.ts`),
with what the person sees when it is missing:

| Requirement | Without it |
|---|---|
| the `iss` parameter in the authorization response; `auth_time` in the ID token and `max_age` honoured; ID tokens signed with RS256 (keys at the keys address); PKCE S256; a confidential client with HTTP Basic and a secret of at least 32 of `A–Z a–z 0–9 . _ ~ -`; `state` and `nonce` echoed; the client id in `aud`, and `azp` absent or equal to it; the redirect URI `<CUBEBI_PUBLIC_URL>/api/auth/callback` registered | every sign-in fails closed and returns to the sign-in page; the log says `sign-in failed: failed (<code>)` |
| `sid` in the sign-in ID token (optional in OpenID Connect) | every sign-in ends in `no_sid` |
| a refresh token for the plain `openid` scope | every sign-in ends in `no_refresh_token` |
| an ID token in every refresh answer, with the same `sub`, **carrying the groups, roles and country claims again** | without an ID token every session ends at its first check (about a minute after sign-in, `no_id_token`; another `sub`: `sub_changed`); without the claims in refreshed ID tokens everyone becomes a Viewer with no groups about a minute after sign-in, and **nothing is logged** (a missing groups claim is written at sign-in only, a missing roles claim never) |
| `prompt=login` honoured with a new `auth_time` | after a sign-out nobody can sign in again from that browser until the marker (10 hours) or the provider's session ends (`auth_time`) |
| a refresh refused with `invalid_grant` once the person is disabled or their provider session ended | the 60-second session check keeps them signed in; any other error keeps the row and is retried every 10 seconds |
| refresh-token rotation, if any, tolerant of a lost answer | where the provider enforces one-time use, a check whose answer was lost presents the old token and the session ends with `invalid_grant` (fails closed) |
| a clock within one second of CubeBI's | below |
| revocation of refresh tokens (RFC 7009) | **does not fail closed**: the sign-out ends CubeBI's session, logs `sign-out revocation failed` and answers 200 (ADR 0025's "failed revocation" case on every sign-out); where revoking a refresh token does not end the browser's session at the provider, the next sign-in is still held by `prompt=login` and the cut-off, which D-1.4-q rests on |

**The clock.** The clock tolerance stays 0 seconds (ADR 0025 said the value is weighed again if the provider runs on
another host; it is weighed here, and a tolerance would weaken one of ADR 0025's rules, which is the owner's to decide).
Another provider's clock must be within one second of CubeBI's. One that is behind makes the sign-in after a sign-out
fail on `auth_time` (for every browser of that person, since the cut-off is per user). One that is ahead lets a provider
session that began that many seconds before a sign-out pass the cut-off, and, for a provider whose ID tokens carry `nbf`
(Keycloak's do not), fails some sign-ins and session checks near a second boundary, since the library refuses an `nbf`
later than its own second.

The proof in this package uses a second Keycloak, which offers all of the above; a provider that offers less looks fine
in it. Task 5.10.2's stand-in for DataMesh's sign-in behaviour is where a real difference is first tested.

## What stays tied to CubeBI's own Keycloak

The realm driver `cubebi-realm` and its numbered scripts, `scripts/seed-users.sh`, the admin console on
`127.0.0.1:18456` and `/auth` on the proxy, the three `KEYCLOAK_*` keys, `scripts/verify.sh`'s realm checks, and the
signed-out page's sentence "Keycloak does not need to be opened" (`web/client/src/AuthViews.jsx`). The live switch has a
revision of its own (task 5.10.5), which also changes the design page's line "No outbound traffic except
`api.anthropic.com`" with the owner's agreement: the platform's back channel to another provider is outbound traffic.

## Consequences

- With none of the fourteen keys set nothing changes: the defaults are the former constants, the unit tests pass with
  only the new issuer and the list of migrations changed, and `verify.sh` keeps its counts (two of its expectations name
  the new column, like for like).
- Migration 0005 ends every session at the deploy, and redeploying an earlier commit does not roll it back (the earlier
  platform cannot write the table); the deploy takes its usual backup first.
- A provider group named like a role (`admin`) would match by accident: name role groups distinctly and set the four
  names.
- One more runtime dependency in the path of the back channel, used only with the certificate file.
- `scripts/test-realm.sh --idp` proves the settings with a second provider on throwaway containers (CI job `idp`):
  sign-in, the token for Cube through the other claim names and group names, a session check, sign-out and sign-out
  everywhere; the cookies of the other prefix; a callback from another issuer refused before the code is redeemed; a
  session made under one issuer not loaded under another; and, on the back channel, no authority file, another
  authority's, another host name, a hang and a redirect, each refused and classified.

## Alternatives considered

The offers not taken are under each decision above. Also: keeping the cookie names and the sessions as they were and
leaving them to the live switch, which would have let two issuers' sessions mix in one table the day the addresses
change.
