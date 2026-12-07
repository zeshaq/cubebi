# ADR 0010: Keycloak for identity

**Status:** Accepted · **Date:** 2026-12-02 · **Applies from:** Phase 1 · **Note (2026-12-04):** the consequence "the
realm configuration is a file in git" is replaced by the owner's decision D-1.2-c: realm `cubebi` is created and
changed by numbered, idempotent scripts in git that a one-shot container applies on every deploy, with a drift check
([ADR 0023](/decisions/0023-realm-as-versioned-scripts)). The rest stands. **Note (2026-12-06):** how the platform
signs a person in with Keycloak (the authorization-code flow with PKCE as the confidential client `bi-platform`, the
session on the server, the check every 60 seconds, sign-out by revocation) is recorded in
[ADR 0025](/decisions/0025-sign-in-and-sessions).

## Context

The product needs login, groups, user attributes, MFA and, for enterprise customers, federation with Active
Directory or LDAP, all available without internet access.

## Decision

Run Keycloak in the stack (`cubebi-keycloak`) as the identity provider. The platform signs users in with OIDC
and converts their Keycloak groups and attributes into the claims Cube's access policies read
(`cubeCloud.groups`, `cubeCloud.userAttributes`).

## Consequences

- We do not build password storage, MFA or federation.
- The realm configuration is a file in git, so identity setup is reproducible.
- Keycloak is a heavy service (Java, its own database and upgrade cycle).
- For 1.0, user administration happens in Keycloak's console unless decision O3 says otherwise.

## Alternatives considered

- **Our own user table:** small at first, but MFA, federation and password policy would all be ours to build
  and secure.
- **A lighter provider (Authelia, Dex):** less to run, weaker on groups, attributes and administration.
