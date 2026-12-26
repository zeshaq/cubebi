# CubeBI production review for DataMesh

**5.10.6 remains open.** This record covers the CubeBI code candidate
[222b41d](https://github.com/zeshaq/cubebi/commit/222b41d6e8e58529beb026bd6947da8c55ecee03).
The [review plan](https://github.com/zeshaq/cubebi/blob/222b41d6e8e58529beb026bd6947da8c55ecee03/docs/plans/5.10.6-readiness.md) separates local evidence from the governed service run.
Do not use this record as authorization to deploy.

## Independent review

Codex coordinated the review and fixes. The local Claude CLI reviewed scanned commit ranges with
Opus 5.6 at high effort. Each reviewer saw a portion of the diff. Codex checked the findings against
the complete checkout and ran the tests. These reviews do not close the independent assessment of
the finished installation under 6.1.7.

| Pass | Revision range | Outcome |
|---|---|---|
| Plan | af89737 to feb1e0f | Clean |
| Governed client | 415e3d6 to af89737 | Clarified when an external provider still needs the local Keycloak URL |
| Dashboard and HTTPS | cd20b47 to 275797c | Corrected history recovery, request budgets, test cleanup, retry coverage and slot instructions |
| Handoff | 275797c to 55c709b | Enforced member kinds in the simulator and isolated the chart fixture |
| G1 security review | af89737 to 4ae16c6 | Normalized embedded IPv4 notation and restored the browser test transport |
| Scoped review | 4ae16c6 to 222b41d | Clean |

The first dashboard review overlapped coordinator edits in the integration checkout. Its fingerprint
comparison failed. The owner accepted the explanation and requested a repeat. The repeated review ran
with edits paused. The comparisons for the retained passes had zero failures. The coordinator matched
CubeBI resource changes to the active copy tests. The reviewers had no shell or editing tools.

The platform already sets strict, case-sensitive routing before registering its routes. The HTTPS
request budget now counts IPv6 clients by /64 and groups IPv4-mapped addresses with IPv4. This affects
traffic accounting only. The proxy supplies the client address. The platform continues to take identity
from the authenticated session.

## Access evidence

The [security guide](/guide/security) maps the controls to their implementations and tests.
The proxy checks the authenticated role and records refused calls before forwarding. The governed
client checks the session again before each exchange and refuses view-as. The service determines
visible members. Verify that last boundary against real lab accounts before release.

- The platform passed 3,396 tests. All 34 DataMesh and release tests passed. They cover isolated
  users, refused reads, sign-out, rotation, expired and swapped credentials, cancellation, queue
  limits and fresh exchanges on retry.
- The isolated database check passed with audit protection present and detected its removal in
  the fixture. The HTTPS proxy checks passed with a synthetic certificate.
- The release browser matrix passed at desktop and phone widths in both themes. The ordinary
  demo screenshot matched its baseline. The renderer queried the selected category tab only for
  both the whole dashboard and one tile in PDF and PNG.

## Rehearsals and dashboard checks

Both the fresh build of `222b41d` and the upgrade from `af89737` passed all 211 stack checks.
The upgrade kept the seeded content hash unchanged. The [verification record](https://github.com/zeshaq/cubebi/pull/133)
tracks final results for the two copies, including API, browser, restore and refusal checks.

| Blocker | Evidence for this revision |
|---|---|
| 6.7.1 | `dashboardPermissions.test.ts` checks an access downgrade in the existing session. The copy test in `dashboard-editor.mjs` holds a save, changes grants and checks the published view after refusal. |
| 6.7.2 | `dashboard-loading.mjs` covers dates, errors, retry and reset. The [release matrix](/reference/testing#demo-dashboard-in-ci-test-demo-ui-sh) passed with the newer quarterly response arriving before the older monthly response. |
| 6.7.3 | `dashboard-editor.mjs` exercises two tabs, a revision conflict, recovery of rejected text, discard and Back. The editor now returns to its history entry when the browser exposes it. Older browsers retain the URL replacement fallback. |
| 6.7.4 | The print media check passed for the Category tab. The renderer produced dashboard and tile files in both formats without requesting the first tab. |

## Remaining evidence

DataMesh has no approved lab for this run yet. Follow the [governed load procedure](/runbooks/datamesh-release#record-the-governed-load-run)
with agreed limits and multiple accounts. Keep one platform process for the in-memory queue and
cancellation registry. Check the deployment certificate, network boundaries and installed package
with DataMesh. Reconcile issuer changes before the live switch.

Phase 1 still needs confirmation of its private environment record and maintenance rule (1.8.11)
and phase closure (1.8.3). The live switch (5.10.5) requires separate DataMesh acceptance.
