# ADR 0008: Docs site on Cloudflare Pages, deployed by GitHub Actions

**Status:** Accepted · **Date:** 2026-12-02 · **Applies from:** Phase 0 · **Note (2026-12-04):** the site is no longer
public. At the owner's request it is behind Cloudflare Access (one-time PIN to the owner's address only), which covers
`cubebi.pages.dev` and every preview subdomain; see the [rebuild runbook](/runbooks/rebuild). The consequence "the site
is public" below is kept as it was decided; anything in `docs/` is still published to whoever passes Access.

## Context

The project needs a documentation site that updates when the repository changes. A Cloudflare API token with
all permissions was available on the server.

## Decision

- The site is VitePress, in `docs/`, published to the Cloudflare Pages project `cubebi`
  (<https://cubebi.pages.dev>).
- A GitHub Actions workflow builds and uploads it with `wrangler` on every push that touches `docs/`. `main`
  goes to production; other branches get preview URLs.
- CI uses a separate token, `cubebi-docs-ci`, limited to Cloudflare Pages on this account. The all-permissions
  token was used once to create it and is never stored in GitHub.
- Research pages render as plain text (no Vue interpolation), because they quote templates and placeholders.

## Consequences

- The site is public while the repository is private. Anything in `docs/` is published.
- Cube's documentation snapshot is git-ignored and excluded from the build, so it is never published.
- Recreating the pipeline is scripted in the [rebuild runbook](/runbooks/rebuild).

## Alternatives considered

- **Cloudflare's built-in Git integration:** needs the Cloudflare GitHub app authorised by hand in a browser,
  and builds on Cloudflare. The Actions route is fully scriptable and matches the other projects on this account.
- **GitHub Pages:** not available for private repositories on every plan, and no preview URLs per branch.
