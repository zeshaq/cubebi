# DataMesh integration fixtures

These tests run locally in Node 22. They use invented accounts, addresses under `.invalid` and ephemeral credentials. No service listens on a port. The tests need no Docker stack, environment file or DataMesh access.

From the repository root, run the same steps as the static CI job.

```sh
npm --prefix platform ci --no-audit --no-fund
npm --prefix platform run build
node --test 'tests/datamesh/*.test.mjs'
```

## What these tests prove

The built CubeBI OIDC client signs into an in-memory provider through its custom fetch hook. It sends a confidential authorization-code request with PKCE S256 and the `openid` scope. The provider signs ID tokens with a test key and supplies its public key through the configured JWKS endpoint. CubeBI checks the signature, applies the configured role mapping to plain group names, refreshes the session and revokes the refresh token.

The test client exchanges an opaque user token for a single-use measures token before each metadata, load or cancel request. The fixtures check subject isolation, rejected query shapes, cancellation and per-person throttling. Tests hold individual loads open without using clock delays. A throttled request consumes its token and returns 429 without a retry hint. The next attempt needs a fresh exchange.

## Scope

The fixture's endpoints, sample data, supported query subset and concurrency settings exist solely for these tests. The current platform discards the access token after sign-in. Exercising the exchange in the fixture does not enable production queries. Task 5.10.3 still needs the governed client, queuing, bounded retries, cancellation and refusal during “view as”. Confirm compatibility and load behavior on the release candidate in the DataMesh lab.
