# Phase 3: AI agent

**Milestone M3: Ask your data · Status: Complete for standalone PostgreSQL · Rough effort: 5–7 weeks**

A chat analyst that answers questions with governed numbers and charts, and an agent panel on every dashboard.
The agent loop runs locally. Model calls go to [Anthropic, OpenAI or DeepSeek](/guide/ai-check#development-setup). The product must keep working with AI
switched off. Design: [Platform design › AI](/design/platform#ai-design), [ADR 0011](/decisions/0011-claude-api-self-hosted-agent).

**Depends on:** Phase 1 (per-user tokens, reports). Epic 3.9 also needs Phase 2. **Research:**
[02 Analytics Chat](/cloud-vs-core/findings/02-explore-analyze), [06 Agent configuration](/cloud-vs-core/findings/06-admin-ai-ops),
[07 Chat API](/cloud-vs-core/findings/07-embedding-cloud-apis).

## Epics and tasks

### 3.1 Agent service

The optional [AI check](/guide/ai-check) runs one admin diagnostic. The [model adapter](/guide/agent-safety) supports streaming and usage accounting. The [Chat page and dashboard panel](/guide/chat-history) stream answers. Dashboard titles and controls can be shared by opting in. The [outbound proxy](/guide/network-isolation) permits only the selected model provider. Generated SQL is compiled on demand for convertible queries and may differ from the original execution plan.

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 3.1.1 | `agent/` service (`cubebi-agent`) using the Anthropic TypeScript SDK and the Messages API; `ANTHROPIC_API_KEY` in `.env`; `AI_ENABLED` switch honoured by UI and API | M | 1.1.4 | ✅ |
| 3.1.2 | Decide O8. Route model traffic through the [provider relay](/decisions/0077-ai-provider). Isolate base services and preserve loopback HTTPS and approved SMTP on the [standalone pilot](/runbooks/standalone#isolated-private-pilot-27-december-2026). The default development bridge still has outbound access. | M | 3.1.1 | ✅ |
| 3.1.3 | Record every model call: user, thread, model, tokens in and out, cache hits, cost, duration, stop reason | S | 3.1.1, 1.7.1 | ✅ |
| 3.1.4 | Model settings in one place: `claude-opus-5-5`, adaptive thinking, effort per route, streaming, refusal fallback; handle every stop reason | S | 3.1.1 | ✅ |

### 3.2 Tools

See [Agent tools](/guide/agent-tools) for the implemented local functions. Data tools use the user's Cube token and report tools use their authenticated platform session. Tool inputs are validated against strict schemas.

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 3.2.1 | `list_views`: views, members, descriptions and `meta.ai_context` from `/v1/meta`, shaped for the model | S | 3.1.1, 1.4.1 | ✅ |
| 3.2.2 | `query`: Semantic SQL through `/v1/cubesql`; row cap; errors returned to the model so it can correct itself; cancellable | M | 3.2.1 | ✅ |
| 3.2.3 | `to_chart`: convert the SQL to a builder query (`/v1/convert-query`) and pick a chart type | S | 3.2.2 | ✅ |
| 3.2.4 | `save_report` and `get_report`, respecting folder permissions | S | 3.2.3, 1.6.3 | ✅ |
| 3.2.5 | Tests: the agent cannot obtain a row or member the user cannot (reuse the Phase 1 matrix) | M | 3.2.2, 1.4.7 | ✅ |

### 3.3 Chat backend

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 3.3.1 | Threads and messages in Postgres, including tool calls and results; list and delete own chats | M | 3.1.1 | ✅ |
| 3.3.2 | Streaming endpoint (newline-delimited JSON in the shape of Cube's Chat API); abort; one run at a time per thread, later messages queued | M | 3.3.1 | ✅ |
| 3.3.3 | Long conversations: compaction, and a context meter in the UI | S | 3.3.2 | ✅ |
| 3.3.4 | Prompt caching: cache stable tools and system instructions, keeping the user-specific catalogue outside the prefix; verify cache hits in the usage records. [DeepSeek Flash usage](/history/evals/2026-12-30#scoring-and-accounting) confirms cache reads. | S | 3.3.2, 3.1.3 | ✅ |

**3.3.4 is complete for DeepSeek Flash.** The lab recorded 56,192 cached input tokens across 439 calls with cache reads on `9758788`. Eight offline checks verified that the tool list and initial instructions stayed constant within each role while private context changed. Other providers remain unverified.

### 3.4 Chat UI

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 3.4.1 | Chat page and side panel: streaming text, progress of tool calls, result cards with table and chart | L | 3.3.2 | ✅ |
| 3.4.2 | From a result: open in Explore, save as report, add to dashboard | S | 3.4.1, 3.2.4 | ✅ |
| 3.4.3 | Suggested questions per view; thumbs up/down with a reason, stored for the eval set | S | 3.4.1 | ✅ |
| 3.4.4 | Show the SQL and the generated SQL behind every answer | S | 3.4.1 | ✅ |

### 3.5 Grounding: agent configuration as code

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 3.5.1 | `agents/` folder: `config.yml`, `rules/`, `certified_queries/`, `skills/`, following Cube Cloud's layout; loader with validation errors that name the file | M | 3.1.1 | ✅ |
| 3.5.2 | Rules: `always` and `agent_requested`, with conditions on groups and user attributes (prompt selection only, never security) | S | 3.5.1 | ✅ |
| 3.5.3 | Certified queries: trusted SQL examples retrieved for the model; each one dry-run against the model in CI; "certify this answer" from chat | M | 3.5.1 | ✅ |
| 3.5.4 | Skills: named workflows available from a slash menu | S | 3.5.1 | ✅ |
| 3.5.5 | Descriptions and `ai_context` written for every view and member of the sample model | S | | ✅ |

### 3.6 Evals

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 3.6.1 | Eval set for the sample model: questions with expected SQL or expected results, including questions that must be refused or answered "not available" | M | 3.2.2 | ✅ |
| 3.6.2 | [Measure standalone Chat](/reference/testing#measure-standalone-chat-with-openai) with a cost preview, exact result and date checks, and a separate model for non-numerical reviews. Paid execution requires explicit selection on a trusted host. | M | 3.6.1 | ✅ |
| 3.6.3 | [Standalone O5](/decisions/0087-openai-evaluations) requires 156 passes on one build. The [OpenAI baseline](/history/evals/2027-01-02-openai) meets all five class targets. | S | 3.6.2 | ✅ |
| 3.6.4 | [Manual CI](/reference/testing#measure-standalone-chat-with-openai) runs the offline evaluation and verifies scoped reference results on a disposable warehouse. CI rejects stale or failing evidence on changed inputs. Paid calls run only on the trusted host. | S | 3.6.3 | ✅ |

The standalone evaluation uses ten temporary personas for 52 questions. The unpaid preflight checks each role’s tool inventory (R16). The grader reads the visible table and chart results using the chat display rules (R17). The [standalone O5 criteria](/decisions/0087-openai-evaluations) require three repetitions of every question (R18). The offline preview prices Anthropic, DeepSeek and OpenAI separately. The evaluation client sends the selected provider on chat runs. A separate check compares DeepSeek call and attempt counters and recalculates peak charges. The [live evaluation](/history/evals/2026-12-30) on `9758788` matched the rows in 88 of 90 numerical trials. In 87 of 90, both rows and time windows matched. The [follow-up evaluation](/history/evals/2026-12-31) matched the rows and dates in 87 of 90 numerical trials on `92ceb37` and 90 of 90 on `705ecb3`. The [independent review](/history/evals/2027-01-01) passed 64 of 66 responses on the latter build. Stored attempts and token costs matched at peak rates. The lab checked the provider balance separately. The [R18 retest](/history/evals/2027-01-01-repeat) on `be8d78a` passed 155 of 156 trials. All 18 refusals passed. One order count included an extra day. The [R18 evaluation](/history/evals/2027-01-01-calendar) on `5471333` passed all 156 trials, including 90 numerical checks and 66 independent reviews. This build met all five proposed standalone class targets. The shared O5 decision remains open. Offline fixtures cannot establish model quality.

### 3.7 Cost and limits

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 3.7.1 | Per-user and global spend limits; a clear message when a limit is reached | S | 3.1.3 | ✅ |
| 3.7.2 | Usage view for admins (tokens, cost, cache hit rate per user and per day) | S | 3.1.3 | ✅ |
| 3.7.3 | [Compare titles and suggested questions](/history/evals/2027-01-02-openai#short-tasks) on mini and nano. Keep local suggestions and prefer nano if a template needs a model. | S | 3.6.3 | ✅ |

### 3.8 Safety and governance

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 3.8.1 | Treat query results and model descriptions as untrusted input to the model; tests with hostile text in the data | M | 3.2.2 | ✅ |
| 3.8.2 | Document exactly what leaves the host; an admin setting for the row cap; a banner that says when AI is on | S | 3.2.2 | ✅ |
| 3.8.3 | Chat retention setting and a delete-all-my-chats action | S | 3.3.1 | ✅ |

### 3.9 Dashboard Agent

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 3.9.1 | Agent panel on a dashboard that knows the dashboard's tiles and current control values | M | 3.4.1, 2.3.4 | ✅ |
| 3.9.2 | Tools to set filters, time grain and cross-filters for the viewer's session only (never saved) | M | 3.9.1, 2.4.1 | ✅ |
| 3.9.3 | Summarise a dashboard; explain a tile; "why did this change?" over a longer range than the tile shows | M | 3.9.1 | ✅ |

### 3.10 Documentation and close-out

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 3.10.1 | User guide for chat; admin guide for `agents/` configuration, limits and the off switch; architecture update. [Chat](/guide/chat-history), [configuration](/guide/agent-config), [limits](/guide/ai-usage), [off switch](/guide/ai-check) and [architecture](/design/platform#ai-design) for the supported profile. | M | all | ✅ |
| 3.10.2 | `scripts/verify.sh` checks disabled AI and a governed answer with Chat enabled. [Run the scripted question](/guide/ai-check#check-chat-on-a-rehearsal-copy) on a standalone sample copy with `--ai-copy`. Live model acceptance remains separate. | S | all | ✅ |
| 3.10.3 | [Build log](/history/build-log) and [standalone Chat decision](/decisions/0087-openai-evaluations). Release checks remain separate. | S | all | ✅ |

## Exit criteria

1. The eval score meets the bar agreed in 3.6.3, and the report is in git.
2. For a restricted demo user, no question can produce data outside their access. Tests prove it.
3. With `AI_ENABLED=false`, every non-AI feature works and no container makes an outbound connection.
4. With AI on, the agent reaches only the selected model API through the relay.
5. Every answer shows the query behind it, and every model call is in the usage records.

## Out of scope for this phase

Memories (they need an embedding model), multiple agents and spaces, providers beyond Anthropic, OpenAI and DeepSeek, an MCP server,
outbound MCP connectors, voice input, file attachments, the workbook authoring agent, AI-written model changes.
See the [backlog](backlog).

## Change log

- 2026-12-02: Page created.
- 2026-12-26: Added opt-in DeepSeek Flash for standalone installations, provider-specific costs and schedule confirmation. Full network isolation and measured model quality remain open.
- 2026-12-27: Completed 3.1.2 on the private standalone pilot. Verified the isolated bridges, routes, host firewall and separate TLS paths for the model provider and both mail clients. Repeat the checks when the installation or network changes.
- 2026-12-30 · For 3.6.3, added [calendar and result guidance](/guide/chat-history) after live tests found incorrect time windows, extra tables and incomplete answers. The four-call limit and access rules remain in place. Repeat the 52 questions on a single build before accepting a baseline.
- 2026-12-30 · For 3.6.3, clarified when to combine filtered values, which columns to show and how to preserve dates in time groups. An empty answer should keep its original scope. [Check the result table](/guide/chat-history) before relying on a figure. Live scoring and independent review remain open.
- 2026-12-30 · For 3.6.3, added a reminder after a [query with no visible rows](/guide/chat-history). It asks the model to explain the empty result within the requested scope. Comparisons, charts and separate workflow steps remain available. The live evaluation still needs independent grading.
- 2026-12-31 · For 3.6.3, reserved the [fourth chat call](/guide/chat-history) for text and required date verification for every numerical trial in the standalone acceptance check. The [previous evaluation](/history/evals/2026-12-30) still fails. R18 needs a fresh authorized run and independent grading.
- 2026-12-31 · For 3.6.3, removed conflicting [chart guidance](/guide/chat-history) about adding filtered fields. A chart that needs an extra breakdown should leave the original table intact. The calendar also supplies the complete 24-month window for partial quarters. Offline tests cover both corrections. Keep R18 open.
- 2026-12-31 · For 3.6.3, [recorded both follow-up runs](/history/evals/2026-12-31) with all 312 outcomes and date checks. Independent grading and O5 remain pending. Keep AI disabled.
- 2026-12-31 · For 3.6.2 and 3.6.3, require the configured judge model on responses and a distinct answering model in the evaluation record. All 66 [pending reviews](/history/evals/2026-12-31) on `705ecb3` still need independent grading.
- 2027-01-01 · For 3.6.2 and 3.6.3, [DeepSeek V4 Pro graded all 66 pending Flash responses](/history/evals/2027-01-01). Two refusals failed. The revised agent rejects internal tool markup in DeepSeek chat and asks the model to decline the whole role-change request. Offline replay passed. Keep R18 open for a separately authorized evaluation of the changed build.
- 2027-01-01 · For 3.6.2 and 3.6.3, the [January retest](/history/evals/2027-01-01-repeat) passed all 66 judged responses and 89 of 90 numerical trials. Added calendar half-year guidance and tested which turns receive it. R18 remains open pending a complete evaluation of the changed candidate.
- 2027-01-01 · For 3.6.2 and 3.6.3, [all 156 standalone trials passed](/history/evals/2027-01-01-calendar) on `5471333`. The supported runner still lacks a paid mode. The shared O5 decision and final candidate evaluation remain separate.
- 2027-01-01 · For 3.6.2, both offline previews now show the separate Flash and V4 Pro costs for the [standalone scenario](/history/evals/2027-01-01-calendar). The rehearsal reserves only eligible reviews and keeps numerical mismatches final. Paid execution remains disabled.
- 2027-01-01 · Completed 3.10.2 on an isolated sample installation. The [optional Chat check](/guide/ai-check#check-chat-on-a-rehearsal-copy) covered five synthetic identities, masked values, country filters, an empty answer and a Viewer without the query tool. No live provider was involved.
- 2027-01-01 · For 3.6.4, the [offline comparison](/reference/testing#compare-saved-chat-evaluations) reproduced 155 and 156 passes. A simulated regression on another question failed even when the total stayed the same.
- 2027-01-01 · For 3.6.2, the offline date check matched 89 of 90 numerical windows in the January repeat and all 90 in the calendar follow-up. Both results agree with the saved decisions.
- 2027-01-02 · Standalone Phase 3 reached [156 passes](/history/evals/2027-01-02-openai) on `b4a52e7`. The runner checks every numerical window, keeps private evidence locally and uses a separate judge for explanations and refusals. Hosted CI verifies the saved baseline. The short-task comparison favors nano for fixed templates only.
