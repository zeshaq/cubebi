# 0043 · Read-only directory for administrators

Accepted 2026-12-23. This implements O3.

**People** and **Groups** show Keycloak records only to the effective Admin role. Keycloak remains responsible for changes. A different identity provider receives no directory requests. The app reports that the provider manages people.

The platform uses a separate confidential client, `bi-directory`, with full scope disabled. The service account and scope mapping each receive just `realm-management/view-users`. The defaults are `basic`, `roles`, `kc-admin-api` and the automatically attached `service_account`. In the isolated Keycloak 26.8.2 test, omitting `kc-admin-api` produced 401 even with the role. With it, the client could list users and groups. Creating a user, listing clients and reading events all returned 403.

The service account can also read user session information, credential metadata and federated identities. The app exposes none of those endpoints. It projects an explicit list of fields, uses fixed paths, and keeps the token in memory. A compromised secret would permit broader reads than the interface offers. Keep it separate from the sign-in secret and rotate it on suspected exposure.

The directory describes the configured identity. Actual row filtering and masking still happen in Cube, using the signed-in person's claims. When a group might supply a country, the page reports uncertainty instead of predicting access. Keycloak records edits in admin events. CubeBI records role refusals through its existing gate.
