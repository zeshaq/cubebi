# Standalone PostgreSQL progress

This page tracks the local edition separately from the [shared roadmap](progress). A standalone installation uses the bundled views, a local warehouse and the operator’s Git repository. DataMesh acceptance belongs to its own track.

## Phase 3 Chat

[The OpenAI baseline](/history/evals/2027-01-02-openai) met [standalone O5](/decisions/0087-openai-evaluations) with 90 verified numerical answers and 66 independent reviews. [Check a changed build](/reference/testing#measure-standalone-chat-with-openai) on a trusted machine before submitting new evidence. The hosted workflow verifies the saved decisions and never receives a provider key. AI remains optional and disabled by default.

## Phase 5B model editing

The standalone workflow is complete through publication of a reviewed Git candidate for Sales and Orders overview.

| Step | What an administrator or operator can verify | Status |
|---|---|---|
| Edit and preview | [Validate YAML, locate errors and try a query](/guide/semantic-model#edit-a-view-draft) with the current user’s access. Compare, restore or reconcile saved revisions. | Complete |
| Inspect dependencies | [Review affected content](/guide/semantic-model#review-affected-content) across reports, alerts, published dashboards, drafts and certified examples. Review SQL hints manually. | Complete |
| Compile on a copy | [Check the downloaded patch](/guide/semantic-model#download-a-git-patch) in disposable Cube, Cube Store and PostgreSQL containers. Each check has separate storage for rollups. | Complete |
| Decide a review | [Submit, request changes or approve](/guide/semantic-model#review-and-publish-a-model-change) as separate administrators. Check the [audit record](/guide/audit-log#model-draft-saves). | Complete |
| Publish a candidate | Confirm dependencies again, record publication and create a local Git branch from the matching checked patch. The operator controls the remote pull request. | Complete |
| Check the pull request | [Compile the proposed views](/reference/testing#check-a-downloaded-model-view) and compare certified results with synthetic PostgreSQL across seven identities. | Complete |

The editor previews queries against the running model. The patch checker compiles the actual proposed model separately. The shared [Track 5B](phase-5-ops-modeling-lakes#track-5b-model-workflow-2–3-weeks) also describes hosted Git, switching a running Cube session between branches and restart-free deployment. Those capabilities remain open. Standalone deployments use reviewed images.

## Release preparation

The [R18 evaluation](/history/evals/2027-01-01-calendar) passed on its recorded build. R19 remains deferred to [release preparation](phase-6-hardening-packaging#_6-1-security). The [production hold](/runbooks/standalone-v1-assessment#decisions-required-before-production) remains in effect.
