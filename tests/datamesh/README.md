# DataMesh integration fixtures

Run on Node 22 from the repository root. The static CI job builds the platform first.

```sh
npm --prefix platform ci --no-audit --no-fund
npm --prefix platform run build
node --test 'tests/datamesh/*.test.mjs'
```

These checks use synthetic people, addresses under `.invalid` and ephemeral credentials. They need no listener, Docker stack, environment file or DataMesh access.

## Sign-in 1.1

The built CubeBI OIDC client talks to an in-memory provider through its custom fetch hook. The fixture requires `CUBEBI_OIDC_CLIENT_AUTH=client_secret_post` for token and revocation requests. It exercises the authorization code flow with PKCE S256, the `openid` scope, signed ID tokens, role mapping from plain group names, refresh and revocation. The provider also exercises end-session redirects and token exchange through a test client. Revocation stops further exchanges for that sign-in.

The fixture issues a new refresh token and ID token on refresh. That is one possible provider response. Other deployments may omit either token. Treat access tokens as opaque and use the returned lifetime.

## Measures requests

The fixture handles plain metadata, one grouped query per load (GET or POST), and cancellation by request ID. It refuses SQL, cache overrides, extra query keys and unlisted members, including those inside filters and ordering. Answers are canned for the synthetic users. This exercises request and response shapes without evaluating the query.

Each service request uses a fresh exchange. Tests hold dashboard reads open without sleeps and check throttling across tiles, metadata and users. A 429 carries no retry hint and consumes the token. The next attempt needs a fresh exchange. Cancellation requires the same person and application.

The limits in `query.mjs` are synthetic CI inputs. For a private compatibility check, preload the fixture module with deployment settings before importing the tests. Keep those values outside this repository. Check both sides of each boundary, including the point where one more concurrent read gets a 429. The measures service has no separate interface version in the 19c contract.

## Remaining work

CubeBI currently discards the access token after sign-in. The exchange and browser sign-out tests exercise the fixtures only. Task 5.10.3 still needs the governed client, queuing, bounded retries, cancellation and refusal during “view as”. Verify live compatibility and capacity on the release candidate in the DataMesh lab.
