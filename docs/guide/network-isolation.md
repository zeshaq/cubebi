# Network isolation

## What is isolated

The optional agent path is isolated. `cubebi-net` is not internal. On Docker 29.3.1 an internal network accepts a published port and then does not serve it, so marking `cubebi-net` internal would take the loopback app offline. Task 3.1.2 stays open until the base services can lose their outbound route without losing `127.0.0.1` access. The base services still talk to each other on `cubebi-net`.

## How a person still opens the app

People reach the app through published ports on `127.0.0.1` only:

- The app: `127.0.0.1:18450` (`docker-compose.yml:360`)
- The Keycloak admin console: `127.0.0.1:18456` (`docker-compose.yml:361`)
- Cube: `127.0.0.1:18451` (`docker-compose.yml:120`)
- Postgres: `127.0.0.1:18452` (`docker-compose.yml:70`)

## The optional agent path

The optional overlay attaches Cube, the platform, the agent and any scheduled AI worker to an internal `agent-local` network, and the agent and the egress relay to an internal `agent-link` network. Only the egress relay joins `uplink`. `uplink` is the only one of these networks that is not internal.

The agent sends provider traffic to `http://egress:8080`. The keyless relay accepts `CONNECT` for exactly one destination selected by [`CUBEBI_AI_PROVIDER`](/guide/ai-check#development-setup), either `api.anthropic.com:443` (default) or `api.deepseek.com:443` (`egress/relay.mjs:7`). The relay uses a fixed outbound host and leaves TLS to the agent.

## What the checks look at

- `scripts/verify-egress.sh` checks the overlay. `scripts/verify.sh` calls it.
- `scripts/verify-base-isolation.sh` is the check for an internal base network and loopback publishes. It is not called from `scripts/verify.sh` while `cubebi-net` cannot be internal.

## What the checks do not prove

These checks do not see DNS, UDP, or connections that are already closed. They do not replace a host firewall.
