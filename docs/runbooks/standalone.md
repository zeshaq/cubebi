# Standalone CubeBI with local PostgreSQL

The base stack includes PostgreSQL, Cube, Keycloak and the app. You can build and share reports locally with email and AI switched off. Use a development host with [Docker Compose and OpenSSL](/guide/getting-started#prerequisites). Keep the loopback listeners private.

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

## Test scheduled mail locally

Use an isolated development copy with synthetic accounts and data. The local catcher displays messages to anyone who can reach its web port. Use a test account with a verified email address in the local Keycloak realm. Entering an address in the profile alone does not verify it.

```sh
docker compose -f docker-compose.yml -f docker-compose.worker.yml \
  -f docker-compose.deliveries.yml -f docker-compose.mailpit.yml \
  up -d --build --wait
```

The Mailpit overlay enables mail for the platform and the worker. It sends to `mailpit:1025` inside Compose without SMTP credentials. Open **Reports → Schedule** for the saved report, select **Email report link**, choose a time and zone, then choose **Save schedule → Run now**. Wait for a worker tick and choose **Refresh**. In Mailpit at <http://127.0.0.1:18570>, check the recipient and open the link in a signed-out browser. CubeBI should require sign-in. The message contains no report rows, attachments or AI answer. Choose **Remove schedule** to end the daily test.

For an approved SMTP relay, omit the Mailpit overlay and set `CUBEBI_MAIL_ENABLED=true`, `CUBEBI_SMTP_HOST`, `CUBEBI_SMTP_PORT` and `CUBEBI_SMTP_FROM` privately. Supply `CUBEBI_SMTP_USER` and `CUBEBI_SMTP_PASSWORD` together if required. Port 465 uses implicit TLS. Other relay ports require STARTTLS. External delivery needs a separate HTTPS deployment. The worker’s `CUBEBI_PUBLIC_URL` in the delivery overlay must match the platform’s public origin, with corresponding sign-in issuer and redirect settings. The sample HTTP loopback address is for local testing.

## Enable scheduled AI on a development copy

Review [what leaves the host](/guide/ai-and-your-data) and [spending limits](/guide/ai-usage) first. Scheduled summaries can send the prompt, query results and tool exchanges to Anthropic even when the person is signed out. Each run can incur charges. Keep the feature off unless the data and spend are approved.

Configure the private settings in [AI setup](/guide/ai-check#development-setup), then use the combined command below for AI without mail.

```sh
docker compose -f docker-compose.yml -f docker-compose.worker.yml \
  -f docker-compose.deliveries.yml -f docker-compose.ai.yml \
  -f docker-compose.delivery-ai.yml up -d --build --wait
```

The delivery AI overlay sets `CUBEBI_SCHEDULED_AI=true` for the platform and worker. Only the agent receives the provider key. To test both channels, also include `-f docker-compose.mailpit.yml` before `up`. Keep using the same list of files when updating the installation.

In **Reports → Schedule**, enter a short instruction such as “Summarize the two largest categories and flag missing data.” Save only when ready for daily calls. Read the latest answer in the [schedule dialog](/guide/jobs#schedule-a-report) and verify it against the original report. For interactive workflows see [Chat](/guide/chat-history) and [slash workflows](/guide/agent-config#slash-workflows).

## Stop deliveries

Remove unneeded schedules before switching off a channel. To suspend all delivery work on this installation, run `docker compose -f docker-compose.yml -f docker-compose.worker.yml stop worker`. Recreate the platform with the base configuration to hide the enabled channels. Stop optional services such as Mailpit and the AI agent using their respective Compose files. Stopping the worker preserves schedules. Review the [catch-up rules](/guide/jobs#operate-the-worker) before restarting.
