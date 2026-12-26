# ADR 0011: AI through the Claude API, with the agent loop on our host

**Status:** Accepted, provider selection amended by [ADR 0077](0077-ai-provider) · **Date:** 2026-12-02 · **Applies from:** Phase 3

## Context

The product is meant to run self-hosted and close to offline, but a strong AI analyst needs a frontier model.
The host has one 20 GB GPU, enough only for small local models.

## Decision

- Use the Claude API (Messages API) for the model, `claude-opus-5-5`.
- Run the agent loop, tools, chat history and all data access in our own `cubebi-agent` service.
- Every tool call uses the signed-in user's Cube token.
- AI is optional: one switch turns it off, and nothing else depends on it.

## Consequences

- "Offline" becomes "self-hosted with one permitted outbound connection" to `api.anthropic.com`.
- What leaves the host: the user's question, the model catalogue (names and descriptions) and the row-capped
  results the agent reads. This must be documented for customers and every call audited.
- There is no embeddings endpoint in the Claude API, so agent memories are deferred.
- Quality is governed by an eval set that gates prompt and model changes.

## Alternatives considered

- **Anthropic's Managed Agents:** the loop, a sandbox and session history would be hosted by Anthropic. Rejected
  to keep everything except model inference on our host.
- **A local open-weight model:** fully offline, but markedly weaker at writing correct queries on this hardware.
  The agent is written so the model provider could be swapped later.
- **Claude through a cloud provider (Bedrock, Vertex):** possible later for customers who require it.
