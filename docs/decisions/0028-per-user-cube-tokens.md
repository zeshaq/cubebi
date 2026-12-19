# ADR 0028: A short-lived Cube token per person

**Status:** Accepted · **Date:** 2026-12-12 · **Applies from:** epic 1.4, package 1 (task 1.4.1) · **Changes:**
[ADR 0004](/decisions/0004-server-side-cube-proxy) (the subject of the tokens the platform signs)

**Later (2026-12-18):** since task 1.4.5 the payload also carries `cubebi.role`, the role the gate decided, for Cube's API scopes only ([ADR 0034](/decisions/0034-api-scopes-per-role)); this record's decision is not rewritten.

**Later (ADR 0036, 2026-12-19):** `cubebi.role` is the role the gate decided for the request; under a view-as context, the admin's own role, while the gate decides with the context's. Under a context the token's groups and country are the context's, its subject the admin's own (task 1.4.6, [ADR 0036](/decisions/0036-view-as)); this record's decision is not rewritten.

## Context

Since [ADR 0004](/decisions/0004-server-side-cube-proxy) the browser reaches Cube only through the platform, which signs
the token Cube verifies. Until this record the platform signed **one shared token** for every Cube call: a fixed
subject (the name of the service before task 1.1.4), valid for an hour and reused while more than five minutes of it
were left. Cube saw every person as the same user, so its security context could not carry a person's groups or
attributes, access policies (task 1.4.2) had nothing to match, and the query log named the service instead of the
person who asked.

Sign-in (epic 1.3, [ADR 0025](/decisions/0025-sign-in-and-sessions)) already keeps each session's ID-token claims in
`public.sessions.claims` and re-reads them at every session check. Cube combines access policies per member, and a
policy grants by group name or reads a user attribute, so whatever the platform puts into the token decides which rows
and members a person sees. The plan (`docs/plans/1.4-data-security.md`, package 1) went through three gate P passes.

## Decision

- **A new token for every forwarded request.** `platform/src/cubeProxy.ts` signs, for each request it forwards to Cube,
  a token for the person of the request's session: HS256 with `CUBEJS_API_SECRET` (what Cube verifies), lifetime **5
  minutes**. There is no cache: signing is cheap, and a cache would need bounds and eviction. The proxy writes its own
  `Authorization` and `x-request-id` headers and forwards no header of the caller's, so nothing the caller sends reaches
  Cube as identity. A request without a session is refused before anything is signed (the session middleware answers
  401 first; the proxy checks again).
- **Least claims.** The payload is exactly `{ sub, cubeCloud: { groups, userAttributes }, iat, exp }`: `sub` is the
  session's subject (the ID token's `sub`); `groups` the session's groups; `userAttributes` holds only the attributes a
  policy reads, today `country`, and is empty when the session has none. Never a name, user name, e-mail address, role,
  the ID token or any other claim.
- **The claim rules fail closed, where the raw claims are read.** One module, `platform/src/cubeIdentity.ts`, holds
  them; `platform/src/oidc.ts` applies them to the ID token's raw claims at sign-in and at every session check, and the
  session row stores the result:
  - `groups` is a list of strings, each without one leading `/`, sorted, duplicates dropped. A groups claim that is
    missing, not a list, or holds any entry that is not a non-empty string (`["finance", 7]`, `["finance", ""]`) gives
    an **empty list**, never "the entries that remain", and one warning in the platform log with the subject only
    (`cube identity: groups claim missing|malformed, no groups (subject …)`, through the sign-in log's allow-list; a
    subject that is not word characters and dashes, at most 64, is not shown). A `malformed` claim is written wherever
    it is read, at sign-in and at every session check; a `missing` one at sign-in only, because Keycloak leaves the
    claim out for a person in no group (below).
  - `country` is kept only when the claim is one non-empty string; an empty string, a list (even of one entry) or any
    other type leaves it out.
  - The proxy reads the stored claims through the same rules, so a row written before them is read by those rules too.
    It cannot recover an entry the old code already dropped, though: that code kept the strings of a groups claim, so a
    raw `["finance", 7]` was stored as `["finance"]`, and re-reading it gives `finance` where a new row gives nothing.
    Such a row is served on until its first session check after the deploy (at most 70 seconds after its last check),
    which rewrites it by the rules; it needs a malformed claim from the stack's own Keycloak, and no policy reads
    groups before task 1.4.2.
- **Group names match without a path.** Realm `cubebi`'s mapper sends group names without their path (full path off),
  and the rules drop one leading `/`, so a subgroup with the same name as a group grants the same as that group. Group
  names must therefore be unique across the directory wherever a policy names them; after the switch to another
  identity provider (task 1.4.8) the names come from that directory, and the same holds there.
- **The query log names the person.** Cube's logger hook writes the token's `sub` to `query_log.user_sub`, so every
  row from now on names the person who asked; rows written before keep the old shared subject. `scripts/verify.sh`
  checks that the built platform holds no literal of the old subject and that no row since the platform started names
  it, and that Cube refuses an expired token and one signed with another secret. `verify.sh`'s own data checks keep
  their own tokens, signed inside the platform container for the made-up subject `cubebi-verify`.

## Consequences

- Cube's security context carries each person's subject, groups and country, which access policies (task 1.4.2) need.
  Until those policies exist, every person still sees every row, as before.
- A person removed from a group, or whose country changes, keeps the old values until the next session check (at most
  70 seconds of use) and, for a request already signed, until its token's five minutes run out.
- A misconfigured identity provider (a missing, renamed or malformed groups claim) gives people no groups instead of a
  wider view, and says so in the platform log. A person without groups in realm `cubebi` has no `groups` claim at all
  (Keycloak leaves an empty list out), so a missing claim is also the normal case for such a person: the `missing` line
  is written once per sign-in only, not at the session checks (every 60 seconds of use), where it would be identical to
  the misconfigured case and leave a per-minute trace of that person's subject in the log. A `malformed` claim, which
  Keycloak never sends for a person in no group, is written at sign-in and at every session check. A renamed claim
  therefore shows as one `missing` line per sign-in of each person, not per minute.
- Every signed-in person who reads the query log (`GET /api/query-log`) sees every person's subject until roles arrive
  (task 1.5.1); the subject is an opaque identifier, not a name.
- The token's claims are the design's (`docs/design/platform.md`, "Identity and data security", point 2). Another
  identity provider (task 1.4.8) changes where the claims come from, not their shape: the claim names are constants of
  `cubeIdentity.ts`.

## Alternatives considered

- **Keep a cache of tokens per person.** Rejected: signing an HS256 token costs microseconds, while a cache would need
  a size bound, eviction and invalidation when a session's claims change.
- **Keep the strings that remain when a groups claim holds a non-string entry** (what the session code did before).
  Rejected: a malformed claim means the identity provider is not sending what CubeBI expects, and guessing which
  entries to trust could give a person more rows (rule 2 of plan 1.4: fail closed).
- **Put every claim into the token** (name, e-mail address, roles). Rejected: Cube needs only what a policy reads, and
  Cube's logs and the query log should not hold personal data they do not need (rule 3 of plan 1.4).
- **A longer lifetime (one hour, as before).** Rejected: a token is signed for one request, so five minutes covers
  even a slow query, and a leaked token is useful for less time.
