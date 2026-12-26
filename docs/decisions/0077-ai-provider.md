# ADR 0077 · One AI provider per installation

**Status** Accepted · **Date** 2026-12-26 · Amends the provider choice in [ADR 0011](0011-claude-api-self-hosted-agent).

## Context

The standalone deployment needs DeepSeek for chat, analysis and daily summaries. A provider change affects the destination of prompts, previous messages and query results. A scheduled job can run while its owner is signed out.

## Decision

Keep AI optional. Use Anthropic by default or select DeepSeek Flash for the entire installation. Both use the Messages API with a fixed endpoint and a dedicated key. The keyless relay permits the selected host only. DeepSeek uses [its compatibility endpoint](https://api-docs.deepseek.com/guides/anthropic_api/) with thinking disabled and a single attempt. Tools still run locally with the user's permissions.

The interface names the provider before submission. The platform checks that the name still matches its configuration, and the agent checks it again. Earlier clients and existing schedules used Anthropic. After a change, subscribers must review and save schedules with prompts before they run with the new provider. Email-only schedules are unaffected.

## Consequences

DeepSeek reservations and usage estimates use [peak rates](https://api-docs.deepseek.com/quick_start/pricing) and may exceed the actual bill. A previous chat can share earlier messages with a new provider when continued. Users can start a new chat to avoid that transfer. See [AI and your data](/guide/ai-and-your-data).

## Alternatives considered

An arbitrary endpoint would make it harder to constrain where keys and data go. Automatically switching providers after an error would send data to a destination the user had not selected. Neither option is needed here.
