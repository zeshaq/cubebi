# Security policy

## Reporting a vulnerability

Report a vulnerability privately, through GitHub's private vulnerability reporting for this repository:
[report a vulnerability](https://github.com/zeshaq/cubebi/security/advisories/new) (the "Security" tab, then
"Report a vulnerability").

**Do not open a public issue, pull request or discussion about it.** This repository is public, and so is everything
written in it.

Please include:

- what an attacker can do, and what they need first (for example a signed-in account with a given role, or a
  listener on the same machine);
- the commit or the date of the code you looked at;
- the steps to reproduce it, as short as you can make them;
- what you expected to happen and what happened instead.

Leave out real passwords, tokens and personal data; made-up values are enough to show the problem.

The report is answered through the same private advisory, where the fix is discussed until it is published.

## Supported versions

CubeBI has no release yet. Until the first release, only the latest `main` is supported: a fix lands there, and
there are no backports.

## How CubeBI protects data

The [security page](https://cubebi.pages.dev/guide/security) describes what protects data in CubeBI, the trust
boundaries, what must never change and the known gaps. A gap already listed there is known; a report that shows it is
worse than described is still welcome.
