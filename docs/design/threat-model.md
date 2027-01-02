# Threat model

This page describes the trust boundaries of the CubeBI stack as it is deployed: what is worth
protecting, who or what can reach it, and where one part of the system stops trusting another. It is a
defensive description only. The controls that enforce the boundaries, and the evidence for them, are on
the [Security page](/guide/security) (`docs/guide/security.md:1`); this page does not repeat them.

The token on each hop is on the [token page](/design/threat-model-tokens).

The stack runs as Docker Compose services on one host. Every service is named `cubebi-…`, every
published port is bound to `127.0.0.1`, and the base services share the Docker network `cubebi-net`.
The optional AI overlay adds `cubebi-agent` and `cubebi-egress` and two further networks. Secret values
never appear in this page: key names only.

## Assets

| Asset | Where it lives | Who is meant to reach it |
|---|---|---|
| Saved content: reports, dashboards, folders and presets | The `bi_app` database in `cubebi-db`, owned by `cubebi-platform` | A signed-in person, decided by the role gate and by content permissions for that object |
| Warehouse rows | The `warehouse` database in `cubebi-db`, read by Cube as `cube_reader` | A signed-in person, through Cube only, with the row filters and member masks of the views; the agent only through Cube, as the owner |
| Session cookies | The browser, as an opaque `HttpOnly` cookie; the session itself is a server-side row in `bi_app` | The browser that signed in, through `cubebi-proxy` only. The browser never holds a token |
| Cube tokens | Signed by `cubebi-platform` for one request, held only in memory for its five-minute life | Cube verifies each token. The browser never holds one |
| The internal query-log token, `CUBEBI_INTERNAL_TOKEN` | The environment of `cubebi-cube` and `cubebi-platform` | `cubebi-cube` posts query-log entries to `cubebi-platform` inside `cubebi-net`. The proxy never forwards `/internal` |
| Keycloak client secrets, `KEYCLOAK_PLATFORM_CLIENT_SECRET` and `KEYCLOAK_DIRECTORY_CLIENT_SECRET` | The environment of `cubebi-platform` and of the one-shot `cubebi-realm` | `cubebi-platform` redeems sign-in codes and lists people and groups through the confidential clients `bi-platform` and `bi-directory` |
| The session key, `CUBEBI_SESSION_KEY` | The environment of `cubebi-platform` | `cubebi-platform` alone, to seal the refresh token stored with a session |
| The optional provider key, `ANTHROPIC_API_KEY` | The environment of `cubebi-agent`, only under the AI overlay | `cubebi-agent` alone, for provider calls. The base stack never receives it |

The Cube token itself is signed with `CUBEJS_API_SECRET`, held by `cubebi-cube`,
`cubebi-cube-refresh` and `cubebi-platform`. It carries the subject, the groups and country of the
person, and the role the gate decided for that request, and nothing else identifying.

## Actors

| Actor | What they are | What they are trusted with |
|---|---|---|
| Anonymous person | Anyone with no session | Only the public pairs: health, the sign-in start and callback. Every other request is refused without a session |
| Signed-in viewer | A person with the `viewer` role | Viewing saved content they may view, and running its queries within their row filters and masks |
| Explorer | A person with the `explorer` role | Everything a viewer holds, plus Explore and saving content |
| Developer | A person with the `developer` role | Everything an explorer holds, plus semantic SQL, generated SQL, dry runs, the model page and the query log |
| Admin | A person with the `admin` role | Everything a developer holds, plus administration and the audited "view as" feature, which answers one of the admin's own sessions as a chosen context |
| The platform service, `cubebi-platform` | The control plane and Cube proxy | Sessions, content, the audit log, and signing Cube tokens. It is the only service that turns a session into a Cube token |
| Cube | `cubebi-cube`, `cubebi-cube-refresh` and `cubebi-cubestore` | Verifying Cube tokens, applying access policies and the query hook, and reading the warehouse as `cube_reader` |
| Keycloak | `cubebi-keycloak` | Identity: sign-in, groups, country and roles. The browser never holds a token from it |
| The optional agent, `cubebi-agent` | Present only under the AI overlay | Answering AI requests through Cube and calling the provider through the egress relay. It holds the provider key and nothing else of the stack's secrets |

Roles fail closed: a person whose role claim is missing or malformed is treated as a viewer. Content
permissions decide who opens a saved object; they never widen the rows a person sees.

## Boundaries

### The host loopback proxy

`cubebi-proxy` is the single entry for browsers. It publishes `127.0.0.1:18450` for the app and the
realm `cubebi` sign-in pages (`docker-compose.yml:441`) and `127.0.0.1:18456` for Keycloak's admin
console (`docker-compose.yml:442`). The platform and Keycloak publish no port, so a browser reaches
them only through the proxy, which refuses an unknown `Host` and forwards to Keycloak only its
allow-lists.

