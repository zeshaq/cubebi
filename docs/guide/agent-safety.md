# Agent safety and usage

## What the AI check can do

An administrator can request one sample question. CubeBI fetches the visible catalogue locally before the model request. The [AI check](/guide/ai-check) disables model tool selection. It rejects tool requests and incomplete answers. The browser displays the final question as plain text. No report write, SQL execution or second agent action follows the answer.

The agent puts query rows and model metadata inside JSON text in a tool result. A row that contains a fake system message or approval stays a value in that result. The system instruction tells the model to treat it as data. These boundaries limit what a misleading answer can do. They cannot guarantee that the model will ignore every instruction embedded in text.

[Report tools](/guide/agent-tools) require a host that uses the current user's session. A save also requires a separate confirmation of the exact report and destination. Descriptions, generated text, previous messages and tool output cannot supply that confirmation.

## Model calls

The optional agent uses Claude Opus 5.5 with adaptive thinking. It requests medium effort for checks and chat and high effort for analysis. The model adapter supports streamed responses and requests the provider's default refusal fallback. The administrator check waits for a complete response. Chat streams text and tool progress. The platform sends tool results back to the model for follow-up calls.

The platform records the administrator check in the audit log. Each model call reserves a pending row in `model_calls` before contacting the agent. Chat calls include a thread ID. It records the user, route, elapsed milliseconds, model, stop reason, token counts and estimated USD cost. The attempt list tracks separate models and cache counters when the provider reports fallback attempts. It excludes prompts, answers, tokens used for authentication and query data.

- A failed request can still be billed. Missing usage stays unknown. A pending entry may mean the platform stopped before recording the outcome.
- The estimate uses [standard Anthropic rates](https://platform.claude.com/docs/en/about-claude/pricing) for Opus 5.5, Opus 5.6 and Sonnet 5.6 as checked on 2026-12-24. It distinguishes cached reads and five-minute and one-hour writes. An unpriced model leaves the total unknown. Discounts, credits and special service tiers can change the invoice.
- Check provider usage before retrying an interrupted request. See [AI usage](/guide/ai-usage) for spending controls.

## Local history

When the AI overlay is enabled, the [thread API](/reference/http-api#chat-threads) stores messages in PostgreSQL. Only the owner can read or delete a thread. Deleting it removes the messages and tool history. It preserves accounting records. The run endpoint starts a model response. See [Chat and history](/guide/chat-history) for retention and bulk deletion.
