# Threat model: which token each hop uses

**Status:** draft · **Task:** 6.1.1, part 2 of 3

This page is a defensive description of credential boundaries. It names keys and cookie names only; it gives no
secret value and no procedure for obtaining or using one. A credential for one hop does not grant access on
another hop.

## Hops

| Hop | Caller | Listener | Credential | Does not grant |
|---|---|---|---|---|
| Browser to the app | Browser | `cubebi-proxy` on `127.0.0.1:18450`, forwarding app requests to the platform | Session cookie (`cubebi_session` by default) | A Cube token, a Keycloak client secret, or admin access. The browser does not hold a Cube token. |
| Platform to Keycloak | `cubebi-platform` | Keycloak, as an internal service with no published port | `KEYCLOAK_PLATFORM_CLIENT_SECRET` for the confidential platform client | A person's login, a session cookie, or master admin access. It identifies the platform as a client only. |
| Platform to Cube | `cubebi-platform` | `cubebi-cube` | A per-user Cube JWT signed by `CUBEJS_API_SECRET` | A session cookie or a Keycloak login. It is for the person of the session and carries that person's groups, attributes and role. |
| Cube log hook to the platform | `cubebi-cube` logger hook | `cubebi-platform` at `/internal/query-log` | `CUBEBI_INTERNAL_TOKEN` | A person's login, a session cookie, app access, or a Cube token. It authorises only the internal query-log report. |
| Platform session seal | `cubebi-platform` | `cubebi-platform` session store, server-side | `CUBEBI_SESSION_KEY` | A login, a session cookie value, or a Cube token. It only seals stored session material. |
| Optional agent to the provider | Optional agent (`cubebi-agent`) | The provider, through the keyless egress relay | `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `DEEPSEEK_API_KEY`, held only by the agent process | Database passwords, a platform session, a Cube token, or a Keycloak login. The relay itself holds no key. |
| Admin console | Operator in a browser | `cubebi-proxy` second listener on `127.0.0.1:18456` | Keycloak master admin password (`KEYCLOAK_ADMIN_PASSWORD`) | An app session cookie or a Cube token. This listener is separate from the app listener on `127.0.0.1:18450`. |

## Agent boundary

The agent hop is optional and only present when AI is enabled. The provider key is set only in the agent
service environment, as shown by `docker-compose.ai.yml:35`. The egress relay fixes the outbound host to
`api.anthropic.com`, `api.openai.com` or `api.deepseek.com`, as shown by `egress/relay.mjs:7`, and the relay itself is keyless. The agent does not
receive the database passwords.

## Handling

Sign-in and session logs use only fixed patterns, so no secret, token, cookie or header reaches those logs
from those paths, as shown by `platform/src/authLog.ts:1`. Migration error text removes a connection URL and
its password before display, as shown by `platform/src/migrate.ts:291`.
