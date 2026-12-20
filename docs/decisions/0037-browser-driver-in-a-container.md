# ADR 0037: The interface checks drive a browser in a container of ours

**Status:** Accepted (D-1.1-u1 taken by the orchestrator for the owner on 2026-12-20, under the owner's standing
instruction to take the recommended option; reported to the owner and open to change before the build's merge) ·
**Date:** 2026-12-20 · **Applies from:** epic 1.1, package 9 (the first part of task 1.1.10)

## Context

Every interface package of epic 2.0 wrote a browser driver of its own in a scratch folder: it started the host's Google
Chrome, signed in as the demo users and checked the keyboard, the states and the layout (rules R1 and R2 of
[Interface patterns](/design/ui-patterns#rules-for-every-interface-change)). The drivers were written four times, learned
the same things four times, and the last ones were lost with the host's reboot of 2026-12-19. Nothing ran their checks
again after the package that wrote them.

The host's Chrome also needed a watch of its own: it writes to the home folder of the person who runs it, so each run
took a marker file and listings of every process (rule 11 of the 1.3 plan).

## Decision

- **One driver in the repository.** `./scripts/test-ui.sh` runs the checks in `tests/ui/pages/` against a slot's throwaway
  copy, in light and dark, at 1280 and 390 px, and takes the screenshots. An interface package adds its checks there. Every
  rehearsal of a tree that has the script runs it whole, after the API tests.
- **The browser is ours.** An image `cubebi-uitest…:local`, built from the Node image this repository already pins, with
  Alpine's Chromium and one font. The driver is plain Node over the DevTools pipe, without a package.
- **The container is on the copy's network only,** `<copy>-net`, never the host's network or the live stack's, and
  publishes no port. A small forwarder on the container's own loopback passes the app's one address,
  `http://127.0.0.1:<port of the copy>`, on to the copy's proxy, so the browser sends the same `Host` and `Origin` as on
  the host, and the sign-in, the cookies and the CSRF check work unchanged.
- **What that gives.** Out of reach are whatever listens on the host's loopback only (the live stack's ports, the other
  copies') and the containers on other bridges (the live stack on `cubebi-net`). Within reach are the copy's own
  containers, anything the host or another project publishes on a non-loopback address, and the internet by address.
- **Chromium runs with `--no-sandbox`,** because its own sandbox needs rights the container does not get. It opens only the
  copy's pages. The container has a read-only root, no capability, no new privileges, a normal user's id, and limits on
  memory and processes. The DevTools protocol runs over a pipe, never a port, and every name but `127.0.0.1` resolves
  to nothing in the browser.
- **The script decides, not the container.** It lists the check files, counts the result lines and compares the saved
  content itself, so a check file that ends the runner early, or a runner that stops, cannot pass.
- **The live address is refused always.** Unlike the API tests there is no variable that opens it: the checks sign
  people out and write.

## Consequences

- Nothing is written to a real home folder, so rule 11 of the 1.3 plan has nothing to watch here. It stays for a browser
  run outside the driver.
- The same browser on every host, and a check that was written once runs in every later rehearsal. A rehearsal takes about
  two minutes longer (98 seconds for the run on 2026-12-20), and a flaky check would stop it: waits are for a state, each has a limit, and only two named cases are
  repeated, once, with the line saying so.
- Chromium's version is not pinned. Alpine serves the current one of its branch; each run prints it, no check may depend on
  it, and a newer one that behaves differently fails on a copy, not on the live stack. The build after
  `test-ui.sh --clean` takes the newer one.
- Only Chromium is checked. Screenshots are for a person to look at; they are not compared.
- `tests/ui/` runs inside a container with a demo password, so it is on the protected floor of
  [Kimi's fence](/decisions/0026-kimi-second-builder), and the script, the driver, the runner, the shared helpers and the
  Dockerfile are security tier.
- The run is not part of CI yet; that is a later decision, once it has proved stable.

## Alternatives considered

- **The host's Chrome,** as the earlier drivers used. It writes to the real home folder, differs between hosts, and shares
  the host's network, where the live stack listens.
- **The host's network for the container,** as the API tests have. The browser would reach every port on the host's
  loopback by its address, the live stack's included, and only a flag would stand against it.
- **A ready-made browser image or a test framework** (Playwright, Puppeteer). A new third-party image or package to pin and
  follow, for what a few hundred lines do here.
