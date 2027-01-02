# ADR 0087 · OpenAI and standalone Chat acceptance

**Status** Accepted · **Date** 2027-01-02 · Extends [ADR 0077](0077-ai-provider).

## Context

The standalone installation needs a repeatable quality check when its agent, model or guidance changes. The [calendar evaluation](/history/evals/2027-01-01-calendar) established that all 156 trials can pass on the local PostgreSQL sample. It also showed how a wrong time range can return the right rows. A provider change affects the destination of private questions, including scheduled runs.

## Decision

Support OpenAI as an explicit installation choice. Keep AI off by default and preserve the provider already selected. Migration 0046 allows schedules to record OpenAI. A changed provider requires fresh consent before the schedule can send data. The relay allows only the configured provider. OpenAI requests use the Responses API, a fixed model, verified HTTPS, no redirects, no fallback and no stored response state requested. Charge cached tokens once and include reasoning in output. Keep the application’s usual spending and access controls.

Adopt **O5 for standalone** at 156 passes on one build. Require three trials for each of 52 questions, including 90 exact displayed results with the right dates. The other 66 must clear the deterministic checks and receive 66 distinct passing reviews. Use GPT-5.4 mini to answer and GPT-5.4 to review. Both are OpenAI models. Neither a missing verdict nor a higher average can offset a failed trial. Keep earlier records and failed attempts distinct.

Run the [paid measurement](/reference/testing#measure-standalone-chat-with-openai) on a trusted machine with a temporary synthetic warehouse. CI checks the committed results against the source tree. Manual dispatch additionally verifies the scoped reference data on a fresh copy. No provider key goes to GitHub. For short, template-based titles and follow-up questions, prefer nano if a model is needed. Keep existing local suggestions free of provider calls.

## Consequences

A change to measured inputs requires fresh evidence before merging. The record checker verifies consistency and source identity. Reviewers still need to trust the operator who performed the measurement. Keep private captures available for investigation. A passing sample cannot establish quality on customer data. A release still needs its own checks, including the deployed network path and image review.

## Alternatives considered

Using one model to answer and grade would remove an independent check. Grading only row values would miss date errors. Sending the development key to a hosted pull-request job would give branch code access to it. Using nano for all Chat questions would extend a short formatting comparison beyond the tasks measured.
