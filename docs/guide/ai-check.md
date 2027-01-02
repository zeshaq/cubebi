# AI check

An administrator can open **Data model** and choose **Check AI** to get a sample question about the model. Opening the page does not send a model request. The button appears only when the platform is configured for AI. Leave **View as** before using it.

## What leaves the host

Clicking the button sends a fixed prompt and the visible catalogue to the selected provider in one API request. Anthropic may make a fallback attempt. See [agent safety and usage](/guide/agent-safety) for accounting details. API charges may apply. The catalogue includes public views and members, names, member types, descriptions and text from `meta.ai_context`. It covers the whole model visible to the administrator, even when the page is filtered. A masked measure can still have a visible name. Review descriptions and AI context for sensitive content before enabling the feature.

CubeBI uses the administrator's signed Cube token locally to read metadata. The request excludes that token, data rows, saved reports and SQL. The response is a suggested question. CubeBI displays it as plain text and does not run a query. The audit log records the attempt as `ai.check` before the agent is contacted, even if the check later fails.

## Check Chat on a rehearsal copy

Use this command to check Chat and Cube access without a provider account. The normal `verify.sh` invocation leaves this optional test out because it writes sample conversations and usage records.

1. In a source checkout, run `KEEP=1 ./scripts/rehearse-rebuild.sh HEAD` with the default sample date. Use the checkout’s assigned slot and scratch directory. Wait for all tests to finish. Leave the copy idle, with AI and external identity providers off.
2. In the final instructions, use the printed command for the copy’s own `./scripts/verify.sh`. Keep all the copy variables in place and append `--ai-copy` to the command inside the parentheses. The check refuses the live prefix, mismatched addresses, unrelated containers and data that do not match the reference sample.
3. Expect a disabled-AI confirmation and an enabled Chat result for five synthetic identities. Remove the disposable copy with `./scripts/rehearse-rebuild.sh --remove` from the same slot after checking the result.

First, the check exercises disabled Chat and administrator routes without writing data or calling an agent. It then enables Chat in a separate test process. A scripted model requests a fixed revenue and cost breakdown through the real agent query tool. The test checks the answer against the returned rows, including country isolation, cost masking, an empty result and a Viewer without a query tool. It also checks that someone else's thread and a mismatched provider are refused before dispatch.

Only the disposable installation receives test records. The test leaves its normal platform process unchanged. It uses no provider key and sends no model request over the network. Building the test image may need the pinned base image and npm packages. Use [evaluation results](/history/evals/2027-01-01-calendar) to assess live model quality separately.

## Development setup

AI is off by default. Keep it off in production. Test on a private development copy with synthetic data and no active schedules. Enabling AI also enables [Chat](/guide/chat-history) for signed-in users. Review [what leaves the host](/guide/ai-and-your-data) and [spending limits](/guide/ai-usage) before allowing calls to a provider.

Choose one provider in the copy’s private `.env`. Set only the matching API key and leave the others unset. Only the agent receives the key. The [relay](/guide/network-isolation#the-optional-agent-path) permits HTTPS to the selected host alone. Base services still have outbound access unless you use the [isolated standalone profile](/runbooks/standalone#isolate-a-fresh-https-copy).

| Provider setting | Agent key | Model | Relay destination |
|---|---|---|---|
| `CUBEBI_AI_PROVIDER=anthropic` (default) | `ANTHROPIC_API_KEY` | Claude Opus 5.5 | `api.anthropic.com:443` |
| `CUBEBI_AI_PROVIDER=deepseek` | `DEEPSEEK_API_KEY` | [`deepseek-flash`](https://api-docs.deepseek.com/guides/anthropic_api/) | `api.deepseek.com:443` |
| `CUBEBI_AI_PROVIDER=openai` | `OPENAI_API_KEY` | `gpt-5.4-mini-2026-03-17` | `api.openai.com:443` |

1. Set `AI_ENABLED=true` in the same file. Set `AI_AGENT_SECRET` to a separate random secret of at least 32 printable ASCII characters without spaces. Generate one with `openssl rand -hex 32`.
2. From the project root on the development host, run the following commands. The first validates the configuration without printing keys.

```sh
docker compose -f docker-compose.yml -f docker-compose.ai.yml config --quiet
docker compose -f docker-compose.yml -f docker-compose.ai.yml up -d --build platform agent
```

3. From the main checkout on that host, run `CUBEBI_SLOT=0 TMPDIR=/tmp/cubebi-scratch/slot0 ./scripts/verify-egress.sh`. Confirm that the relay refuses a foreign CONNECT request. This check makes no provider call. For multiple installations choose non-overlapping ranges with `CUBEBI_AGENT_LOCAL_SUBNET`, `CUBEBI_AGENT_LINK_SUBNET` and `CUBEBI_UPLINK_SUBNET`.
4. Sign in as an administrator. On **Data model**, confirm the provider in the disclosure. If the data transfer and cost are approved, choose **Check AI** once. Look for a sample question and check the call under **AI usage**.

If the button is missing, check the platform configuration. If the request fails, check that the services agree on the provider and that the selected key is valid. The agent accepts one check at a time and rejects catalogues larger than 64 KiB.

To turn AI off, set `AI_ENABLED=false` and repeat the Compose commands. The agent exits and the platform hides the button. The base stack operates without the overlay.
