# ADR 0019: TypeScript for new code

**Status:** Accepted, amended by [ADR 0033](/decisions/0033-ui-components) (the client's interface parts; that exception
accepted by the owner on 2026-12-17, D-2.0-b) · **Date:** 2026-12-03 · **Applies from:** Phase 1 · **Amends:** [ADR
0005](/decisions/0005-web-stack)

## Context

The server and the client are plain JavaScript, and the server has no unit tests. [ADR 0005](/decisions/0005-web-stack)
accepted that for Phase 0 and said Phase 1 would revisit it. The next phases add authentication, sessions,
permissions, per-user Cube tokens and an AI agent. In that code a wrong type is often a security bug: a missing
field read as `undefined`, a string id compared with a number, a group list that is sometimes a string. The
roadmap asked whether to adopt TypeScript (decision O2). The owner chose the roadmap's default on 2026-12-03:
TypeScript for new code, with existing files converted as they are touched.

## Decision

- **All new server code is TypeScript with `strict` on.** That starts with the platform service
  ([ADR 0018](/decisions/0018-platform-service)), which is rewritten from `web/server/index.js` in TypeScript
  (task 1.1.4), and applies to every later service (agent, worker and the others).
- **The existing client stays JavaScript** and is converted file by file when a file is next changed
  substantially. New source modules of the client (files under `web/client/src/` that the build compiles) are
  TypeScript; the client gets its own type-check when the first one is added. Converting the client is not part
  of epic 1.1.
- **Static scripts that are served as they are stay JavaScript,** such as the theme script (`theme-init.js`,
  task 1.1.5), which the browser loads as a blocking classic script before the client starts.
- **Scripts stay Bash.**
- **`cube/cube.js` stays JavaScript,** because Cube loads it directly and has no compile step for it.
- **The API tests stay plain JavaScript** (`tests/api/`, task 1.1.3), run by Node's built-in test runner with no
  build step, so the same unchanged tests can show that the rewrite to TypeScript kept the behaviour.

## Consequences

- A compile step in the platform's image, and a type-check in CI beside the unit tests, lint and format check
  (task 1.1.4). A type error fails the pull request.
- The client is in two languages for a while, possibly a long while for files that rarely change.
- Request and response shapes are written down as types once. The platform's unit tests are TypeScript and use
  the same types as the code; the API tests, being JavaScript, do not, and check the shapes through the HTTP
  answers instead.
- More to learn and configure (compiler options, ESLint for TypeScript) and a little more build time. Types are
  checked at compile time only: input from the network is still validated at run time.

## Alternatives considered

- **Stay on JavaScript with JSDoc types:** no compile step, and `tsc` can check JSDoc comments. But the checks are
  opt-in per file and easy to leave out, the annotations are verbose for the shapes the platform needs, and the
  agent's SDK and most of the tools we will use are written for TypeScript first.
- **Convert everything now:** one language from the start. But it would rewrite the working client with no test
  coverage of its screens and no change in behaviour to show for it, delaying Phase 1; converting a file when it
  is changed anyway spreads the cost and puts each conversion under that change's review.
