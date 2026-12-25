# ADR 0076 · Client authentication for DataMesh

**Accepted 2026-12-25** for task 5.10.2. Extends the HTTP Basic decision in
[ADR 0035](/decisions/0035-identity-provider-settings#decisions-taken-for-the-owner-2026-12-19).

## Context

The DataMesh sign-in contract specifies form credentials at the token and revocation endpoints.
The existing confidential client uses HTTP Basic. The two methods send credentials in different
places, so a Basic-only test provider cannot establish compatibility.

## Decision

The installer selects `CUBEBI_OIDC_CLIENT_AUTH=client_secret_post` for DataMesh. The platform
requires an external provider, a separate client secret and HTTPS for both credential endpoints.
It uses the OpenID client library's form authentication for code redemption, refresh and revocation.
An unset or empty setting keeps HTTP Basic. Unknown methods fail at startup.

## Consequences

PKCE, issuer checks, signature verification, session handling and the provider trust store are
unchanged. The browser gets the public client ID only. Operators must exclude request bodies at
the credential endpoints from logs and traces. The local Keycloak setup keeps HTTP Basic.

## Alternatives considered

Automatically retrying a rejected credential with another method would send the secret twice
and obscure an installation error. Changing the default would break existing providers.
