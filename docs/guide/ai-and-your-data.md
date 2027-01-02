# AI and your data

AI is off by default. With the [development overlay](/guide/ai-check), the signed-in app shows **AI is on** and the configured query limit. Expand the notice for details. Opening the chat, skill menu or question suggestions does not make a model call.

## What the selected provider receives

The local agent sends requests over HTTPS to one [configured provider](/guide/ai-check#development-setup). Anthropic is the default. Administrators can opt in to OpenAI or DeepSeek. Changing providers affects future requests, including any earlier text sent when you continue a chat. Start a new chat to keep that history out of the request.

The API key authenticates the request in a header. The agent excludes the Cube token, platform secret and sign-in cookies from the prompt. It uses role, groups and country locally to select authorized tools and guidance. Never enter secrets in questions, examples, descriptions or instructions. Any data in those fields can reach the provider.

**Check AI** sends a fixed question-generation prompt and visible model metadata. The catalogue covers every view visible to the administrator, even when the page is filtered. It can include names of masked measures, descriptions, types and `meta.ai_context`. The check sends no query rows.

**Chat** can send the following information.

- Your question and [recent text history](/guide/chat-context) of up to 48 KiB, including earlier answers that may quote data.
- Agent instructions, available tools and their input formats, applicable rules, descriptions of available guidance, requested guidance text and the selected skill’s instructions.
- Matching certified examples for developers and administrators, including the name, example question and Cube query with any filter values.
- Visible catalogue metadata when requested, including descriptions and AI context.
- Model responses and tool exchanges during the question, including Semantic SQL, query rows, chart definitions and tool errors. Physical database SQL compiled for **Show SQL** stays outside the model request.
- With dashboard sharing selected, dashboard and visible chart titles, visible field names and current controls including filter values. The snapshot excludes saved SQL and tile rows. An analysis can still run queries under your access. A proposed change to your dashboard view needs your confirmation.

**[Scheduled AI summaries](/runbooks/standalone#enable-scheduled-ai-on-a-development-copy)** can send the saved instruction, query results and tool exchanges to the same provider while you are signed out.

A [recurring question](/guide/jobs#schedule-a-question) starts a fresh session with the saved text. The provider can receive the question, model metadata, SQL and capped results. The worker excludes earlier chats and dashboard sharing. Changing providers requires you to review and save the schedule again.

An optional [dashboard summary](/guide/jobs#add-a-private-dashboard-summary) sends the approved dashboard title, chart titles, visible field names and controls, including filter values, with a fixed instruction. The provider can also receive query details, SQL and results within the row limit. The preview covers the saved description. The queries depend on the model. CubeBI keeps report and tile IDs and versions locally for access checks. The schedule stores the description separately from Chat until you replace or remove it. Its latest summary is available in your Inbox for up to 24 hours. Clearing chat history leaves this schedule active.

Filter values can identify a person or customer. Check the preview and make sure your organization allows the transfer.

## Row limits

An administrator can set `CUBEBI_AI_ROW_CAP` in the private `.env` and recreate the platform, agent and any scheduled AI worker using the [overlay instructions](/guide/ai-check#development-setup). Use a whole number from 1 through 100. Empty or unset means 100. Invalid values prevent startup with AI enabled. The agent rejects a chat turn if the platform advertises a different cap. Verify the cap under **AI usage**.

The cap limits each AI query result sent back to the model. A 64 KiB budget can shorten it further. Cube can scan more rows locally. The cap does not limit catalogue entries, characters in a question, or sensitive values inside a single cell.

A question allows up to four model calls with up to four tools each. With 16 queries at the default limit, the tools can return up to 1,600 rows in all. With a cap of 7 that becomes 112. Tool results can appear in more than one model request during the same question. Anthropic fallback attempts can repeat data.

## Request fields

The table lists the top-level JSON fields in requests from the agent. The data above travels in the instructions, messages or input items, and tool definitions. The remaining fields select the model, response limits, thinking and fallback behavior, streaming or tool selection.

| Request | Fields |
|---|---|
| `chat` | `fallbacks`, `max_tokens`, `messages`, `model`, `output_config`, `stream`, `system`, `thinking`, `tools` |
| `check` | `fallbacks`, `max_tokens`, `messages`, `model`, `output_config`, `system`, `thinking`, `tool_choice`, `tools` |
| `deepseek-chat` | `max_tokens`, `messages`, `model`, `stream`, `system`, `thinking`, `tools` |
| `deepseek-check` | `max_tokens`, `messages`, `model`, `system`, `thinking`, `tool_choice`, `tools` |
| `openai-chat` | `input`, `instructions`, `max_output_tokens`, `model`, `reasoning`, `service_tier`, `store`, `tools` |
| `openai-check` | `input`, `instructions`, `max_output_tokens`, `model`, `reasoning`, `service_tier`, `store` |

The first two rows describe Anthropic. DeepSeek uses `deepseek-flash` with thinking disabled. On OpenAI, each request sets `store: false`. Chat omits `tools` on a text-only turn. The agent sends prior tool calls and outputs as input items as needed. It excludes internal reasoning items. CubeBI never switches providers for a fallback.

## Storage and deletion

Recurring questions are stored separately from chat history. To delete the question and latest answer, remove the schedule in the Inbox. Deleting chats or shortening chat retention leaves the schedule active. An answer becomes unavailable after 24 hours or when a newer answer replaces it.

CubeBI stores questions, answers, tool calls and their capped results in PostgreSQL. Only the owner can read the conversation through Chat. Ratings and reasons stay local for evaluation. A shared dashboard snapshot is temporary, but answers and tool calls can quote it. Database operators and backup custodians may also have access. [Deleting chats](/guide/chat-history) removes their feedback and messages from the active database. It leaves existing backups and [usage records](/guide/ai-usage) intact.

For Chat with Anthropic, CubeBI marks the static instructions and tools for ephemeral caching. DeepSeek [caches matching prefixes automatically](https://api-docs.deepseek.com/guides/kv_cache/). Check your provider agreement for retention and data-use terms. Local deletion does not remove provider copies.

To stop sending requests, set `AI_ENABLED=false` and recreate the platform, agent and any scheduled AI worker. Keep AI off in production. On a development copy, review the [relay and host network controls](/guide/network-isolation#the-optional-agent-path) before enabling it.
