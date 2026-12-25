# DataMesh integration fixtures

Run on Node 22 from the repository root. The static CI job builds the platform first.

```sh
npm --prefix platform ci --no-audit --no-fund
npm --prefix platform run build
node --test 'tests/datamesh/*.test.mjs'
```

These checks use synthetic people, addresses under `.invalid` and ephemeral credentials. The platform tests start an ephemeral loopback HTTP listener. No Docker stack, environment file or DataMesh access is needed.

## Sign-in 1.1

The built CubeBI OIDC client talks to an in-memory provider through its custom fetch hook. The fixture requires `CUBEBI_OIDC_CLIENT_AUTH=client_secret_post` for token and revocation requests. It exercises the authorization code flow with PKCE S256, the `openid` scope, signed ID tokens, role mapping from plain group names, refresh and revocation. The provider also exercises end-session redirects and token exchange through a test client. Revocation stops further exchanges for that sign-in.

The fixture issues a new refresh token and ID token on refresh. That is one possible provider response. Other deployments may omit either token. Treat access tokens as opaque and use the returned lifetime.

## Measures requests

The fixture handles plain metadata, one grouped query per load (GET or POST), and cancellation by request ID. It refuses SQL, cache overrides, extra query keys and unlisted members, including those inside filters and ordering. Answers are canned for the synthetic users. This exercises request and response shapes without evaluating the query.

Each service request uses a fresh exchange. Tests hold dashboard reads open without sleeps and check throttling across tiles, metadata and users. A 429 carries no retry hint and consumes the token. The next attempt needs a fresh exchange. Cancellation requires the same person and application.

The limits in `query.mjs` are synthetic CI inputs. For a private compatibility check, preload the fixture module with deployment settings before importing the tests. Keep those values outside this repository. Check both sides of each boundary, including the point where one more concurrent read gets a 429. The measures service has no separate interface version in the 19c contract.

## Governed client (5.10.3)

The platform's `GovernedClient` takes a callback to reload the authenticated person's access token and a session-scoped abort signal. Pass `null` for metadata or a query for a load. The caller rejects “view as” before invoking the client. The client validates the query shape, and the measures service enforces member visibility.

The client limits concurrent reads per person across metadata and loads. It exchanges the access token for each attempt, including retries after throttling. Retries are bounded and use `Retry-After` when available, with a fallback delay for the fixture's hintless 429. Exceptions are not retried. Session lifecycle code supplies the abort signal for queued and in-flight work.

On Node 22, build the platform and run the fixture suite with the commands above. For client-level checks, import the built platform modules and inject fixture-backed `send` functions into `makeExchange` and `GovernedClient`. Use the synthetic users to check metadata and loads, invalid query refusal, per-person queuing, and a fresh exchange after a hintless 429. Hold requests open to check cancellation while queued and in flight. Exercise “view as” refusal at the authenticated caller boundary.

## Remaining work

Verify live compatibility and capacity on the release candidate in the DataMesh lab. Fixture runs use synthetic limits and in-memory responses.
