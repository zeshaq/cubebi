# AI check

An administrator can open **Data model** and choose **Check AI** to get a sample question about the model. Opening the page does not send a model request. The button appears only when the platform is configured for AI. Leave **View as** before using it.

## What leaves the host

Clicking the button sends a fixed prompt and the visible catalogue to Anthropic in one Messages API request. The provider may make a fallback attempt. See [agent safety and usage](/guide/agent-safety) for accounting details. API charges may apply. The catalogue includes public views and members, names, member types, descriptions and text from `meta.ai_context`. It covers the whole model visible to the administrator, even when the page is filtered. A masked measure can still have a visible name. Review descriptions and AI context for sensitive content before enabling the feature.

CubeBI uses the administrator's signed Cube token locally to read metadata. The request to Anthropic excludes that token, data rows, saved reports and SQL. The response is a suggested question. CubeBI displays it as plain text and does not run a query. The audit log records the attempt as `ai.check` before the agent is contacted, even if the check later fails.

## Development setup

AI is off by default. Keep it off in production. The development agent has no default route. Its HTTPS proxy accepts only CONNECT to `api.anthropic.com:443`. TLS and the key stay with the agent. The base services still have outbound access, so whole-stack isolation (3.1.2) remains open. Enabling it also enables [Chat](/guide/chat-history) for signed-in users. Unlike the diagnostic, a chat can send questions, recent conversation text, rules, selected skill instructions, model metadata, Semantic SQL, query results and optionally dashboard titles and control values to Anthropic. Review [AI and your data](/guide/ai-and-your-data) and [spending limits](/guide/ai-usage) before enabling it on a development copy.

1. In the private `.env`, set `AI_ENABLED=true` and `ANTHROPIC_API_KEY` to the provider key. Set `AI_AGENT_SECRET` to a separate random secret of at least 32 printable ASCII characters without spaces. Generate one with `openssl rand -hex 32`.
2. From the project root on the development host, run the following command.

```sh
docker compose -f docker-compose.yml -f docker-compose.ai.yml up -d --build platform agent
```

3. From the main checkout, run `CUBEBI_SLOT=0 TMPDIR=/tmp/cubebi-scratch/slot0 ./scripts/verify-egress.sh` and confirm the foreign CONNECT check passes. A missing overlay means the agent is unavailable. The agent, its private relay link and the relay uplink use three separate subnets. For multiple installations choose non-overlapping ranges with `CUBEBI_AGENT_LOCAL_SUBNET`, `CUBEBI_AGENT_LINK_SUBNET` and `CUBEBI_UPLINK_SUBNET`.
4. Sign in as an administrator. On **Data model**, read the disclosure before choosing **Check AI**.

Only the agent receives the provider key. It uses the model in [ADR 0011](/decisions/0011-claude-api-self-hosted-agent). If the button is missing, check the platform configuration. If the request fails, check the agent startup logs, provider access and whether a check is already running. The agent accepts one check at a time and rejects catalogues larger than 64 KiB.

To turn AI off, set `AI_ENABLED=false` and repeat the Compose command. The agent exits and the platform hides the button. The base stack operates without the overlay.
