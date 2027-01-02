# Network isolation

## What is isolated

The default development stack uses a normal bridge for `cubebi-net`. Its services have outbound access. The optional AI overlay isolates the agent. A separate [standalone HTTPS profile](/runbooks/standalone#isolate-a-fresh-https-copy) also removes the default route from PostgreSQL, Cube, Cube Store, Keycloak, the app, worker, setup jobs and proxy.

On Docker 29.3.1, publishing a port on an internal bridge alone leaves the listener unreachable. The standalone profile gives each forwarding service a separate normal bridge and a private link. Only these forwarding services need a normal bridge.

| Service | Private peers | Allowed traffic in the service |
| --- | --- | --- |
| `https-entry` | Proxy | The loopback listener forwards encrypted TCP to the proxy on 8443. The proxy holds the key and verifies Keycloak. |
| `smtp-egress` (optional) | Worker | Only the worker’s private address can connect. Bytes go to one operator-configured SMTP host on 465 or 587. The worker verifies the provider certificate and holds the credentials. |
| `directory-egress` (optional) | Keycloak | A separate private link carries realm SMTP to the configured provider on 465 or 587. The provider name remains unchanged in Keycloak. |
| `egress` (optional) | AI agent | HTTPS CONNECT to the selected provider on 443. The agent holds the provider key. |

The TCP forwarding services reuse the platform image with a different command and no secret mounts. They use fixed destinations selected by the operator. The HTTPS proxy sees the entry service's address for all loopback clients. They share the IP rate limit. Keep this profile on a single trusted host. It does not preserve addresses for remote clients.

## How a person still opens the app

The isolated profile publishes only HTTPS on 18450. The default development stack publishes these ports on `127.0.0.1` only.

- The app: `127.0.0.1:18450` (`docker-compose.yml:443`)
- The Keycloak admin console: `127.0.0.1:18456` (`docker-compose.yml:444`)
- Cube: `127.0.0.1:18451` (`docker-compose.yml:153`)
- Postgres: `127.0.0.1:18452` (`docker-compose.yml:81`)

## The optional agent path

The optional overlay attaches Cube, the platform, the agent and any scheduled AI worker to an internal `agent-local` network, and the agent and the egress relay to an internal `agent-link` network. Only the egress relay joins `uplink`. `uplink` is the only one of these networks that is not internal.

The agent sends provider traffic to `http://egress:8080`. The keyless relay accepts `CONNECT` for exactly one destination selected by [`CUBEBI_AI_PROVIDER`](/guide/ai-check#development-setup), `api.anthropic.com:443` (default), `api.openai.com:443` or `api.deepseek.com:443` (`egress/relay.mjs:7`). The relay uses a fixed outbound host and leaves TLS to the agent.

## What the checks look at

- `scripts/verify-base-isolation.sh --standalone` checks the running [isolated HTTPS profile](/runbooks/standalone#isolate-a-fresh-https-copy). Specify every optional service group you expect. The check compares the complete set of running services, both sides of each bridge membership and the configured and active HTTPS port.
- `scripts/verify-egress.sh` checks the overlay. `scripts/verify.sh` calls it.
- `node --test tests/operations/container-limits.test.mjs` checks the effective Compose networks, published ports and credential placement with all eight combinations of report mail, directory mail and scheduled AI.
- `scripts/test-standalone-https.sh --isolated` checks a disposable copy. See [the rehearsal](/runbooks/standalone#isolate-a-fresh-https-copy).

## What the checks do not prove

These checks do not see DNS, UDP, or connections that are already closed. Docker’s internal networks can still reach the host bridge. The forwarders have outbound routes. Enforce the installation’s DNS, host and outbound rules at the network boundary and review them before release.
