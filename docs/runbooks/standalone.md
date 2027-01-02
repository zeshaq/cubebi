# Standalone CubeBI with local PostgreSQL

The base stack includes PostgreSQL, Cube, Keycloak and the app. You can build and share reports locally with email and AI switched off. Use a development host with [Docker Compose and OpenSSL](/guide/getting-started#prerequisites). Keep the loopback listeners private.

## Test candidate and release acceptance

**Production hold.** See the [current standalone acceptance record](standalone-v1-assessment) for the tested commit, remaining decisions and rollback limits. Keep the existing pilot unchanged.

**Supported browsers for standalone v1.0.** Use first-party HTTPS with default settings on Linux Chromium 161.0.8219.4, Firefox 162.0.1 or WebKit 27.2. The [browser acceptance record](standalone-v1-assessment#browser-checks-with-the-private-pilot-certificate) covers these profiles on `705ecb3`. Native Safari and embedded sign-in are outside scope.

### Earlier transfer rehearsal

The private test candidate for [`664b109`](https://github.com/zeshaq/cubebi/commit/664b109c3df1ac1a9181b40933316b0daa6e31bf) is for **isolated testing only**. The checks below apply to that revision. Keep a separate record for the final build.

| Area | Local evidence | Still needed before release |
| --- | --- | --- |
| HTTPS and delivery (6.1.5) | Local Keycloak and Firefox used a temporary trusted issuer with certificate checks enabled. Sign-in, directory lookup, CSRF refusal and sign-out passed. | Check the target hostname, certificate, network, supported browser profiles and approved SMTP relay. |
| Controls (6.1.7) | Codex checked control regressions and a second Codex reviewer checked the evidence. | Resolve and retest applicable high and critical findings. Standalone v1.0 [requires no independent clearance](standalone-v1-assessment#decisions-required-before-production). |
| Offline transfer (6.3.2) | A one-time test key signed the file list, bundle manifest and inventory covering nine images. Follow [offline verification](/runbooks/offline-bundle#verify-a-signed-test-candidate). | Establish the trusted upstream Cube image identity, verify its signatures and obtain approval for release signing and inventory publication. |
| Dashboards (6.7) | The network-isolated Chromium release suite passed with synthetic data in light and dark themes at desktop and narrow widths. | Repeat the [four blocker checks](/roadmap/phase-6-hardening-packaging#_6-7-dashboard-hardening) on the final candidate, including permissions, concurrent edits and rendered output. |

Local mail capture and simulated AI runs leave external delivery and paid model quality unmeasured. Keep those channels disabled until separately approved. Tagging and publication (6.6.5) remain pending.

### Subsequent private pilot

The pilot at [dc54d41](https://github.com/zeshaq/cubebi/commit/dc54d419dd99c32b135f5234230981c3c821ffe7) served the login form over trusted HTTPS with HSTS and a secure sign-in cookie in Chromium, Firefox and Linux WebKit. The guest recovered after reboot. A disposable copy passed password change, directory, worker identity and logout tests. The recipient confirmed inbox delivery of the single approved test message containing a synthetic report link. DeepSeek Flash answered synthetic requests, including a streamed reply. No recurring schedule was created on the pilot.

Those browser checks ended at the login form and did not cover native Safari or cookie partitioning. The streamed reply confirmed connectivity. The [later quality evaluation](/history/evals/2027-01-01-calendar) covered a separate build (`5471333`) with synthetic data. Keep AI disabled.

### Private standalone candidate

The [60be023 build](https://github.com/zeshaq/cubebi/commit/60be0235469600c9d4d6ea0958b5721ac2a09e49) passed the [offline installation and transfer checks](/runbooks/offline-bundle#private-installation-check-26-december-2026). That candidate and the initial pilot had identical application code.

An isolated source rebuild passed 211 startup checks, 116 access checks in the API suite and 374 restore checks using disposable data. The [updated browser tests](https://github.com/zeshaq/cubebi/pull/146) passed 352 checks in Chromium at 1280 and 390 pixels in both themes. They cover permission changes, delayed queries and recovery from edit conflicts. Separate print and renderer checks covered the selected dashboard tab and exported the dashboard and one tile to PDF and PNG.

A separate Codex reviewer checked the control tests and recorded results for access, masking, audit, worker permissions, provider selection and spending limits. The signed review is for private testing. Release clearance still requires evidence for the finished images, resolution of any high-severity findings and acceptance of the base services’ outbound network boundaries. Keep the candidate and its inventory private pending upstream verification and distribution approval.

### Isolated private pilot, 27 December 2026

The pilot now runs [6cb65a3](https://github.com/zeshaq/cubebi/commit/6cb65a3464c9b4ee4fedc740cfeb9cc631b12613) with the [isolated HTTPS profile](/guide/network-isolation), both SMTP paths and the AI relay. The update preserved both named volumes and the counts of reports, dashboards and schedules. Access remains limited to one trusted host.

- **Network.** The running services matched the ten expected bridges. Only HTTPS was published on loopback. The eight base services and the agent had no IPv4 or IPv6 default route. The VM firewall blocks new connections from these bridges to host services and restricts outbound TCP to the mail and AI relays on their configured ports. The forwarders select the provider names. Docker uses the VM resolver.
- **Mail and AI.** The directory route verified the Gmail STARTTLS certificate. The worker authenticated through its own relay. The agent verified the DeepSeek certificate through the provider relay. These checks sent no email or model input. The earlier inbox result applies to the original pilot.
- **Browser.** The health endpoint returned HTTP 200. Chromium, Firefox and Linux WebKit displayed the login form with a trusted certificate, HSTS and a secure, host-only sign-in cookie. Full sign-in and sign-out used disposable accounts on an [offline copy](/runbooks/offline-bundle#private-installation-check-27-december-2026). Native Safari was unavailable.

This confirms the network configuration of this private installation. Repeat the checks on any other target. Final browser acceptance, review of the release images, upstream signatures and publication remain open.

## Start a new installation

From the repository root on a clean host, run the following commands.

```sh
./scripts/init-env.sh
docker compose up -d --build --wait
./scripts/seed-demo.sh
./scripts/verify.sh
```

Keep the generated `.env` private. On an existing installation follow [version upgrade](/runbooks/version-upgrade) and [back up the databases](/runbooks/backup-restore) first. Never remove the data volume to rerun setup.

Open <http://127.0.0.1:18450> in Chrome and [sign in as the first administrator](/runbooks/rebuild#the-first-administrator). Check **Sales overview**. In **Explore**, select **Sales**, choose revenue by category, run the query and save a report. Use this report for the delivery checks below.

## Where the data lives

Cube connects as `cube_reader` to `db:5432/warehouse` inside Compose. First startup populates the `sales` schema with sample customers, orders, order items and products from `db/init/sql/warehouse.sql`. The separate `bi_app` database holds saved content, schedules, run history and model drafts. Keep business tables out of it.

For a different dataset, load tables into a separate warehouse schema on a development copy. Give `cube_reader` schema usage and read access only to the required tables. Define internal cubes, joins and a public view with explicit row and member policies in [the semantic model](/guide/semantic-model). Test the permitted and refused cases with different accounts before release. The [in-app editor](/guide/semantic-model#edit-a-view-draft) covers the two shipped views. Adding a source or changing a policy requires a repository change.

## Test dashboard links locally

Use a disposable standalone copy with synthetic data and local Keycloak. Leave mail and AI disabled. The [dashboard link worker](/decisions/0079-dashboard-deliveries) needs only the existing worker and delivery overlays.

```sh
docker compose -f docker-compose.yml -f docker-compose.worker.yml \
  -f docker-compose.deliveries.yml up -d --build --wait
```

Sign in as a reader, open a published dashboard, set a date range and [schedule the view](/guide/jobs#schedule-a-dashboard). Choose **Run now**. Check the manual result and open the Inbox link. Confirm the range and the reader's tile access. A second account must have no such link. Remove the schedule and check that the previous Inbox item is unavailable. Recreate the copy without the two overlays when finished.

## Enable daily report alerts

Use a fresh standalone development copy with synthetic data, local Keycloak and a [report that qualifies](/guide/report-alerts#which-reports-qualify). Confirm the report includes all expected periods before testing. Keep mail and AI off. Apply the worker and delivery overlays before the alert overlay. This last overlay gives the worker the Cube signing secret for queries as the alert owner. Protect the worker like the platform.

```sh
docker compose -f docker-compose.yml -f docker-compose.worker.yml \
  -f docker-compose.deliveries.yml -f docker-compose.alerts.yml \
  up -d --build --wait
```

Choose a saved report with a single number and save an **Above** rule below the current value. In **Reports → View report → Alerts → Daily check**, set a time a few minutes ahead. Check the next time, then choose **Check now**. The manual match leaves the Inbox unchanged. After the scheduled run, check for one message with the amount above the threshold. Open its report link. Inspect **Admin → Jobs** for the run status.

To disable checks, remove the test schedules after their runs finish. Recreate the platform and worker without the alerts overlay. Removing the overlay alone preserves saved schedules. They may catch up when re-enabled. The normal six-hour limit applies. Stop the worker before migrating or restoring a copy and review schedules before restarting it. Migration 0034 adds the private daily state and notice type. To return to an older build use a matching database backup, images and configuration.

## Test scheduled mail locally

Use an isolated development copy with synthetic accounts and data. Check that loopback port 18570 is free. On a shared test host this port overlaps slot 2. The local catcher displays messages to anyone who can reach its web port. Use a test account with a verified email address in the local Keycloak realm. Entering an address in the profile alone does not verify it.

```sh
docker compose -f docker-compose.yml -f docker-compose.worker.yml \
  -f docker-compose.deliveries.yml -f docker-compose.mailpit.yml \
  up -d --build --wait
```

The Mailpit overlay enables mail for the platform and the worker. It sends to `mailpit:1025` inside Compose without SMTP credentials. Open **Reports → Schedule** for the saved report, select **Email report link**, choose a time and zone, then choose **Save schedule → Run now**. Wait for a worker tick and choose **Refresh**. In Mailpit at <http://127.0.0.1:18570>, check the recipient and open the link in a signed-out browser. CubeBI should require sign-in. The message contains no report rows, attachments or AI answer. Choose **Remove schedule** to end the daily test.

To check [dashboard reminders](/decisions/0082-dashboard-reminders) on the same copy, choose **Schedule** on a published dashboard. Check that **Email an Inbox reminder** starts unchecked. Select it and save. Choose **Run now**. Verify that Mailpit shows only a sign-in link to `/#/inbox` for the subscriber's verified address, without a title, filter, attachment or result. Open the Inbox as that subscriber and check the saved controls. Remove the schedule when done.

**Keep external mail off during rehearsal.** The standalone HTTPS profile below connects sign-in and delivery to the same origin. Production certificate, browser and relay acceptance are still pending. See the [relay settings](/reference/configuration#standalone-delivery-settings).

## Test scheduled files locally

To exercise delivery without an installation, use Docker and the [development tools](/guide/workflow) from a source checkout. Build the platform, then run the isolated check.

```sh
npm --prefix platform ci
npm --prefix platform run build
./scripts/verify.sh --scheduled-copy
```

This runs the job, recovery and alert checks on disposable PostgreSQL, then delivers three messages to temporary Mailpit. The first two carry a PDF and a PNG. The third contains seven CSV files. It uses the shipped demo dashboard, a synthetic local directory account restricted to Qatar, the pinned Cube services and a networkless renderer. It checks all seven charts, compares the country return rate with PostgreSQL and checks masked margins and the audit trail. It opens no host ports and needs no installation credentials. The Python 3 CSV reader checks the actual attachments. To inspect the nine files, use `./scripts/test-dashboard-files.sh ./sample-output` with a new directory.

To try the dialog on an isolated development installation, start with the [Mailpit setup](#test-scheduled-mail-locally). Verify that the migration job completed every migration shipped with the platform before starting the matching worker. Use the same overlays on every start. The two additional overlays give the worker its own ticket socket and keep the renderer offline.

```sh
docker compose -f docker-compose.yml -f docker-compose.worker.yml \
  -f docker-compose.deliveries.yml -f docker-compose.mailpit.yml \
  -f docker-compose.renderer.yml -f docker-compose.delivery-files.yml \
  config -q
docker compose -f docker-compose.yml -f docker-compose.worker.yml \
  -f docker-compose.deliveries.yml -f docker-compose.mailpit.yml \
  -f docker-compose.renderer.yml -f docker-compose.delivery-files.yml \
  up -d --build --wait
```

Use a synthetic Explorer or higher with a verified mailbox. [Schedule a file](/guide/jobs#receive-a-dashboard-file-by-email) and choose **Run now**. Mailpit should contain one generic message for this account with one PDF, one PNG or one CSV per visible chart. Check the saved filters and restricted values. A Viewer can receive a reminder only. A changed address requires fresh approval. If the renderer is busy, check the run and mailbox before requesting another copy.

Before disabling the overlay, have subscribers save **Reminder only** or Inbox only, or remove file schedules. Remove the file overlay on the next coordinated restart. Existing file choices fail closed while the overlay is absent. Files already sent must be managed in the receiving mailbox.

## Rehearse HTTPS with local Keycloak

Run `./scripts/test-standalone-https.sh` from a source checkout with Docker Compose, OpenSSL and Python 3. It creates its own internal network, temporary certificates, PostgreSQL database and owner. It publishes no ports, creates no schedules and sends no mail. It exercises the required password change, callback, directory lookup by the app and worker, and sign-out. It omits Cube and uses curl by default.

To test the same copy in browsers, run `./scripts/test-standalone-https.sh --browsers` instead. The script adds NSS tools to a disposable test image built from the pinned Playwright renderer. Each browser creates its trust database inside the test container. Chromium, Firefox and Linux WebKit run on the internal network with temporary profiles. They trust the copy’s test issuer without changing host trust settings.

Each browser checks that the sign-in recovery screens name the HTTPS site, follows the local Keycloak sign-in, checks HSTS and the sign-in and session cookie attributes, and verifies the owner identity. A logout without the CSRF token must fail and leave the session usable. Choosing **Sign out** from the account menu must remove the session cookie, set the signed-out marker and leave the identity endpoint inaccessible. The same browser then signs in as a Viewer, signs out and signs in again. After the test removes the first-party cookies, the open tab must get a 401 for a protected report read and show the login form. Cookie removal simulates session loss. Check idle expiry separately. The script omits the separate [partitioned cookie case](/decisions/0025-sign-in-and-sessions). See the [display preference observations](standalone-v1-assessment#browser-checks-with-the-private-pilot-certificate).

For real idle expiry, select one engine per run. Each run uses its own disposable HTTPS copy and takes at least 31 minutes.

```sh
CUBEBI_TEST_IDLE_BROWSER=chromium ./scripts/test-standalone-https.sh --browsers
```

Repeat with `firefox` and `webkit`. Each engine uses a different internal network in `10.246.216.0/25`, so the three idle runs can proceed in parallel. The test signs in, verifies the account, leaves the application and waits with the browser open. After the idle interval, both the identity and reports endpoints must return 401. The browser must then reach the trusted sign-in form or complete a fresh single sign-on for the same owner. Keep the default three-engine run for account switching and explicit sign-out.

For a separate fresh test host, prepare a new private `.env` with `./scripts/init-env.sh` before starting any services. Do not apply this overlay to an existing installation. A new origin changes the issuer used for sessions and scheduled work. Neither the base installer nor the restore procedure migrates an issuer.

1. Set `CUBEBI_PUBLIC_URL` to one dedicated HTTPS origin such as `https://reports.example.test:18450`. Resolve the name to loopback on the test host. Leave `CUBEBI_ALLOWED_HOSTS` empty or use the one hostname without a port. Leave external provider settings unset.
2. Set `CUBEBI_TLS_DIR` to an absolute directory outside the checkout. Place the public chain and key in `front/cert.pem` and `front/key.pem`. The proxy runs as UID 65534. Place a separate chain and key for the DNS name `keycloak` in `keycloak/cert.pem` and `keycloak/key.pem` for UID 1000. Supply the internal issuing CA as `ca.pem` at the directory root, readable by both UIDs. Protect each key so only its service and the administrator can read it. Keep the CA signing key elsewhere. Mount no other files in those directories.
3. Validate the same overlays together before starting the test copy.

```sh
docker compose -f docker-compose.yml -f docker-compose.worker.yml \
  -f docker-compose.deliveries.yml -f docker-compose.standalone-https.yml config --quiet
```

On a clean, isolated host only, replace `config --quiet` with `up -d --build --wait`. The only published listener is HTTPS on loopback port 18450. Use a browser that trusts the front certificate. Sign in as the first administrator, check **People**, and sign out. The Keycloak admin console is not published. Realm setup still uses private HTTP inside the Compose network. Keep that network isolated. This profile has no public ingress, real mail acceptance or supported procedure for changing the issuer of existing accounts.

## Isolate a fresh HTTPS copy

Use this optional profile on a fresh test host with local Keycloak. Changing a running installation’s network can interrupt service. Keep the [HTTPS settings and private keys](#rehearse-https-with-local-keycloak) above. Check that the /28 subnets starting at `10.246.30.48` and `.64` are free for HTTPS. Report mail uses `.80` and `.96`. Directory mail uses `.112` and `.128`.

```sh
docker compose -f docker-compose.yml -f docker-compose.worker.yml \
  -f docker-compose.deliveries.yml -f docker-compose.standalone-https.yml \
  -f docker-compose.isolated.yml config --quiet
```

The [isolated networks](/guide/network-isolation) leave only the HTTPS port on loopback. Mail is off even if the environment requests it. For separately approved SMTP, append `-f docker-compose.isolated-smtp.yml` before the command and use the [relay settings](/reference/configuration#standalone-delivery-settings). Use a fully qualified DNS name with TLS on 465 or mandatory STARTTLS on 587. The worker still requires `CUBEBI_MAIL_ENABLED=true`. Do not add Mailpit. For optional AI, insert the AI overlays before the standalone HTTPS overlay. Keep the same file list when starting and managing this copy. Never drop the isolation overlay to troubleshoot a delivery failure.

If local Keycloak sends verification messages, also append `-f docker-compose.isolated-keycloak-smtp.yml`. Configure the realm separately with the **same approved hostname, port and TLS mode** as the forwarding service. The overlay leaves the realm settings unchanged. Only Keycloak maps the provider name to its private forwarder. The worker uses a different link. Neither forwarder receives credentials. Without the directory overlay, the isolated realm cannot reach an external mail server.

Once all services are running, check the profile from the installation directory. The following example expects report mail, directory mail and scheduled AI. Omit the corresponding flag for each group you left out. The check expects the standard loopback port and the standalone services only. For [an isolated upgrade rehearsal](version-upgrade#verify-the-isolated-https-profile), also check the image references, setup jobs and migration ledger.

```sh
CUBEBI_SLOT=0 ./scripts/verify-base-isolation.sh --standalone --smtp --directory-smtp --ai
CUBEBI_SLOT=0 ./scripts/verify-egress.sh
```

Also verify the host firewall and DNS policy. Check TLS against the approved relay from both mail paths. A successful handshake does not establish inbox delivery. Send test messages only with the recipient’s approval.

For a separate automated rehearsal, run `./scripts/test-standalone-https.sh --isolated` in a source checkout. It uses an ephemeral loopback port, a temporary TLS endpoint on the two internal SMTP test networks and disposable PostgreSQL. The host requests a public page. The login and worker checks use temporary identities. The test sends no email, creates no schedule and makes no model call. It omits Cube and the agent. Validate the full installation, network policy and approved relay separately.

## Enable scheduled AI on a development copy

Review [what leaves the host](/guide/ai-and-your-data) and [spending limits](/guide/ai-usage) first. Scheduled summaries can send the prompt, query results and tool exchanges to the configured provider (Anthropic by default, OpenAI or DeepSeek) even when the person is signed out. Each run can incur charges. Keep the feature off unless the data and spend are approved.

For an upgrade, follow the [staged restart](/runbooks/version-upgrade#stage-the-isolated-restart). Stop dispatch, [capture the delivery ledger](/runbooks/version-upgrade#reconcile-delivery-receipts) and back up both databases. Verify all migration checksums for the selected revision before starting its matching worker. Stopping at 0042 leaves out the dashboard reader list required by the worker (0043), the audit action required to save model drafts (0044), the model review table and audit actions (0045) and OpenAI as a saved delivery provider (0046). An older worker cannot enforce prompt conditions. Rollback requires the corresponding backups.

Existing schedules gain no reminders, summaries, attachments or additional readers during migration. Existing answers remain in the schedule until they expire. Linking new answers to their runs makes no additional model calls.

On an isolated copy with synthetic data, follow [AI setup](/guide/ai-check#development-setup) to select one provider, verify the relay and test a single request before enabling schedules. After a provider switch, each subscriber must [review and save their AI schedule again](/guide/jobs#schedule-a-report) to run it with the new provider. Use the combined command below for AI without mail.

```sh
docker compose -f docker-compose.yml -f docker-compose.worker.yml \
  -f docker-compose.deliveries.yml -f docker-compose.ai.yml \
  -f docker-compose.delivery-ai.yml up -d --build --wait
```

The delivery AI overlay sets `CUBEBI_SCHEDULED_AI=true` for the platform and worker. Only the agent receives the provider key. To test both channels, also include `-f docker-compose.mailpit.yml` before `up`. Keep using the same list of files when updating the installation.

With the same switches enabled, an Explorer, Developer or Admin can [schedule one question](/guide/jobs#schedule-a-question) from the full Chat page. Saving the schedule authorizes recurring calls to the named provider. Use the isolated worker tests for a rehearsal without provider calls.

[Private dashboard summaries](/guide/jobs#add-a-private-dashboard-summary) use these switches too. Confirm the option is off before testing a link. For an offline rehearsal, build the platform and run `scripts/test-worker.sh`. Its disposable PostgreSQL database and simulated provider exercise a manual run, the scheduled path, lost report access, expiry and removal of consent. No provider account is needed.

In **Reports → Schedule**, enter a short instruction such as “Summarize the two largest categories and flag missing data.” Save only when ready for recurring calls. Read the latest answer in the [Inbox](/guide/inbox#private-report-answers) or [schedule dialog](/guide/jobs#schedule-a-report) and verify it against the original report. For interactive workflows see [Chat](/guide/chat-history) and [slash workflows](/guide/agent-config#slash-workflows).

## Check a missing delivery

1. As the subscriber, open **Reports → Schedule** and choose **Refresh**. Check the daily time, zone, channel and last outcome. An extra run can be refused while one is pending or running, or within a minute of a recent run. Check for an existing message before retrying.
2. If **Schedule** or a channel is unavailable, end **View as**, confirm the report uses a saved Cube query and check the [overlay settings](/reference/configuration#standalone-delivery-settings). A Viewer can receive a link but cannot request an AI answer.
3. If the run stays queued, an Admin can check [Jobs](/guide/jobs#view-jobs). An operator can check the [worker heartbeat](/guide/jobs#operate-the-worker) and [request ID](/runbooks/monitoring#follow-one-request). A healthy worker started without the delivery overlay cannot dispatch these jobs.
4. For a failed run, confirm the account is enabled, the subscriber still has report access and their email is verified in local Keycloak. A confirmed disabled account [stops the schedule](/guide/jobs#schedule-a-report). Ask the subscriber to review and save it again after access returns. When both channels are selected, the AI step must succeed before email is attempted. Check [AI usage](/guide/ai-usage) and the latest private answer before repeating a possibly billable request.
5. In the local catcher, search for **Your saved CubeBI report is ready** and verify the intended address. A successful submission records acceptance by the mail server. Confirm receipt separately. The expected email contains a link. The answer stays in CubeBI.

## Stop deliveries

Remove unneeded schedules before switching off a channel. To suspend all delivery work on this installation, run `docker compose -f docker-compose.yml -f docker-compose.worker.yml stop worker`. On the base HTTP stack, recreate the platform with the base configuration to hide the enabled channels. On a standalone HTTPS copy, keep the TLS overlays and issuer unchanged, and disable mail and scheduled AI before recreating services. Stop optional services such as Mailpit and the AI agent using their respective Compose files. Stopping the worker preserves schedules. Review the [catch-up rules](/guide/jobs#operate-the-worker) before restarting.