Two other services publish on loopback only, for local tools and operators: `cubebi-cube` publishes
its API port on `127.0.0.1:18451` (`docker-compose.yml:152`), and `cubebi-db` publishes Postgres on `127.0.0.1:18452`
(`docker-compose.yml:80`). On Cube's own port, Cube's token check is the only check. The proxy is a
boundary for browsers; it is not a boundary between local users of the host.

### `cubebi-net`

`cubebi-net` is the Docker network of the base stack, on `10.246.10.0/24`. Containers on it reach
each other by service name, without the proxy and without a published port: the platform talks to
Keycloak, Cube and `cubebi-db`; Cube talks to `cubebi-db` and `cubebi-cubestore`; Cube posts to the
platform's query-log receiver. Traffic inside the network is trusted to be between these named
services, and the checks each service applies (session, role, Cube token, the query-log token, a
database role's password) are what separate them.

`cubebi-net` is not marked `internal`. On Docker 29.3.1 an internal network accepts a published
port and then does not serve it, so task 3.1.2 cannot close by flipping that flag without taking
the loopback app offline. Outbound reach from the base network is still observed rather than
enforced. The egress relay below is the intended route off the host for the optional agent, not
a guarantee that it is the only route.

### The agent overlay networks

Under `docker-compose.ai.yml` the agent gets three networks, two of them marked `internal`:

- `agent-local` carries `cubebi-platform`, `cubebi-cube` and `cubebi-agent`. It connects the agent to
  Cube and the platform, and to nothing off the host.
- `agent-link` carries `cubebi-agent` and `cubebi-egress` only. The agent reaches the relay here, and
  nowhere else for the provider.
- `uplink` carries `cubebi-egress` only. It is the one overlay network with a route off the host.

The agent is pointed at the relay with `HTTPS_PROXY: http://egress:8080`
(`docker-compose.ai.yml:32`), and `cube` is exempted from that proxy, so the agent's Cube calls stay
on `agent-local`. The agent publishes no port and holds no database credential.

### The provider

The default provider is Anthropic at `api.anthropic.com:443`. Operators can select OpenAI at
`api.openai.com:443` or DeepSeek at `api.deepseek.com:443`. The agent negotiates and verifies TLS
end-to-end through the relay. The relay itself holds no key and sees no provider traffic as plaintext.
Only the relay is intended to have a route off the host for provider traffic, and it allows only
the selected endpoint (`egress/relay.mjs:7`). The provider key stays in the agent container and is
never sent to the platform, to Cube, or to any other service.

## Reachability

### Published ports

Every published port is bound to `127.0.0.1`, so only local users and processes of the host can open
them:

| Port | Service | What opening it needs |
|---|---|---|
| `127.0.0.1:18450` | `cubebi-proxy` | Nothing, to reach the app and sign-in pages; a session for the app itself |
| `127.0.0.1:18451` | `cubebi-cube` | A valid Cube token, verified by Cube |
| `127.0.0.1:18452` | `cubebi-db` | A database role's password |
| `127.0.0.1:18456` | `cubebi-proxy` | Nothing, to reach the admin console; the realm `master` administrator for sign-in |

`cubebi-platform` and `cubebi-keycloak` publish no port and are reachable only inside `cubebi-net`.
`cubebi-cubestore` publishes no port and has no sign-in of its own; it is reachable only inside
`cubebi-net`. Cube's SQL port `15432` is exposed inside `cubebi-net` only, is published nowhere, and
refuses every sign-in. `cubebi-agent` and `cubebi-egress` publish no port.

### Who shares `cubebi-net`

The containers on `cubebi-net` are `cubebi-db`, `cubebi-cubestore`, `cubebi-cube`,
`cubebi-cube-refresh`, `cubebi-migrate`, `cubebi-platform`, `cubebi-db-setup`, `cubebi-keycloak`,
`cubebi-realm` and `cubebi-proxy`. The one-shot services `cubebi-migrate`, `cubebi-db-setup` and
`cubebi-realm` join the network to run, then exit. Under the AI overlay, `cubebi-cube` and
`cubebi-platform` also join `agent-local`, `cubebi-agent` joins `agent-local` and `agent-link`, and
`cubebi-egress` joins `agent-link` and `uplink`. No other container joins the agent networks.

### Routes off the host

Only the egress relay is intended to have a route off the host, and only to `api.anthropic.com:443`.
The agent reaches the provider only through the relay on `agent-link`. The base services are not
meant to have a route off the host, but `cubebi-net` is not internal, so that intention is not
enforced. Making it internal is still task 3.1.2.

## Residual uncertainty

What leaves the host is observed, not continuously enforced. Current checks look at established TCP
connections at a point in time. DNS, UDP, and closed connections are not continuously observed, so a
connection that opens and closes between checks, or traffic that does not show as an established TCP
connection, can be missed. The absence of an observed connection is therefore not proof that none
occurred, and the agent relay's single destination is a property of the relay's configuration, checked
where it is set, not a measurement of every packet.

The known gaps and accepted limitations that this uncertainty sits beside are recorded on the
[Known limitations](/guide/limitations) page, which is the register to consult for what CubeBI can
guarantee; they are not restated here.
