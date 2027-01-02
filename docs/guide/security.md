# Security

This page says what protects data in CubeBI, where the trust boundaries are, what must never change, and which gaps
are known. To report a vulnerability, follow
[`SECURITY.md`](https://github.com/zeshaq/cubebi/blob/main/SECURITY.md): privately, never in a public issue.

Every claim names its decision record (ADR), the code that holds it (file and line; `tests/web/security-refs.test.mjs`,
which runs in CI, fails when a line named here no longer holds the text the claim rests on) and the existing check that
shows the refusal: a `scripts/verify.sh` check, a case in `tests/api/`, a hook test in `tests/cube/`, a platform unit test in `platform/test/`, or a case of
`scripts/test-proxy.sh`, `scripts/test-realm.sh` or `scripts/test-migrations.sh`, all of which run in CI. A claim that
no check shows says "not covered by a test". Check names are quoted as the checks print them. The web client is not a
control and is not cited: what it hides, the server refuses.

## What protects data

### Governed measures

In [governed mode](/reference/configuration#governed-measures), the role gate still precedes every data read.
The platform checks the session again before each exchange. Any stored view-as context prevents governed
access. The access token stays inside the existing sealed session column with session-bound associated data
specific to this credential pair. Only the identity provider receives it. Each service attempt receives
a newly exchanged token restricted to the fixed audience and scope. No caller headers carry identity.
The service enforces member visibility. The platform sends no SQL or cache overrides and stores no result
or metadata cache. The browser uses no-store responses and reads metadata afresh.

A caller cancellation ID addresses only its own session's active request. A separate, server-generated
ID identifies the load to the service. The platform returns a local cancellation count. The service's
reply stays private. See `tests/datamesh/platform.test.mjs` for the authenticated HTTP checks and
`tests/datamesh/governed.test.mjs` for service isolation, throttling and cancellation.

### The Cube proxy

[ADR 0004](/decisions/0004-server-side-cube-proxy), [ADR 0028](/decisions/0028-per-user-cube-tokens).

| What holds | Code | Shown by |
|---|---|---|
| The platform forwards only the listed Cube endpoints (`load`, `meta`, `sql`, `dry-run`, `cubesql`, `cubesql/params`, `convert-query`, `sql-filters`, and the cancel route `running-query/:id`, which takes the caller’s id, resolves it to request ids minted for this session only, and returns only a count); any other path under `/cubejs-api/v1` answers 404 | `platform/src/cubeProxy.ts:41`, `:255` | `tests/api/cube-proxy.test.mjs`: "unlisted Cube endpoints are refused with 404"; `platform/test/cubeProxy.test.ts`: "the Cube endpoint allow-list", "returns only the count of queued entries through three polls" |
| Nothing the caller sends reaches Cube as identity: the proxy writes its own `Authorization` and `x-request-id` headers and forwards no other header of the request. The request id is one the proxy mints; a caller's `x-request-id` of 1 to 64 word characters and dashes is appended to it as a suffix (any other value is dropped), so that much caller text reaches Cube and the query log, never as identity. The one exception: a view-as context an admin stored through its own audited route, of the fixed form, gives the groups and the country of that admin's session's tokens (task 1.4.6, [ADR 0036](/decisions/0036-view-as)) | `platform/src/cubeProxy.ts:179`, `:67` | `platform/test/cubeProxy.test.ts`: "the caller's Authorization header never reaches Cube; nor does any other header of the request", "appends a valid caller id to a fresh UUID", "drops a caller id that does not match the pattern"; `tests/api/cube-proxy.test.mjs`: "a request with a forged Authorization header still carries the person's token" |
| Cube checks every token itself, with its built-in JWT verification (`cube/cube.js` defines no `checkAuth`). A request without a token, with a value that is not a JWT, with a JWT signed with another secret, or with an expired JWT is refused with Cube's token refusal (`Authorization header isn't set` or `Invalid token`, never the API scope refusal, which is also a 403), also on Cube's own port `127.0.0.1:18451` | `cube/cube.js:748`; `docker-compose.yml:153` | `verify.sh`: "Cube refuses a request without a token", "Cube refuses a token that is not a JWT", "Cube refuses a JWT signed with the wrong secret that names the role admin", "Cube refuses an expired JWT signed with the right secret, naming the role admin" (each matched by its status and Cube's error text), and that the running `cube.js` defines "no checkAuth (hard rule 3)"; `tests/cube/sql-auth-hook.test.mjs`: "checkAuth is not defined" |
| Without a session nothing is signed or sent to Cube: 401 | `platform/src/cubeProxy.ts:154` | `platform/test/cubeProxy.test.ts`: "without a session nothing is signed or sent: 401", "without a session, or with a made-up cookie, the proxy answers 401 and Cube is not asked" |

### A short-lived token per person

[ADR 0028](/decisions/0028-per-user-cube-tokens).

| What holds | Code | Shown by |
|---|---|---|
| The platform signs a new token for every request it forwards, for the person of the request's session: HS256 with `CUBEJS_API_SECRET`, valid for five minutes. None is cached, and no shared token is signed | `platform/src/cubeIdentity.ts:45`, `:144`; `platform/src/cubeProxy.ts:80`, `:182` | `platform/test/cubeProxy.test.ts`: "a new token per request: each one signed at its own time, never one reused", "the token follows the session of each request"; `verify.sh`: "the platform signs no shared Cube token"; `tests/api/cube-proxy.test.mjs`: "two people's load calls reach Cube with their own subjects" |
| The token carries exactly `sub`, `cubeCloud.groups`, `cubeCloud.userAttributes` (only `country`, when the session has one), `cubebi.role` (the role the gate decided for the request; under a view-as context, the admin's own role, while the gate decides with the context's; for Cube's API scopes only; tasks 1.4.5 and 1.4.6), `iat` and `exp`: never a name, user name, e-mail address or the ID token | `platform/src/cubeIdentity.ts:116` | `platform/test/cubeIdentity.test.ts`: "carries exactly sub, cubeCloud.groups, cubeCloud.userAttributes, cubebi.role, iat and exp, for five minutes", "holds no name or e-mail address, whatever the claims held"; `platform/test/cubeProxy.test.ts`: "two people's requests reach Cube with their own subjects and groups, no name or e-mail address" |
| The claim rules fail closed: a groups claim that is missing, not a list, or holds any entry that is not a non-empty string gives no groups at all, never "the entries that remain"; a country is kept only when it is one non-empty string | `platform/src/cubeIdentity.ts:57` | `platform/test/cubeIdentity.test.ts`: "the groups claim (fail closed)", "the country claim (one non-empty string, else left out)" |

### Access policies and masking on the views

[ADR 0006](/decisions/0006-views-as-public-surface), [ADR 0030](/decisions/0030-access-policies).

| What holds | Code | Shown by |
|---|---|---|
| The cubes are `public: false`; only the views `sales` and `orders_overview` can be queried, and a query that names a cube is refused | `cube/model/cubes/*.yml:3` | `verify.sh`: "model exposes exactly the two public views"; `tests/api/access-matrix.mjs`, kind h (a cube instead of a view, through `load` and `cubesql`) |
| A person sees only the rows of their own country (the user attribute `country`); the group `all-countries` lifts that filter. A person with no usable country who is not in `all-countries` gets no rows: never an error, never every row. The same holds on `orders_overview` | `cube/model/views/sales.yml:23`; `cube/model/views/orders_overview.yml:18` | `verify.sh`'s access checks (six identities through `load` and `cubesql`, against the database's own sums); the authorisation test matrix `tests/api/access-matrix.mjs` (ten identities, row and total queries, another country's filter, through the proxy and straight to Cube) |
| `cost`, `gross_profit` and `gross_margin` are masked (null) for anyone outside the group `finance`. A `finance` person still sees only their own country's rows, unless also in `all-countries` | `cube/model/views/sales.yml:30`, `:49` | `verify.sh`'s access checks; `tests/api/access-matrix.mjs`, kinds b and e (the masked measures null in every row; a filter or an order on a masked measure) |
| A token with no `cubeCloud` claim, with groups that are not a list, or with a country and no groups claim matches only the fail-closed policy: no rows, no masked value, never an error | `cube/model/views/sales.yml:67`; `cube/cube.js:765` | `tests/api/access-matrix.mjs`: the three identities only a token can have |
| Every view that `meta` lists gives no rows to a person with no group and no country, so a view added without its own policies fails `verify.sh` | `cube/model/views/sales.yml:67`; `cube/model/views/orders_overview.yml:36` (each view's fail-closed policy) | `verify.sh`: "access, rule 6: every view meta lists … carries a policy: no group and no country gets no rows" |

### The query hook's refusals

[ADR 0030](/decisions/0030-access-policies) (the `queryRewrite` hook).

| What holds | Code | Shown by |
|---|---|---|
| `queryRewrite` refuses a query that computes a masked member through an expression (for example `AVG(cost)` through `cubesql`, for a person outside `finance`), a query that names no member of a view (`SELECT COUNT(*) FROM sales`), a query whose join condition names a member it does not name elsewhere, and a query whose members it cannot read. Every other query comes back unchanged | `cube/cube.js:552`, `:702` | `tests/cube/query-rewrite-hook.test.mjs`: "a PatchMeasure over a masked measure is refused", "a query that names no member is refused", "a join condition naming a member the query does not name elsewhere is refused", "anything the hook cannot read is refused (fail closed)"; `verify.sh`: "the running queryRewrite of cubebi-cube refuses a join condition naming a member the query names nowhere else"; `tests/api/access-matrix.mjs`, kinds f and g (each refusal pinned per identity) |
| A refusal names no member and no value | `cube/cube.js:565` | `tests/cube/query-rewrite-hook.test.mjs`: "a refusal names neither a member nor a value" |

### The SQL login is closed

[ADR 0029](/decisions/0029-sql-protocol-closed).

| What holds | Code | Shown by |
|---|---|---|
| Cube's SQL protocol (the Postgres wire protocol, port 15432 inside the container) accepts no sign-in: `checkSqlAuth` refuses every user and password, and so every `__user` switch | `cube/cube.js:759` | `verify.sh`: sign-ins at `cube:15432` refused (28P01) for the old login, for user `cube` with a made-up password and with an empty password; `tests/cube/sql-auth-hook.test.mjs`: "checkSqlAuth refuses every user and password"; `tests/api/cube-sql-routes.test.mjs`: "cubesql refuses a __user switch to another identity, and returns no data" |
| The SQL port is published nowhere; `cubebi-cube` publishes only its API port; its environment sets no SQL user, password or super user, and its log holds no generated SQL password | `docker-compose.yml:148`, `:153` | `verify.sh`: "nothing listens at the SQL API's former port", "… sets no CUBEJS_SQL_USER, CUBEJS_SQL_PASSWORD or CUBEJS_SQL_SUPER_USER", "the logs of cubebi-cube and cubebi-cube-refresh since their start hold no generated SQL password" |
| Semantic SQL (`cubesql`, `cubesql/params`, `convert-query`, `sql-filters`) runs over the REST API with the person's own token, and needs the role Developer | `platform/src/permissions.ts:304` | `tests/api/cube-sql-routes.test.mjs`: "cubesql answers through the proxy for the signed-in person, and the query log names that person"; `tests/api/roles.mjs`: "cubesql's EXPLAIN …: the Explorer refused, the Developer answered" |

### Roles and permissions

[ADR 0031](/decisions/0031-roles-and-permissions); the full table is in the
[configuration reference](/reference/configuration#roles-and-permissions).

| What holds | Code | Shown by |
|---|---|---|
| Only an effective Admin may read people and groups. Every change is made in Keycloak. With an external identity provider the directory returns 501 without contacting Keycloak. | `platform/src/permissions.ts:285`, `platform/src/directory.ts:179` | `platform/test/directory.test.ts` covers filtering, service accounts, custom claims, external providers and a lowered view-as role. `tests/api/roles.mjs` checks GET and HEAD for each role. |
| Every signed-in request goes through one permission table. A method and path with no entry is 404 for everyone; an entry above the person's role is `403 {"error":"Not allowed for your role"}`, the same body for every route and role | `platform/src/permissions.ts:77`, `:338`; `platform/src/app.ts:152` | `platform/test/permissions.test.ts`: "every method and pattern createApp registers has exactly one table entry, or is one of the four public pairs", "the gate, for each role"; `tests/api/roles.mjs`: "Refusals: every cell above the role is 403 with the fixed body and no-store, and changes no content" |
| Saving a report whose query is Semantic SQL needs `cube.semantic-sql` (Developer) beside the entry's `content.write`. It is the one permission decided from a request's body, in the route, with the effective role (under a view-as context, the context's) and before anything is written; the refusal is the gate's 403, with a `refused` record that names the same entry. Running such a report goes through `cubesql`, which the gate guards (above) (task 1.6.1, [ADR 0039](/decisions/0039-report-object)). A body with only `folder_id` files the report and saves no query, so `content.write` is the role permission it needs (task 1.6.2, [ADR 0040](/decisions/0040-folders)). Saving over a stored Semantic SQL report needs `cube.semantic-sql` too, whatever the new query is, and its text is null in every answer to a role without that permission (task 1.6.3, [ADR 0041](/decisions/0041-content-permissions)) | `platform/src/contentAccess.ts:345` | `platform/test/reports.test.ts`: "%s is refused an sql report on POST and PUT: 403, no-store, nothing sent to the database, one record each", "a %s gets a null query for an sql report in every answer", "a full save over a stored sql report needs the permission too, whatever the new kind; deleting it does not"; `tests/api/audit.mjs`: "A Semantic SQL report refused to the Explorer (plan 1.6 package 1): the record of a permission decided from the body"; `tests/api/reports.test.mjs`: "an Explorer files a Semantic SQL report without reading its text, and is refused a save of it that also files it (403)"; `tests/api/view-as.mjs`: "An explorer context: a Semantic SQL report is refused as to an Explorer (plan 1.6 package 1)" |
| The Cube permission is decided on the decoded path that is forwarded, never on the raw URL; `meta` with any query string (`meta?extended`, the model's internals) needs Developer | `platform/src/permissions.ts:303`; `platform/src/cubeProxy.ts:255` | `platform/test/cubeProxy.test.ts`: "the proxy decides the Cube permission itself, on the decoded path"; `tests/api/roles.mjs`: "Unmatched and encoded requests" |
| A role decides which features a person may use; the admin role holds one feature, "view as", that reads CubeBI's own data as any context, audited (task 1.4.6, [ADR 0036](/decisions/0036-view-as), below). The role itself reaches Cube only as the token's `cubebi.role`, which `contextToApiScopes` alone reads for API scopes, so the role in the token adds no row and unmasks no member. A missing or malformed roles claim gives the lowest role, Viewer | `platform/src/cubeIdentity.ts:144`; `platform/src/roles.ts:51`; `cube/cube.js:733` | `tests/cube/api-scopes-hook.test.mjs`: "cube/cube.js has exactly one marked block, and names cubebi nowhere outside it", "no file under cube/model/ names cubebi"; `verify.sh`: "the role decides no row and no mask: one identity (Germany, outside finance) gets the same rows and masked members on load as viewer and as admin"; `platform/test/roles.test.ts`: "the roles claim (fail closed)", "a code redeemed with roles ["admin", 7] stores no role and gives a Viewer" |
| The token carries the role the gate decided for the request (under a view-as context, the admin's own role, while the gate decides with the context's; D-1.4-y, [ADR 0036](/decisions/0036-view-as)), read from the same session row, and nothing is forwarded when the gate refuses | `platform/src/cubeProxy.ts:158`, `:182` | `platform/test/cubeProxy.test.ts`: "the token carries the role the gate used: each of the four roles", "a session with no roles claim, a roles claim of ["admin", 7], or an unknown role: viewer, as the gate decides", "two requests of one session whose row changed between them" |

### API scopes inside Cube

Task 1.4.5, [ADR 0034](/decisions/0034-api-scopes-per-role). Cube itself, not only the gate, refuses a scoped route the
token's role does not hold.

| What holds | Code | Shown by |
|---|---|---|
| `contextToApiScopes` gives `viewer` and `explorer` `meta` and `data`, `developer` and `admin` also `sql`, and nothing to a token with no `cubebi` claim, a claim that is not an object, or a role that is not exactly one of the four; `graphql` and `jobs` to no role. It never throws and never takes a scope from Cube's default list | `cube/cube.js:733` | `tests/cube/api-scopes-hook.test.mjs`: "each of the four roles gets exactly the scopes of the table", "no claim, a claim that is not an object, or a role that is not exactly one of the four: no scopes", "the default list given to the hook never adds a scope"; `verify.sh`: "Cube refuses load to a token without a role", "Cube refuses meta to a token without a role", "Cube serves load to a viewer token", "Cube refuses sql to a viewer token", "Cube serves sql to a developer token", "Cube refuses /graphql to a developer token", "Cube refuses pre-aggregations/jobs (an empty body) to a developer token"; `tests/api/roles.mjs`: "Cube's API scopes per role, straight to Cube with the copy's own secret" |
| A `cubesql` statement Cube pushes down needs `sql`: below Developer it gets the scope refusal before the access policies and the query hook run | `cube/cube.js:733` | `tests/api/roles.mjs`: "cubesql, pushed down: 200, an error line with API scope is missing: sql" |
| A `cube.js` without the hook would give every token `meta` and `data` only: both Cube containers hold `CUBEJS_DEFAULT_API_SCOPES=meta,data` | `docker-compose.yml:51` | `verify.sh`: "cubebi-cube holds CUBEJS_DEFAULT_API_SCOPES=meta,data", "cubebi-cube-refresh holds …" |

### Sessions, sign-in and CSRF

The dashboard CLI uses a browser-approved, single-use code for one exact file. Only `POST /api/content/apply?mode=copy` can use this proof in place of a cookie and CSRF token. A cookie or Origin header disqualifies the CLI request. The platform checks the live session and permission again. See the [HTTP API](/reference/http-api).


[ADR 0025](/decisions/0025-sign-in-and-sessions), [ADR 0023](/decisions/0023-realm-as-versioned-scripts).

| What holds | Code | Shown by |
|---|---|---|
| Only four method-and-path pairs need no session: `GET /api/health`, `GET /api/auth/login`, `GET /api/auth/callback`, and `POST /internal/query-log` (which has its own token). Every other request without a session is 401, before its body is read | `platform/src/session.ts:466`; `platform/src/app.ts:114` | `platform/test/accessControl.test.ts`: "walks every registered route: only those four are public"; `verify.sh`: "every data route … is 401 Not signed in without a cookie and with a made-up one", "an unauthenticated malformed or 2 MB JSON body is 401 before the body parser" |
| A session lives on the server. The browser holds a random 32-byte value; the session row is keyed by its SHA-256; the ID token is discarded. The refresh token and, only in governed mode, the subject access token and its expiry are sealed together (AES-256-GCM, with a key derived per use from `CUBEBI_SESSION_KEY`) | `platform/src/cookies.ts:52`; `platform/src/sessionStore.ts:156`; `platform/src/seal.ts:70` | `verify.sh`: "sessions can hold no token in clear"; `platform/test/cookies.test.ts`: "id_hash is the SHA-256 of the cookie value"; `platform/test/seal.test.ts`: "refusals: open() answers null, never throws" |
| A session ends at most 10 hours after the password and after 30 minutes without use, and is checked with Keycloak (or the configured provider) at least every 60 to 70 seconds of use: a user disabled or deleted in Keycloak, or whose sessions an administrator ended, is refused within about 70 seconds | `platform/src/sessionStore.ts:138`; `platform/src/session.ts:16` | `scripts/test-migrations.sh`: "load 61 s after the last check: due" and the states at 69 and 71 seconds; `tests/api/sessions.mjs`: "A user disabled, deleted, or whose sessions an administrator ended (Q8): 401 at the next check", "Absolute expiry", "Idle timeout" |
| The session cookie is `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/` and host-only. A request with two session cookies, or a value of any other shape, has no session | `platform/src/cookies.ts:105`, `:92` | `platform/test/cookies.test.ts`: "is set HttpOnly, Secure, SameSite=Strict, Path=/, Max-Age, host-only (no Domain)"; `verify.sh`: "GET /api/me without a cookie, with a made-up one … and with two: 401 Not signed in" |
| Every browser session request but `GET`, `HEAD` and `OPTIONS` needs the session's CSRF token in `X-CSRF-Token` (compared in constant time), an `Origin` equal to the app's address, and `Sec-Fetch-Site: same-origin` when the browser sends it; otherwise `403 {"error":"Request refused"}`, the same for every reason. The internal endpoint `POST /internal/query-log` has no session and checks its own token instead (the proxy never forwards `/internal`) | `platform/src/csrf.ts:40`; `platform/src/app.ts:143`, `:145` | `tests/api/access-control.test.mjs`: "every unsafe route: missing, wrong or another session CSRF token, bad Origin and cross-site are 403", "a cross-site form POST with the session cookie is 403"; `platform/test/csrf.test.ts`; `platform/test/accessControl.test.ts`: "POST /internal/query-log keeps its own token check and needs neither a session nor CSRF" |
| The browser never holds a token: the sign-in is the authorization code flow with PKCE (S256), the platform redeems the code with the client secret, and the login route sets only a sealed sign-in cookie. Keycloak refuses a sign-in without PKCE | `platform/src/oidc.ts:345` | `scripts/test-realm.sh`: "without PKCE: refused", "a code redeemed with the secret but a wrong PKCE verifier: refused (400 invalid_grant), no token"; `verify.sh`: "GET /api/auth/login: 302 … and only the sealed sign-in cookie" |
| The ID token's signature is checked against the realm's keys at sign-in and at every refresh (RS256), and its issuer, authorized party and time limits are checked with no clock tolerance | `platform/src/oidc.ts:157`, `:274` | `platform/test/oidc.test.ts`: "ID tokens refused at sign-in", "ID tokens refused on refresh" |
| Sign-out ends the session on the server and revokes its refresh token at Keycloak (or the configured provider's revocation address); "Sign out everywhere" ends every session of the person | `platform/src/routes/auth.ts:387`, `:423` | `tests/api/sessions.mjs`: "Sign-out (D-1.3-k (d)): CSRF refusals revoke nothing; one user signed in twice, sign-out ends one", "Sign out everywhere" |
| The identity provider is a setting whose default is CubeBI's own Keycloak (task 1.4.8, [ADR 0035](/decisions/0035-identity-provider-settings)): its five addresses are set all together or not at all and never read from a discovery document; the browser is sent only to an address on the issuer's origin; the back channel is `https`, or `http` to a container name only; the Keycloak client's secret is never sent to another provider (its own secret is required with its addresses); `offline_access` cannot be asked for; with a certificate file the back channel, and only it, goes through `undici` with a dispatcher that trusts only the file's authorities; without the file `undici` is never loaded, and in both cases every other outbound call (the Cube proxy's among them) keeps Node's own `fetch`, its dispatcher and its trust. A setting that is refused stops the platform at start, naming the key, never printing a value | `platform/src/config.ts:628`; `platform/src/oidc.ts:94`, `:119`, `:137` | `platform/test/provider.test.ts`: "validation at start (step 3)", "the transport"; `platform/test/transport.test.ts`: "a platform process without CUBEBI_OIDC_CA_FILE never loads undici; its fetch uses the dispatcher Node installs", "a platform process with CUBEBI_OIDC_CA_FILE loads undici at start; its fetch still uses the dispatcher Node installs"; `platform/test/transportPlanted.test.ts`: "after undici is loaded for the CA file, the global fetch still dispatches through the planted one"; `platform/test/providerInsecure.test.ts`; `scripts/test-realm.sh --idp`: case IDP4 (no authority file, another authority's, another host name, a hang, a 3xx: each fails closed) |
| Sessions carry the issuer they were made under, and every statement that reads or changes them for use takes the configured one, so a session (and its refresh token) is never loaded, checked or revoked under another provider. The three cookies' names come from one prefix, so another application on the same host name does not read them; a prefix other than `cubebi` is refused with CubeBI's own Keycloak, whose proxy rule removes only `cubebi_…` cookies on the way to it | `platform/src/sessionStore.ts:178`, `:207`; `platform/migrations/0005_session_issuer.sql`; `platform/src/cookies.ts:31` | `scripts/test-migrations.sh`: "Case S: sessions of two issuers"; `scripts/test-realm.sh --idp`: "a session made under the first issuer is not loaded under the other", "the session cookie's value under the default name cubebi_session is no session (401)"; `verify.sh`: "bi_app has the table sessions, … with exactly the columns of migrations 0002 and 0005" |
| The app's client cannot be issued an offline token | `keycloak/realm/0004_no_offline_access.sh:39` | `scripts/test-realm.sh`: "after 0004, a standard flow with scope=openid offline_access is refused (invalid_scope at the authorization endpoint): no code, no token"; `verify.sh`: realm `cubebi`'s sessions, "its client scopes without offline_access (0004), no offline session" |
| Realm `cubebi` has a password policy, brute-force detection, a second factor for users who set one up, and no client that allows a direct access grant. These are realm `cubebi`'s settings only: realm `master`, which the admin console on 18456 signs in to, has no brute-force detection, and the lockout can itself be used to disable a user (both in the known gaps) | `keycloak/realm/0003_security.sh:28`, `:51` | `verify.sh`: "realm cubebi's security settings (0003)", "the clients of realm cubebi are Keycloak's built-ins, bi-platform and bi-directory, and none allows a direct access grant" (both compare the settings; they do not try a sign-in) |

### The single entry

[ADR 0002](/decisions/0002-isolation-on-shared-host), [ADR 0021](/decisions/0021-caddy-single-entry),
[ADR 0022](/decisions/0022-keycloak-behind-the-proxy).

| What holds | Code | Shown by |
|---|---|---|
| `cubebi-proxy` is the single entry for browsers: it publishes `127.0.0.1:18450` (the app) and `127.0.0.1:18456` (Keycloak's admin console); the platform and Keycloak publish no port. Two other ports are published on loopback, Cube's API (`127.0.0.1:18451`) and Postgres (`127.0.0.1:18452`): see the trust boundaries | `docker-compose.yml:443`, `:153`, `:81` | `verify.sh`: "cubebi-proxy publishes the app's address", "cubebi-platform publishes no port", "cubebi-keycloak publishes no port" |
| Every published port is bound to `127.0.0.1` | `docker-compose.yml:81`, `:153`, `:443` | `verify.sh`: "every published port is bound to localhost only" |
| A request whose `Host` name is not allowed is refused (403) on every path, by the proxy and again by the platform | `proxy/Caddyfile:152`; `platform/src/hostGuard.ts:27` | `verify.sh`: "a foreign Host is refused on / (403)", "localhost.attacker.example is refused (403)", "in the network, the platform's own host guard refuses a foreign Host"; `tests/api/health-and-host.test.mjs`: "a foreign Host header is refused with 403 on every path" |
| `/internal` is never forwarded by the proxy (404 in every spelling); inside the network the query-log receiver refuses a missing or wrong token | `proxy/Caddyfile:159`; `platform/src/routes/queryLog.ts:19` | `verify.sh`: "… through the proxy is 404, without a token and with the valid one", "in the network, the platform refuses /internal/query-log without a token", "… a wrong token of the same length" |
| Every response outside `/auth` carries exactly four security headers: a `Content-Security-Policy` that allows no inline script and sets `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin` and `X-Frame-Options: DENY` | `proxy/Caddyfile:46` | `verify.sh`: "index.html has no inline script and loads /theme-init.js as a classic script", "the four headers are also exact, once each, on an asset, /api/health, a 404, a 403 and /internal" |
| Keycloak is reached only through the proxy's allow-lists: on 18450 only realm `cubebi`'s sign-in pages, after a path guard; the admin console only on `127.0.0.1:18456`, with exactly that `Host`; everything else is the proxy's 404 or 403 | `proxy/Caddyfile:170`, `:230` | `verify.sh`: "… hostile spellings on 127.0.0.1:18450 are the proxy's own 404", "… paths outside the sign-in allow-list … are the proxy's 404", "on 127.0.0.1:18456 a foreign Host, localhost, another port and a missing Host are the proxy's 403" |
| The app's cookies are removed on the way to Keycloak, and the forwarding headers Keycloak reads are set by the proxy, never by the client. The proxy removes the cookies by their default names `cubebi_…`: with another provider's addresses and another `CUBEBI_COOKIE_PREFIX`, the app's cookies are not removed (see the known gaps) | `proxy/Caddyfile:127` | `scripts/test-proxy.sh`: the app's cookies removed on both listeners; `verify.sh`: "/auth/admin/ … answers the same redirect with a client's X-Forwarded-Port, -Prefix, -Ssl, Forwarded or an upgrade offer" |
| The proxy writes no access log (a sign-out URL can carry an ID token hint) and speaks HTTP/1.1 only | `proxy/Caddyfile:30`, `:39` | `verify.sh`: "the proxy writes no access log", "both listeners speak HTTP/1.1 only" |
| No secret of `.env` appears in the logs of the database, its set-up, the realm driver, Keycloak, the proxy or the platform; a refused token is not written to Cube's log; the platform's sign-in log writes only lines of a fixed set | `platform/src/authLog.ts:13`, `:43` | `verify.sh`: "no secret of the env file (CUBEBI_SESSION_KEY among them) is in the logs of …", "a rejected token is not written to the Cube container log"; `platform/test/authLog.test.ts`: "writes the lines of the fixed set" |

### Content permissions

[ADR 0041](/decisions/0041-content-permissions) has the rule, its cases and what each request needs. It decides who opens a saved report, dashboard
or folder, never which rows they see.

| What holds | Code | Shown by |
|---|---|---|
| After the role gate, every request for a report, dashboard, tile or folder is decided by one function. For the person, each of their groups and everyone, the closest place that holds a grant decides, and the highest of these counts. An owner of the object or of a folder above it has full access, an Admin everything, a Viewer at most view. No match is no access | `platform/src/contentAccess.ts:102` | `platform/test/contentAccess.test.ts`: "1: a grant to one person lowers nobody, that person included" and the six cases after it, "nobody drops on the moved object, over many made-up trees"; `tests/api/content.mjs`: "The rule cases of ADR 0041 …" |
| A route cannot be added without saying what it needs: every entry of the permission table has a class, and a content route without one does not start | `platform/src/contentAccess.ts:484` | `platform/test/contentAccess.test.ts`: "no entry is without a class, and no class without an entry", "a content route cannot be registered for an entry without a class, or an exempt one" |
| A refusal is `403 {"error":"Not allowed for this content"}`, names nothing, is never cached, changes nothing, and is recorded like a refusal by role. Lists leave out what the person may not view, and a dashboard's tile whose report they may not view carries `report: null`. A folder is refused as not empty also when what it holds is hidden | `platform/src/contentAccess.ts:348` | `platform/test/contentAccess.test.ts`: "a refusal is recorded once per entry with its own name, HEAD included, and is never cached", "a tile whose report the person may not view keeps its place without the report, and is counted"; `tests/api/content.mjs`: "Every request at every level …" |
| Dashboard defaults use the effective country returned by `GET /api/me`, including the active view-as context. Clearing a dashboard filter leaves Cube access policies in force | `platform/src/routes/auth.ts` | `platform/test/auth.test.ts`, `tests/api/view-as.mjs` |
| Dashboard link lookup checks view rights and gives the same 404 for hidden and missing destinations. Setting or clearing a slug needs edit and writes an audit record in the same transaction | `platform/src/routes/dashboardLinks.ts` | `tests/api/dashboard-links.test.mjs` |
| A dashboard viewer can read its shared presets and only their own private presets. Private presets remain private from other administrators and are unavailable in a view-as context. Saving or deleting a shared preset requires edit and is audited without its name or filter values | `platform/src/routes/presets.ts` | `platform/test/presets.test.ts`, `platform/test/permissions.test.ts`, `tests/api/presets.test.mjs` |
| Under a view-as context the context's role and groups count, never the admin's own ownership or personal grants. A missing subject never equals a missing owner | `platform/src/contentAccess.ts:63` | `platform/test/contentAccess.test.ts`: "the ownership and personal grants of an admin do not count under a context, whose group and everyone do", "no owner is nobody: a missing subject never owns what has no recorded owner" |
| A move takes nobody's access to the moved object away: what would be lost is granted on the object, in the same transaction and with a record each | `platform/src/contentAccess.ts:123` | `platform/test/contentAccess.test.ts`: "f: a former folder owner keeps full on the folder and what inherits, and drops on what holds its own grant" and the other move cases; `tests/api/content.mjs`: "The move cases of ADR 0041: nobody loses the moved object …" |

### The audit log

[ADR 0032](/decisions/0032-audit-log); the actions and their fields are in the
[configuration reference](/reference/configuration#audit-log).

| What holds | Code | Shown by |
|---|---|---|
| `audit_log` is append-only: a trigger refuses `UPDATE`, `DELETE` and `TRUNCATE` for every role, the table's owner included, and `verify.sh` checks the table, its constraints, the trigger and the trigger function's source on every run | `platform/migrations/0004_audit_log.sql:39`, `:34` | `tests/api/audit.mjs`: "Append-only: UPDATE, DELETE and TRUNCATE fail with the trigger text"; `verify.sh`: "audit_log's trigger audit_log_append_only is enabled, BEFORE, per statement …", "public.audit_log_append_only() is the migration's" |
| A record holds who, what, when, the outcome and the object's type and id: never a token, cookie, password, session id, IP address, query text, generated SQL, a row of the warehouse or a request body. Every field is checked against a fixed list before the insert | `platform/src/audit.ts:389` | `platform/test/audit.test.ts`: "auditRecord: every field against hostile input", "refuses a record auditRecord did not build"; `tests/api/audit.mjs`: "No secret in a record" |
| A content change and its record commit together: if the record cannot be written, the change is rolled back and the route answers 500 | `platform/src/audit.ts:502` | `platform/test/audit.test.ts`: "the content routes: each change and its record in one transaction (rule 3)"; `tests/api/audit.mjs`: "Fail closed: a change whose record cannot be written does not happen" |
| Sign-ins, sign-outs, content changes and refusals by role are recorded; a refusal at most once per session and entry within 60 seconds; a request without a session writes nothing | `platform/src/audit.ts:559` | `tests/api/audit.mjs`: "Sign-in and sign-out", "Content: every change and its record", "Refusals by role (the Viewer, user 12): one record per session and entry within 60 s", "No unauthenticated record (rule 4): made-up callbacks and requests without a session write nothing"; `platform/test/audit.test.ts`: "the bound of refusal records (rule 4)" |
| Only an Admin can search the log (`GET /api/audit-log`, task 1.7.2): every lower role is 403 before the search runs, an admin under a lower role's view-as context too, with a `refused` record. Every filter is checked before the database is asked (else 400), the values are bound, never part of the statement, and the answer is never cached | `platform/src/permissions.ts:261`; `platform/src/routes/auditLog.ts:81`, `:112` | `platform/test/permissions.test.ts`: "the gate, for each role"; `platform/test/auditLog.test.ts`: "auditLogParams"; `tests/api/audit.mjs`: "The search (GET /api/audit-log)"; `tests/api/view-as.mjs`: "and so is the audit search, an admin's" |
| Developers and Admins can read timings and slow query IDs (`GET /api/query-performance`). The response excludes identities, query text, SQL and error messages. | `platform/src/routes/performance.ts:53` | `platform/test/performance.test.ts`: "refuses %s without querying"; `tests/operations/performance.mjs` |
| The query log (`GET /api/query-log`) names each subject with the username of its latest `sign-in` record, or `null`. Under another identity provider a username may be an e-mail address. Nothing else of `audit_log` is in that answer | `platform/src/queryFilters.ts:5`; `platform/src/permissions.ts:259` | `platform/test/queryLog.test.ts`: "answers the query metrics and username from the latest sign-in record"; `tests/api/audit.mjs`: "User names in the query log" |
| Only these records are written in the same transaction as what they record: a content change's (row above), a standalone model draft save or [review decision](/guide/audit-log#model-draft-saves) (only the view and revision in the details), a sign-in's, so a sign-in whose record cannot be written fails, and the start and stop of a view-as context by the admin, and the `view-as.stop` of a context a sign-in's replacement ends (task 1.4.6, below). All the others are written after the fact and are best-effort: a sign-out, a sign-out everywhere, a session ended by a check, a failed sign-in (one after Keycloak named the person) and a refusal by role still happen, with the same answer, while `audit_log` cannot be written, and each lost record leaves only the log line `audit write failed: <code>`. A refusal's pair is marked before the insert, so after a failed insert that pair's next record is tried 60 seconds later. A missing `refused` record is therefore no proof that nobody was refused | `platform/src/audit.ts:18`, `:531`, `:604`; `platform/src/session.ts:198` | `platform/test/poolStore.test.ts`: "a sign-in whose audit record cannot be written fails: ROLLBACK, never COMMIT"; `platform/test/audit.test.ts`: "after(): never rejects; a failed write and a refused record are logged by their code only"; `platform/test/auth.test.ts`: "a failing audit write never blocks: sign-out and sign-out everywhere keep their answers and delete the sessions; logged by code only", "a failing audit write never changes a failed sign-in answer"; `platform/test/session.test.ts`: "a failing audit write: the session is still ended (401, row deleted), and the failure is logged by its code only" |

### View as (admins)

[ADR 0036](/decisions/0036-view-as); the routes, the column and the records are in the
[configuration reference](/reference/configuration#view-as).

An admin can ask CubeBI to answer one of their own sessions as a chosen security context would be answered: a role
(one of the four), up to 20 group names and at most one country. Only a session whose real role is admin can start
one, through `POST /api/admin/view-as`, and stop it, through `DELETE /api/admin/view-as`; both need the CSRF token and
are decided with the real role. While it is active, the platform decides every other route of that session with the
context's role, and the token it signs for Cube carries **the context's groups and country, not the person's**, under
the admin's own subject and with the admin's own role. Nothing else changes: other sessions of the admin, other people,
the subject in the query log, and governed data (O18), which no context ever reaches. Every start is in the audit log
with the context, and every end the platform makes or sees with its reason. In the app an admin starts one from the account
menu ([View as](/guide/view-as)).

**The banner is a display, not a control.** While a context is active, every page of the app shows "Viewing as: …" with
"Stop viewing as" at its top. The banner scrolls with the page; a sign with the same sentence stays in view at every scroll
position, in the navigation rail or, on a narrow screen, in the bar across the top. The client draws both from `viewAs` of the
latest `GET /api/me`; the server decides every request, with or without a banner, and a hidden or shown entry gives no right.
A page can lag: it asks `GET /api/me` again when its tab or window is looked at again, when the address changes, after a
refusal by role, after a start or stop of its own that failed (the answer may have been lost), and when another tab of the same
browser started or stopped a context, never by a timer (which would keep a session that is left alone from ending). So until the next of
these a page can show older answers, and an older banner and sign or none, when a context started or ended without such a tab: the
admin role was lost, or the routes were called directly. A page with unsaved changes, or one that loaded again less than 10 seconds before,
is not loaded again by itself: its banner and sign follow at once, and a notice says that what it shows may be from before. A context
started outside the app (a request with the session's cookie and CSRF token) is in the audit log like any other.

Two limits of the form: a real group whose name does not fit it (1 to 64 characters, ASCII letters and digits, and
inside the name space, `.`, `_`, `:` and `-`) cannot be tested; and a name that looks like a token to `verify.sh`'s
scan of the sessions table (`eyJ`, then two parts ended by dots) is refused, so such a group cannot be tested either.

| What holds | Code | Shown by |
|---|---|---|
| A context applies only to a session whose real role is admin at that request; a stored value that fails the validator is decided as Viewer with no group and no country | `platform/src/viewAs.ts` (`identityFor`, `parseViewAs`) | `platform/test/viewAs.test.ts`: "identityFor", "the form of a context (step 2)"; `tests/api/view-as.mjs`: "Refusals" |
| The gate decides with the context's role, except the start and the stop, which are decided with the real role | `platform/src/permissions.ts` (`realRole` entries) | `platform/test/permissions.test.ts`: "the gate with a session that holds a viewer context"; `tests/api/view-as.mjs`: "Start, the role gate under a viewer context, a second start, stop" |
| The token carries the context's groups and country, the admin's own subject and role; the answers are the context's, case by case, for the seven realm identities of the matrix | `platform/src/cubeProxy.ts` (`forwardToCube`, `cubeTokenFor`) | `platform/test/cubeProxy.test.ts`: "the token under a view-as context"; `tests/api/access-matrix.mjs`: the context pass |
| No context without its start record, no stop by the admin without its stop record: each is one conditional statement in one transaction with its record | `platform/src/routes/viewAs.ts` | `platform/test/viewAs.test.ts`: "a record that cannot be written: 500, the transaction rolled back"; `tests/api/view-as.mjs`: "No context without its record" |
| A context ends when the admin stops it, when the session ends in any way (sign-out, a check that ends it, the purge, a sign-in that replaces the row) or when the admin role is lost, each with one `view-as.stop` record and its reason | `platform/src/session.ts`, `platform/src/sessionStore.ts`, `platform/src/routes/auth.ts`, `platform/src/server.ts` | `platform/test/viewAs.test.ts`: "role-lost", "replaced"; `tests/api/view-as.mjs`: "Role lost", "Ends with the session"; `scripts/test-migrations.sh`: "the view-as statements" |

### Database roles

[ADR 0003](/decisions/0003-one-postgres-two-databases), [ADR 0022](/decisions/0022-keycloak-behind-the-proxy).

| What holds | Code | Shown by |
|---|---|---|
| Keycloak's database role is refused on `bi_app`, and `bi_app` on Keycloak's database; `PUBLIC` has no privilege on Keycloak's database | `db/setup/setup.sh:95` | `verify.sh`: "cubebi-keycloak's role is refused on bi_app, and bi_app on keycloak: 'permission denied for database'", "cubebi-keycloak's database keycloak is owned by keycloak, and PUBLIC has no privilege on it" |
| Cube reads the warehouse as `cube_reader`, whose grants are `CONNECT` on the database, `USAGE` on the schema `sales` and `SELECT` on its tables: read grants only | `db/init/sql/warehouse.sql:137` | Not covered by a test |

## Trust boundaries

- **[Shared dashboard links](/decisions/0086-dashboard-inbox-readers).** A recipient gets only a link to the published dashboard. The worker checks the current account and dashboard grants. The Inbox checks access again and hides private controls, answers and file actions. A permanent opt-out is scoped to the person, issuer, dashboard and sender.
- **[Scheduled files](/decisions/0085-dashboard-attachments).** The platform and worker use separate in-memory tickets and private Unix sockets. A PostgreSQL lock serializes both callers. The worker checks the subscriber’s current account, data scope, download permission and access to each approved report on every page read and before delivery. Only the approved verified mailbox can receive files. A CSV delivery requires the exact set of chart IDs in the saved tabs and uses the same masking and spreadsheet safeguards as a manual download. An accepted attachment leaves CubeBI’s control. Mailbox permissions, forwarding and retention policies apply to that copy.

- **The browser and the proxy.** Everything a browser sends is untrusted. It reaches the app at `127.0.0.1:18450` and
  Keycloak's admin console at `127.0.0.1:18456`, both through the proxy, on plain HTTP on loopback. The proxy refuses
  an unknown `Host`, never forwards `/internal`, forwards to Keycloak only its allow-lists, and sets the security
  headers. Cube's own API port, `127.0.0.1:18451`, is reachable from the same machine too, without the proxy: there
  Cube's token check is the only check (no `Host` check, no security headers).
- **The proxy and the platform.** The proxy forwards `/api` and `/cubejs-api` to the platform, which publishes no
  port. The platform checks the `Host` again, then the session, CSRF and the role, before any route.
- **The proxy and Keycloak.** Only realm `cubebi`'s sign-in pages and, on the second listener, the admin console reach
  Keycloak. The app's cookies are removed on the way (by their default names `cubebi_…` only; with another provider
  and another cookie prefix they are not, see the known gaps), and the proxy, not the client, sets the forwarding
  headers Keycloak reads.
- **The platform and Keycloak.** Inside `cubebi-net`: the platform redeems codes, refreshes and revokes tokens. The
  browser never holds a token. A separate service account, `bi-directory`, uses the `view-users` permission
  to list people, groups and role mappings. Its secret grants access to personal information beyond what
  CubeBI displays. The platform caches its short-lived access token in memory and returns only selected
  fields. When a group could supply a missing country, the directory marks that prediction as uncertain.
  Another provider can be configured instead (task 1.4.8, ADR 0035); its back channel
  then runs to the addresses set, over `https` (with the authorities of `CUBEBI_OIDC_CA_FILE` when set) or `http` to a
  container name only. No deployment uses one yet: the live switch is task 5.10.5.
- **The platform and Cube.** Every call carries a token the platform signed for the person, which Cube verifies.
  Cube's own API port, `127.0.0.1:18451`, is published on loopback and verifies tokens the same way. Cube's SQL
  protocol is reachable only on `cubebi-net` and refuses every sign-in.
- **Cube and the warehouse.** Cube reads the business data as a role that holds read grants only (not covered by a test).
  Which rows and members a person gets is decided in Cube, by the views' access policies and the query hook.
- **Cube and Cube Store.** Cube Store holds the pre-aggregated business data. It publishes no port and has no sign-in
  of its own: it is reachable only inside `cubebi-net`, by whatever runs there (not covered by a test).
- **Cube and the platform's query-log receiver.** Cube's logger hook posts to the platform inside `cubebi-net` with an
  internal token; the proxy never forwards `/internal`.
- **The platform and its database.** The platform's role `bi_app` owns its tables (content, sessions, the audit log).
  Keycloak has its own database and role, refused on `bi_app`.
- **The host and the database.** `cubebi-db` publishes Postgres on `127.0.0.1:18452`
  ([ADR 0002](/decisions/0002-isolation-on-shared-host)), so every local user of the host can reach it. A sign-in
  there needs a role's password (not covered by a test). It serves three databases, `warehouse`, `bi_app` and
  `keycloak`, with the roles `cube_reader`, `bi_app` and `keycloak`, the read role `cubebi_ops`, and the superuser
  `cubebi_admin`, used only for setup and for the backup and restore of `keycloak`
  ([ADR 0003](/decisions/0003-one-postgres-two-databases)). No script or runbook opens `bi_app` as the superuser, so code
  planted there by whoever holds `bi_app`'s password, or carried in a dump, does not run with the superuser's rights when a
  script or a runbook block runs (a session typed by hand as `cubebi_admin` is not covered);
  `cubebi_ops` reads `bi_app`, writes no table, and has no password, so the published port refuses it
  ([ADR 0038](/decisions/0038-ops-read-role); `verify.sh`: "cubebi_ops reads every table and sequence of bi_app and can
  write none"). None of CubeBI's controls apply
  there: whoever holds a role's password reads what that role may read, with no row filter, no mask and no audit
  record, and the superuser's password reads everything, the whole warehouse and the session and audit tables
  included. The passwords are kept in `.env` (hard rule 2).
- **Other users of the same machine.** Until HTTPS (task 6.1.5), browsers send a host's cookies to every port of it,
  so another user of the machine the browser runs on is not kept out (see the known gaps). On the machine that runs
  the stack, other users also reach every port published on loopback: 18450 and 18456 through the proxy, Cube's API
  on 18451 (a valid token needed), Postgres on 18452 (a role's password needed), and realm `master`'s sign-in on
  18456, which has no brute-force detection.

## What must never change

[`CLAUDE.md`](https://github.com/zeshaq/cubebi/blob/main/CLAUDE.md#hard-rules) is the authority for the hard rules;
they are named here by number. The other items are the invariants the decision records above state.

1. **Hard rule 1, isolation.** Everything is named `cubebi-…`, on the network `cubebi-net` (`10.246.10.0/24`), with
   ports on `127.0.0.1` only, in the `1845x` range; nothing of another project on the host is touched. Until HTTPS (task 6.1.5) this is what keeps the session cookies and
   the admin console on 18456 off the network: the install must not be exposed beyond localhost, neither on another
   interface nor behind another proxy ([ADR 0021](/decisions/0021-caddy-single-entry)).
2. **Hard rule 2, secrets.** Secrets live only in `.env`, which git ignores. Secret values are never printed; they
   pass through files or stdin. A new key goes into `.env.example` and `scripts/init-env.sh` together.
3. **Hard rule 3.** `checkAuth` is not defined in `cube/cube.js` unless it fully verifies the token: a custom hook
   replaces Cube's JWT verification ([ADR 0004](/decisions/0004-server-side-cube-proxy)).
4. **Hard rule 4.** Never `CUBEJS_DEV_MODE=true`: it disables authentication.
5. **Hard rule 5.** Cube Core is not patched: it is customised only through the model, `cube.js` hooks and
   environment variables.
6. **Hard rule 8.** Images are pinned by digest; a tag and its digest change together, with
   [the bill of materials](/reference/versions).
7. The browser never talks to Cube. A Cube endpoint is added to the proxy's list deliberately, with its entry in the
   permission table ([ADR 0004](/decisions/0004-server-side-cube-proxy),
   [ADR 0031](/decisions/0031-roles-and-permissions)).
8. The token for Cube carries the subject, the claims a policy reads and the person's role for Cube's API scopes,
   never a name or an e-mail address, and its claim rules fail closed: no groups rather than some.
   Group names are unique across the directory wherever a policy names them
   ([ADR 0028](/decisions/0028-per-user-cube-tokens)).
9. The SQL protocol stays closed: `checkSqlAuth` refuses every sign-in, the port is published nowhere, and no SQL user
   or password is set ([ADR 0029](/decisions/0029-sql-protocol-closed)).
10. The cubes stay `public: false`; the views are the only public surface
    ([ADR 0006](/decisions/0006-views-as-public-surface)).
11. Every view carries its own access policies; `verify.sh`'s rule-6 check fails until it does. A later policy whose
    row filter names a member masked for the same person must revisit the query hook's join rule first. A Cube upgrade
    runs `verify.sh`'s access checks and the authorisation test matrix, and re-checks the route and scope table, before
    it is merged ([ADR 0030](/decisions/0030-access-policies), [ADR 0034](/decisions/0034-api-scopes-per-role)).
12. The role in the token is read only by `contextToApiScopes`; no policy, model file, `contextToGroups` or
    `queryRewrite` reads it, and it never adds rows or unmasks a member. Hiding something in the client is convenience;
    the server's gate is the control ([ADR 0031](/decisions/0031-roles-and-permissions),
    [ADR 0034](/decisions/0034-api-scopes-per-role)).
13. The browser never holds a token, and CSRF is not weakened. A request with two session cookies stays a request
    with no session: the cookie parser is never changed to pick one of them (the first, the longest path), which would
    let a cookie planted by another user of the machine win ([ADR 0025](/decisions/0025-sign-in-and-sessions)).
14. `/internal` is never reachable through the proxy ([ADR 0021](/decisions/0021-caddy-single-entry)).
15. Keycloak publishes no port and never runs `start-dev`; its management port 9000 (health) is never published or
    proxied; a path is added to the sign-in allow-list only through a reviewed plan (gate P); the proxy writes no
    access log ([ADR 0022](/decisions/0022-keycloak-behind-the-proxy)).
16. Nothing in the platform updates or deletes an audit row, and a record holds no secret and no data. No change
    without its record: a content change and its record, and a sign-in and its record, are written in one transaction,
    and a record that cannot be written rolls the change back. An unauthenticated request never writes a record
    ([ADR 0032](/decisions/0032-audit-log), rules 1 to 4).
17. A view-as context is applied only for a session whose real role is admin, is started only with its audit record,
    and is never sent to governed data; a change to the Cube entries of the permission table or to
    `API_SCOPES_BY_ROLE` re-checks that the admin role's scopes hold every lower role's and that no route passes the
    gate for a role whose scopes refuse it ([ADR 0036](/decisions/0036-view-as)).

## Known gaps

These are gaps in the controls above that a decision record, a roadmap task or the configuration reference already
records, each with the task that would close it, or "no roadmap task". The list is not complete: other recorded
limitations (about `.env` and backups, restores and roll-backs, and narrower cases) appear in [Known limitations](/guide/limitations).
[Epic 6.1](/roadmap/phase-6-hardening-packaging) records the threat model, container controls, dependency checks and rotation procedures. Final HTTPS acceptance and independent release review remain open.

- **Base profile on loopback.** Plain HTTP with no TLS, no `Strict-Transport-Security`, a session cookie without the `__Host-` prefix,
  and the sign-in library's `allowInsecureRequests` on. The install must not be exposed beyond localhost
  ([ADR 0021](/decisions/0021-caddy-single-entry), [ADR 0025](/decisions/0025-sign-in-and-sessions)). Closed by task
  [6.1.5](/roadmap/phase-6-hardening-packaging).
- **Cookies shared across the ports of `127.0.0.1`** (D-1.3-j). A listener that another user of the same machine runs
  on another loopback port, once the browser is led there, can receive the session cookie, replace it with one of its
  own, or lock the person out with a session cookie of another path
  ([ADR 0025](/decisions/0025-sign-in-and-sessions), consequences). Keycloak's cookies leak the same way, the admin
  console's session cookie of realm `master` included ([ADR 0022](/decisions/0022-keycloak-behind-the-proxy),
  consequences). Task 6.1.5 re-checks it with HTTPS; the `__Host-` prefix closes the other-path route only.
- **`localhost` and `[::1]`** (D-1.3-i). Typing `localhost:18450` or `localhost:18456` can reach whatever listens on
  `[::1]` at that port first. Such a listener can show a look-alike of the sign-in page or the admin console, or relay
  the real one, and so capture the password ([ADR 0025](/decisions/0025-sign-in-and-sessions)). `verify.sh` detects
  such a listener on this host, not on the machine of a person who comes in through an SSH tunnel; task 6.1.5
  re-checks it once there is a real host name.
- **Rate limits depend on the profile.** The base HTTP platform has none. The HTTPS profile limits platform sign-in and callback requests separately from other API calls. This does not cover password entry handled by Keycloak. Realm `cubebi` has separate brute-force detection, which does not cover realm `master`.
- **Realm `master` has no brute-force detection.** The admin console on `127.0.0.1:18456` signs in to realm `master`,
  whose token endpoint is open there to every local user of the host; only the generated administrator password
  protects it ([ADR 0022](/decisions/0022-keycloak-behind-the-proxy), consequences). That administrator sets every
  person's groups, country and roles, and so every row filter and mask. Realm `master`'s admin events are off, so a
  change of the administrator's password, or a second master administrator, leaves no record
  ([ADR 0032](/decisions/0032-audit-log), "Further limits"). No roadmap task.
- **The lockout can be used against a person.** Anyone who reaches the sign-in pages on `127.0.0.1:18450` (any local
  user or process of the host) and knows a user name can disable that user with 20 wrong passwords in about 30
  minutes; the user names of the first administrator and the demo users are public. An administrator enables the
  user again in the console. This local denial of service was chosen over unlimited guessing
  ([ADR 0023](/decisions/0023-realm-as-versioned-scripts), [ADR 0025](/decisions/0025-sign-in-and-sessions)); ADR 0023
  asks task [6.1.5](/roadmap/phase-6-hardening-packaging) to weigh it again.
- **The app's cookies reach CubeBI's own Keycloak under another cookie prefix** (D-1.4-s). The proxy removes the
  app's cookies on the way to Keycloak by their default names `cubebi_…`. A prefix other than `cubebi` is refused
  while CubeBI's own Keycloak is the provider, but once another provider's addresses are set it is accepted, and
  CubeBI's own Keycloak is still in the stack: a signed-in person who opens `/auth/…` on `127.0.0.1:18450` or the
  admin console on `127.0.0.1:18456` sends the session cookie under the new name to `cubebi-keycloak`. `test-proxy.sh`
  and `verify.sh` test the default names only. No deployment uses another provider yet; closed by task
  [5.10.4](/roadmap/phase-5-ops-modeling-lakes), which makes the proxy's rule follow the prefix
  ([ADR 0035](/decisions/0035-identity-provider-settings)).
- **The audit log's owner can undo its rule.** `bi_app` owns `audit_log`, so it can disable, drop or replace the
  append-only trigger. `verify.sh` finds such a change while it is still there at its next run, not one undone between
  two runs ([ADR 0032](/decisions/0032-audit-log)). No roadmap task yet; the record names a separate owner role as the
  later hardening.
- **Writes outside the platform leave no audit record**: `scripts/seed-demo.sh`, a restore, SQL typed into `bi_app`. A
  restore puts the log back to the backup's time ([ADR 0032](/decisions/0032-audit-log)). No roadmap task.
- **Changes made in Keycloak's admin console are not in `audit_log`.** Keycloak's own admin events record them only
  in part (not which role or attribute value changed), its administrator can clear them, and every console user is
  the same master account. A wrong password at Keycloak is recorded nowhere
  ([ADR 0032](/decisions/0032-audit-log)). No closing task; the record carries the open items to task 1.8.9.
- **Content principal identity has limits.** A group grant follows its exact name, not an immutable directory id; renaming or reusing a name changes who receives it. Person lookup uses observed sign-ins. Ownership and person grants store subjects without issuer, so the DataMesh live switch must reconcile or reset them before accepting a different identity provider ([ADR 0041](/decisions/0041-content-permissions), task 5.10.5). The sharing API is available; the user-facing share panel follows in task 1.6.4.
- **Content permissions hide saved content, not queries that were run.** Every Developer reads the query log, with the redacted summary and the user of each
  run, those of reports that are not shared with them included, though not the report's name ([ADR 0041](/decisions/0041-content-permissions)).
  Ids are serial, so 403 against 404 tells that an id exists. No roadmap task.
- **A restore brings old access back:** grants return to the dump's time, and a dump from before migration 0009 opens everything in it to
  everyone ([Backup and restore](/runbooks/backup-restore)). No roadmap task.
- **A Viewer can send any `load` query through the API**, not only the queries of their dashboards (the rows stay the
  access policies'). Cube's API scopes (task 1.4.5) cannot separate them: `load`, `cubesql/params` and `dry-run` share
  the scope `data`, and `meta?extended` shares `meta` with plain `meta`, so for those the gate alone draws the line
  between roles ([ADR 0031](/decisions/0031-roles-and-permissions), [ADR 0034](/decisions/0034-api-scopes-per-role)).
  No roadmap task ("only the queries of their dashboards" would be a later task if the owner wants it).
- **What a `load` answer tells a Viewer** (owner decision D-1.4-l, a recorded limit): beyond the rows, the query as
  Cube ran it, so the row filter of the person's own policy with their own country (a masked member shows only as
  nulls in the rows); `usedPreAggregations` with the Cube Store table's name, its `preAggregationId` (which names the
  non-public cube it belongs to), its type and last update; and Cube's descriptive fields of the answer. They tell a
  person the shape of their own restriction and names of the model, never a row they may not see; the probe's list of
  keys, and the few it found that D-1.4-l did not name (a row limit, an error type, a request id on cubesql's error
  lines, a documentation link in one error), are in [ADR 0034](/decisions/0034-api-scopes-per-role). No roadmap task;
  removing them from answers would be a package of its own.
- **Changes in Keycloak take effect within about 70 seconds.** A person's new group, country or role applies at the
  next session check, and a token already signed for Cube stays valid for its five minutes
  ([ADR 0028](/decisions/0028-per-user-cube-tokens), [ADR 0031](/decisions/0031-roles-and-permissions)). Accepted;
  no task.
- **"View as" reads every row some context can read.** With it, the realm role `admin` alone is enough to read every
  row and every unmasked member of CubeBI's own data that some combination of groups and country can read, whatever
  groups the admin is in. That is what the feature is (O18); the audit log is the control
  ([ADR 0036](/decisions/0036-view-as)). The trail has limits: a start whose stop record is missing (it could not be
  written after the fact, or the rows went without the platform: a restore, a migration that empties the table) ended
  no later than the session's ten hours; an `expired` stop carries the purge's time, not the expiry's; the queries of
  the admin's other sessions in the same time cannot be told apart from the context's in the query log (a record holds
  no session identifier); a `refused` record under a context names the context's role and is read beside its
  `view-as.start`. An admin reads the log in the app ([The audit log](/guide/audit-log)). The app's banner can lag behind a context that ended without one of the browser's tabs (above, "View as"). No
  further task.
- **The join rule counts Cube's own row filter as "named elsewhere".** Harmless while the row filters name only
  `country`, which is never masked; a hook test pins it as a known gap, and item 11 above keeps a later policy from
  relying on it ([ADR 0030](/decisions/0030-access-policies)). No task.

## Reporting a vulnerability

Use GitHub's private vulnerability reporting for this repository, as
[`SECURITY.md`](https://github.com/zeshaq/cubebi/blob/main/SECURITY.md) describes. Do not open a public issue.

## HTTPS front

For [standalone HTTPS with local Keycloak](/runbooks/standalone#rehearse-https-with-local-keycloak), the proxy forwards only the guarded sign-in and theme paths for realm `cubebi`. It strips `cubebi_` and `__Host-cubebi_` cookies before forwarding. The app and worker use the same issuer. The proxy, OIDC client and directory readers verify the internal Keycloak listener against its private CA. Other outbound clients keep their existing trust. Only the realm setup job and internal health probes retain their HTTP paths to Keycloak. Neither the console nor management endpoints are published. This profile still needs browser and real certificate acceptance.

The development Compose stack keeps its loopback addresses. For the external identity provider package,
set `CUBEBI_PROXY_TLS=1` and the same `CUBEBI_PUBLIC_URL` on the proxy and platform. Use a lower-case
HTTPS origin such as `https://reports.example.test` with no trailing slash. Include a port only when it
differs from 443. Leave `CUBEBI_ALLOWED_HOSTS` empty or set it to that single hostname without the port.
Unless governed measures are configured, set `KEYCLOAK_PUBLIC_URL` to the origin followed by `/auth`, even with external sign-in.
Supply all five external OIDC addresses over HTTPS and the external client credentials.

Map the public port to the proxy's 8443 listener. Mount the certificate chain at `/run/tls/cert.pem`
and private key at `/run/tls/key.pem` read-only, readable by the proxy user (65534). Keep the platform
private. Only the proxy should supply the client address header. The proxy replaces it with its peer's
address, limits backend bodies to 1 MiB and sends HSTS for the configured authority. There is no local
Keycloak listener in this mode. The session cookie uses the `__Host-` prefix.
Use a dedicated hostname without unrelated services on other ports. The prefix enforces the root path,
but browsers can send multiple same-name cookies from different partitions. The platform rejects an
ambiguous session and ignores the development cookie in HTTPS mode. Clear the site's cookies and sign in
again if necessary. See [ADR 0025](/decisions/0025-sign-in-and-sessions) for the remaining browser checks.

Each platform process counts clients by IPv4 address or IPv6 /64 network. IPv4-mapped IPv6 addresses
share the corresponding IPv4 budget. Each client can burst to 30 login and callback requests, refilling one every
two seconds. Other API requests have a burst of 300 and refill at 20 per second. A refusal returns 429
with `Retry-After`. Clients behind one upstream proxy share its budget. Run `scripts/test-proxy-https.sh`
for the isolated certificate, host and request checks.
