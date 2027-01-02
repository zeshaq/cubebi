# Semantic model

The model lives in `cube/model/` as YAML. It is the single place where business logic is defined, and the place where
it is decided who sees which rows and which measures.

## Cubes (internal, `public: false`)

A cube describes one set of rows: where they come from, their dimensions and measures, and the joins to other cubes.
People and the app never query a cube; a query that names one is refused. The table names the members to know first; the files in `cube/model/cubes/` are the full list.

| Cube | Source | Highlights |
|---|---|---|
| `line_items` | `sales.order_items` joined to orders (order date) and products (unit cost) | `revenue` (net of discount), `units`, `line_count`, `discount_rate`; and `cost`, `gross_profit`, `gross_margin`, which the view `sales` masks ([Who sees what](#who-sees-what)) |
| `orders` | `sales.orders` | `count`, `completed_count`, `returned_count`, `return_rate`, `customers_count` |
| `customers` | `sales.customers` | segment, country, city, signup date |
| `products` | `sales.products` | name, category, brand, list price |

Joins: `line_items → orders → customers`, `line_items → products`.

## Views (what users and the app see)

A view picks members from the cubes and fixes how they are joined. It also carries the **access policies** that decide
who sees which of its rows and which measures are masked. The two view files are the full list of members:

- **`sales`** (`cube/model/views/sales.yml`): order-line grain. Measures such as `revenue`, `units` and `line_count`;
  the masked measures `cost`, `gross_profit` and `gross_margin`; the order date `ordered_at` and the `discount_rate` of
  the line; and dimensions such as `category`, `brand`, `channel`, `status`, `country`, `city` and `segment`. The
  product's name is the member `product`.
- **`orders_overview`** (`cube/model/views/orders_overview.yml`): order grain. Measures such as `count`, `return_rate`
  and `customers_count` (buying customers), by `created_at`, `channel`, `status`, `country`, `city` and `segment`.
  Nothing in it is masked.

## Data model page

Developers and Admins can open **Data model** (`#/model`) to search for a view or member by name or description.
Search for `revenue` to see matching members first. The count includes direct matches in member names,
titles and descriptions. If the view itself matches, expand **View matches** to browse its remaining members.
Use a qualified name such as `sales.revenue` to narrow the search to a specific member.
Member type and **Used in reports** apply to both groups.

Choose a member type to narrow the results. Expand a member's usage to open a saved report or a published
dashboard that includes it. You need access to both the report and the dashboard for a dashboard link to appear.

The list counts direct member references in saved Cube queries, including filters and sort fields.
It excludes Semantic SQL, unsaved queries, dashboard-only controls and unpublished changes.
An empty list means you have no matching reports in this scope.

For source tables and lineage, follow **DataMesh catalogue** if your operator has configured it.
The link opens the catalogue without sending your search term or report details. The operator can set a public
HTTPS address when building the proxy, for example:

```sh
docker compose build --build-arg VITE_DATAMESH_CATALOGUE_URL=https://catalogue.example.org/ proxy
```

Keep the build argument in your build process. Rebuilding without it removes the link. Never include credentials
or tokens in this address. Everyone who downloads the client can read it.

## Edit a view draft

On a [standalone installation](/runbooks/standalone), sign in as an Admin and leave **View as**. Open **Data model → Edit view YAML**. Select `sales` or `orders_overview` and compare the shared draft with the original view bundled in the platform image.

- Change the title or description (20 to 200 characters), remove or restore original includes in their original order, or change an allowed member alias. Keep at least one member in each join path. Avoid web addresses in descriptions and the reserved YAML values `true`, `false` and `null` as aliases. Keep join paths, prefixes, policy members, masking and access policies intact.
- Choose **Validate** to see the added and removed names. Renaming a member removes its old name. The preview checks saved JSON queries, linked alerts, published dashboards, dashboard drafts and controls. Each SQL report and the dashboards that use it are flagged for [manual review](#review-semantic-sql). The preview shows up to 101 matches per page. **101+** means more matches follow. Choose **Next** or **Previous** under **Affected content** to review the other pages. Browsing keeps unsaved edits intact. Run **Validate** again after content changes to start from the latest list. Inspect unconfirmed matches and check external consumers separately.
- Choose **Save draft** to store a shared revision in PostgreSQL. If another administrator saved first, [compare both sets of edits](#resolve-a-save-conflict) before continuing. Saving leaves the running model unchanged.
- Choose **Download saved YAML** to revalidate and export the saved revision. The download uses the bundled comments and inline include lists for the offline checks. Custom comments are discarded. Use the command shown after download to [compile the saved draft](#compile-a-downloaded-view). Review the changes against `cube/model/views/`, then follow [Changing the model](#changing-the-model). Rebuild the platform alongside Cube to keep the original view in the editor current.

### Find a validation error

If **Validate** or **Save draft** identifies a problem in your YAML, choose **Go to line** with the indicated number. The editor moves the cursor to that line and column. Correct the text and validate again. For example, if a second `title` appears under the same view, the error points to the duplicate key. Remove that entry or combine the titles.

The link disappears when you edit the text. A failed save leaves your edits in the editor and the shared revision unchanged. Some issues, including a missing required field or an oversized document, have no single location. Compare with **Original YAML** to find the difference.

### Download a Git patch

After **Save draft**, choose **Download review patch**. CubeBI revalidates the saved revision and checks that the platform still has the same original view. An unsaved change disables the download. If the view matches the original, there is nothing to download.

The patch includes the full original view and its policies. Share it only with authorized reviewers. In a checkout matching the installed image, build the platform and start Docker. For revision 7 of Sales, run

```sh
node scripts/check-model-patch.mjs "$HOME/Downloads/sales-r7.patch"
```

This command leaves Git untouched. It verifies the exact patch against the checkout, compiles the change and compares the shipped query results with [synthetic PostgreSQL data](/reference/testing#check-a-downloaded-model-view). It prints a fingerprint on success. If the original has changed, reload the editor, reconcile the YAML with the new original and save a new revision. Git alone can check the context with `git apply --check`, but that skips the model checks.

### Review and publish a model change

1. Save a change and choose **Validate**. Expand **Compare with the installed view** to see the exact patch. Choose **Submit for review**. The author and submitter cannot approve or reject this revision.
2. A different Admin opens the same view, chooses **Validate** and reviews **Change impact**. Review every page, including unconfirmed matches and SQL. Check [local and restricted examples](#check-local-certified-queries), external consumers and any required manual evaluations separately. Download the patch, run the command above and compare its fingerprint with the one in the editor.
3. Choose **Request changes** if the model needs work. Edit and save a new revision to start again. Otherwise confirm the checks and choose **Approve revision**. Confirmation is a human decision. The server cannot observe the reviewer's terminal.
4. An Admin chooses **Validate** to refresh the decision and then **Publish candidate**. Approval and publication both recheck all pages for confirmed dependencies and the shipped public examples. A known break blocks the action. A new save supersedes the review. A change to the original or exported bytes invalidates it. [Audit log](/guide/audit-log#model-draft-saves) records each decision.
5. Download the patch for the published revision. Run the displayed command with `--branch` and the full fingerprint from the editor on a clean matching checkout with a configured Git identity. The command checks the file again, scans for secrets and creates a commit on a new local `model/<view>-<fingerprint prefix>` branch. Your current branch, index and files stay in place. An existing branch is never overwritten.

Inspect the commit and compare its fingerprint with the current published candidate in CubeBI. The fingerprint identifies the bytes. Anyone with a local checkout can compute it, so use the editor and audit log to verify approval. Push the reviewed branch through your usual Git access and open a pull request. CI checks the proposed view against the merge base and repeats the scoped data comparisons. Review changes to consumers and require passing checks before merging.

Publishing records a candidate for Git review. CubeBI has no Git credentials and does not deploy it. Follow [Changing the model](#changing-the-model) under separate deployment approval. Rebuild the platform and Cube together to keep their originals in sync.

### Review earlier drafts

Open **Revision history** under the selected view. The newest 20 saves appear first. Use **Older** and **Newer** to browse the rest. The name comes from the author’s last recorded sign-in at or before the save. **Unknown author** means there was no usable name.

Choose **Review** to compare a revision with the last saved YAML loaded in your editor. Minus lines would be removed and plus lines would be added. Line numbers refer to the saved and selected revisions respectively. Large changes can use a simplified comparison. The preview shows up to 200 changed lines. Expand **Revision … YAML** for the complete text.

To bring back a different, older version, choose **Use this revision**. If you have edits, copy them first or cancel the confirmation to keep them. The replacement stays in your editor until you choose **Save draft**. Use **Validate** to check the impact first. A successful save creates a new revision and preserves every previous one. If history warns of a newer draft, choose **Validate** to review unsaved edits against it or **Reload latest** to start over.

Admins can find saves under [Audit log](/guide/audit-log#model-draft-saves). Comparing or restoring text in the editor does not publish a model.

### Resolve a save conflict

When someone else saves first, the editor keeps your unsaved YAML and stops the save. Choose **Compare with latest**. Both columns show changes since the revision you opened. Expand the newer revision to read its full text.

1. Check the proposed text under **Reviewed YAML**. For example, if you changed the title and a colleague changed the description on a separate line, the box can include both changes. If the same line changed twice or the editor cannot safely combine the lines, it starts with the newer version. Apply the edits you want to keep there.
2. Choose **Continue with reviewed YAML**. This replaces the editor text and uses the newer revision as your starting point. Choose **Validate** to check the result and then **Save draft**. Another concurrent save will trigger a fresh comparison.

If your exact text is already saved, choose **Use saved revision**. This brings your editor up to date without creating a duplicate revision.

Choosing **Validate** sends your edited YAML to the local platform for checking without saving it. **Reload latest** discards unsaved work after confirmation. If you cannot retrieve a matching view, copy your edits somewhere private before reloading.

### Review affected content

**Matched** lists removed fields found in a report or dashboard. The check covers measures, dimensions, time dimensions, segments, sort keys and filters, including nested filters and arrays of queries. A dashboard can match through a linked report, filter or field switcher in its published version or draft, including within tabs and groups. Alerts inherit the matches of their linked JSON report. They also match their own saved measure if the report has since changed. Published and draft dashboard widgets are checked even when the report link index is incomplete.

On a report, **Used in formulas** and **Used in Top N** identify the calculated fields’ inputs and ranking settings to review. For example, removing `sales.units` affects a calculation of `sales.revenue / sales.units` even if the saved query no longer selects units. The check recognizes qualified names in formulas. It cannot validate the calculation or its results.

**Unconfirmed fields** are exact names found outside recognized JSON positions. Check whether those references are meaningful. A filter value, text widget or label that happens to say `sales.city` does not by itself indicate a dependency.

Follow a report or dashboard number to open it in a new tab without losing unsaved YAML. For an alert, the link opens the underlying report. Check entries marked **Review SQL** by hand because SQL can refer to fields indirectly.

A positive **active delivery** count shows how many active schedules for that object use this installation’s sign-in provider. Paused and stopped schedules are excluded. A dashboard can have its own delivery even when none of its underlying reports are scheduled. The count says nothing about the last run or whether the recipient still has permission. The preview omits subscribers, prompts, rules and saved filter values.

### Review Semantic SQL

When a draft removes or renames a field, **Review SQL** identifies every saved SQL report. A dashboard using SQL can appear even when its other tiles are unaffected. The dashboard row links to up to five distinct SQL reports in its published tiles and nested draft. An extra count tells you how many more to check. The list of affected content also includes the individual reports across its pages.

**Possible fields** shows removed names recognized in a simple, single-view query. For example, renaming `sales.city` highlights `sales.city` for `SELECT s.city, MEASURE(revenue) FROM sales s GROUP BY s.city`. A city name inside a quoted filter value does not count. The preview reads the saved statement locally and returns only names from the removed list. It never runs SQL or displays the statement in the impact list.

Joins, subqueries, wildcards and other expressions can hide dependencies. An empty hint list does not establish that a query is safe. Open the report link in a new tab, review the fields against the draft and check the affected dashboard tiles.

### Try a query before saving

After **Validate** or **Save draft**, choose **Try a query**. Pick one measure and, optionally, a dimension under **Group by**. The choices are limited to included members available in the running view. Choose **Run preview** to request up to ten rows in UTC with your current access. The normal row policies and masking apply. With no grouping you see one aggregate when data is available.

For example, rename the `product` alias in `sales` to `item` and validate. Choose `sales.revenue` and group by `sales.item`. The table uses the draft name `sales.item` for the current `sales.product` values.

For a trend, choose a date such as `sales.ordered_at` or its new alias. **Interval** starts at **month**. You can also choose day, week, quarter or year. Run the preview to see the ten most recent periods with data, newest first. The column heading shows the draft name and interval. Changing the measure, grouping or interval clears the results until you run the preview again. Editing the YAML clears the preview until you validate again.

The preview only translates public names. It cannot test a changed calculation, compile the draft, or establish that the new files will deploy. Check that the installed model matches the bundled original before interpreting a result. Use the [separate copy checks](#compile-a-downloaded-view) to test the exported YAML.

### Check certified queries

**Validate** and **Save draft** show a separate **Certified queries** section, even when the content list has reached 101 matches. For example, renaming `sales.city` to `sales.town` leaves the shipped `revenue-by-city` example referring to `sales.city`. Restore the original member or update the example as part of the same reviewed change.

The editor checks the public examples shipped with this build across both views. It lists only affected example names and the members they would lose. This works with AI off. Examples with audience restrictions or unsupported queries need offline review. Use the [local example check](#check-local-certified-queries) for your own agent configuration. The preview does not compile the changed model or run the queries.

### Check local certified queries

Use this check before changing a view that your own certified queries depend on. It reads a downloaded draft and a complete [agent configuration directory](/guide/agent-config) on your computer. It works with AI off, without Docker or database access.

From a trusted checkout matching the draft’s original model, build the platform and agent with Node 22. For a sales draft, run

```sh
npm --prefix platform ci
npm --prefix platform run build
npm --prefix agent ci
npm --prefix agent run build
node scripts/check-draft-examples.mjs sales "$HOME/Downloads/sales.yml" "./agents"
```

Replace `./agents` with your own directory containing `config.yml`, `rules/`, `certified_queries/` and `skills/`. Keep it outside the checkout if it contains private material. For the other view use `orders_overview` and its downloaded file. You can find the command under **Check local certified queries** after a download.

The check compares the public names in the draft and the other unchanged view against every eligible example, including those with audience restrictions. For instance, renaming `sales.city` can produce `Missing sales.city (used by 1).` Review the affected examples locally. Output includes counts and removed public names. Example names, requests, conditions, filter values and unknown field names stay out of the output.

An empty set, unsupported query, unknown field, missing member or invalid input fails the check. Review any skipped examples by hand. A pass covers names only. [Compile the draft](#compile-a-downloaded-view) and check access and results on a copy before use.

### Compile a downloaded view

Check a saved view before you change any files in Git. Use a trusted checkout matching the original model, Docker and Node 22. From the repository root, build the platform once and run the command shown under **Verify the downloaded draft**. For example, to check the sales view in your Downloads folder, run

```sh
npm --prefix platform ci
npm --prefix platform run build
scripts/check-model-draft.sh sales "$HOME/Downloads/sales.yml"
```

For the other view use `orders_overview` and its downloaded file. Replace the quoted path if needed. Docker may need to fetch the pinned images on first use. The script starts its own temporary sample database, Cube and Cube Store. It leaves your running installation and the source files unchanged.

The check compiles the approved YAML and queries every renamed field as seven sample users. A reader limited to Germany must see German rows and get an empty result when Germany is excluded. A reader with access to all countries must still see rows outside Germany. A reader with no country or global access must get no rows.

It also compares the two shipped certified queries with PostgreSQL totals and checks masked cost values. For example, renaming `sales.product` to `sales.item` should print `Queried sales.item.` Renaming `sales.city` breaks the revenue-by-city example. The command reports the missing field and exits before starting the database.

A successful run covers the exported view and the [specified sample checks](/reference/testing#check-a-downloaded-model-view). Review other reports, custom examples and calculations separately.

### Review a downloaded view

1. Create a review branch from the version used for the draft. Use a [review patch](#download-a-git-patch) or replace the matching file under `cube/model/views/` with the saved YAML and inspect the diff. Check join paths, aliases, policies, masking and the full list of consumers flagged by **Validate**.
2. Run `npm ci && npm test` in `agent/` with Node 22. The [offline check](/guide/agent-config#check-a-change) reports eligible certified examples that refer to missing public names. Update affected examples on the same branch. The in-app preview cannot read the agent's configuration directory.
3. Rebuild on an isolated copy. Run the API core suite. It compiles the shipped certified files and compares their rows against the isolated warehouse across the access matrix. The current examples check revenue by city and order counts by channel. When adding an example, include an independent result check in `tests/api/certified.mjs` and the matrix. Compare any other changed results with source totals for each affected role and time zone. Confirm restricted rows are still absent and protected measures remain masked. Review alerts, controls and SQL separately. A successful name check cannot tell whether a calculation still returns the right result.
4. Have the reviewer compare the YAML diff, affected content and copy results before merging. Keep the previous revision for [recovery](/runbooks/version-upgrade). Deployment requires separate approval.

## Who sees what

Each view decides this from two things in the person's token: their groups and their country. How they get there is in
[Architecture](/guide/architecture), under "From a person to their rows". In short:

- A person with a country sees that country's rows.
- The group `all-countries` lifts that filter: its members see every row.
- A person with no country who is not in `all-countries` sees no rows. They get an empty answer, not an error.
- In `sales`, the measures `cost`, `gross_profit` and `gross_margin` are masked for everyone outside the group `finance`.
  Masked means the value comes back as null.
- `finance` lifts the masks and nothing else: its members still see only the rows of their country, unless they are in
  `all-countries` too.

The role (Viewer, Explorer, Developer, Admin) plays no part here. The full table is in the reference, under
[Access policies of the views](/reference/configuration#access-policies-of-the-views); the reasons are in
[ADR 0030](/decisions/0030-access-policies).

## Pre-aggregation

`line_items.revenue_by_day` is a daily rollup of revenue, units, line count and cost. It is split by category,
brand, channel, status, country and segment, refreshed hourly as a single table. A new build includes all months together. In Explore, queries that
hit it show a badge with its name.

**A rollup needs `country`.** A person's row filter adds `country` to every query they send, and a rollup can answer only
queries whose members it holds. A rollup without `country` would therefore serve only people in the group
`all-countries`, who have no row filter. For everyone else Cube would read Postgres instead.

## Adding a measure or dimension

These steps were read from the model and the tests. They have not been run as a whole.

1. Define the member in its cube, in `cube/model/cubes/`, with a `title` where the name is not clear and a `description`.
2. Add it to the view's `includes`, in `cube/model/views/`. **From then on everyone who may query the view sees it.** The
   policies that mask grant every member they do not exclude, so a new member is open unless you close it.
3. Ask: does it hold cost or margin, or anything else that not everyone may see, or could someone work that out from it?
   Cost per unit does; so does revenue minus profit. If the answer is yes, or you are not sure, the member is sensitive:
   follow the part for it below before you go on.
4. Build a ratio from additive measures, as `gross_margin` is built from `revenue` and `cost`. Put the additive measures
   in a rollup, never the ratio.
5. Read [Rules for both](#rules-for-both), then prove the change as [Changing the model](#changing-the-model) says.

**A sensitive measure** is masked in the same change that adds it to the view. The masks hide it from everyone outside
`finance`; a measure that `finance` may not see either needs a plan of its own.

The list below is for `sales`, whose policies already mask. In a view where no policy masks (today `orders_overview`),
first replace all of the view's policies with those of `cube/model/views/sales.yml` and give the measure its own cases, as
steps 3 and 4 of [Adding a view](#adding-a-view) say. There the two `MASKED` lists stay as they are: they are for `sales`
only. The last point, the table in the reference, applies to every view.

- Add it to `member_level.excludes` **and** to `member_masking.includes` of **every** policy of the view that masks. The
  last one, which gives no rows, is one of them.
- Add it to both lists named `MASKED`: in `tests/api/access-lib.mjs` and in `scripts/verify.sh`. Add its expected values
  too, beside the list in `scripts/verify.sh`, in `tests/api/access-matrix.mjs`, and in the queries of
  `scripts/test-api.sh` that read the true values from the database. The results the matrix pins for aggregates of a
  masked measure depend on its type: take them from what a copy answers for the new measure, not from another measure,
  and never pin a value for someone who must not see it.
- Add it to the table under
  [Access policies of the views](/reference/configuration#access-policies-of-the-views) in the reference.

**A sensitive dimension** is not added this way. The masks, both `MASKED` lists and the matrix cover measures only. Such a
dimension waits for a plan at the security tier that has shown, on a copy, that it is masked for every identity.

## Adding a view

These steps were read from the model and the tests. They have not been run as a whole.

1. Create the view in `cube/model/views/`, on cubes that stay `public: false`. Give it a `title` and a `description`.
2. Give it the member `country`. The policies filter on it. A view that cannot have it needs a decision and a decision
   record (ADR) first.
3. Copy the access policies of an existing view: of `cube/model/views/orders_overview.yml` when nothing in the new view
   is sensitive, of `cube/model/views/sales.yml` when something is. Copy **all** of them, the last one included: it is the
   one that gives no rows to a person with no country (it fails closed). Leave the long conditions exactly as they are.
   They are written so that a token with missing or odd claims matches only that last policy, instead of causing an error
   in every view.
4. When you copied `sales.yml`, replace the measures in `member_level.excludes` and `member_masking.includes` with the
   sensitive measures of the new view, the same ones in every policy that masks. They need their own cases in
   `scripts/verify.sh` and `tests/api/access-matrix.mjs`: the two `MASKED` lists cover the view `sales` only.
5. Change what names the views today:
   - the check "model exposes exactly the two public views" in `scripts/verify.sh`;
   - the authorisation test matrix, `tests/api/access-matrix.mjs`;
   - the browser check of the Data model page, `tests/ui/pages/model.mjs`;
   - the table under [Access policies of the views](/reference/configuration#access-policies-of-the-views) in the
     reference.
6. Read [Rules for both](#rules-for-both), then prove the change as [Changing the model](#changing-the-model) says.

## Rules for both

**The security page.** [Security](/guide/security) names the two views, and it cites lines of the model files by number.
`tests/web/security-refs.json` holds the same numbers with the text each line must have. A line added above a policy, or a
changed `excludes` list, makes `tests/web/security-refs.test.mjs` fail until the page and that file are corrected
together. It also expects `public: false` on the third line of every cube file.

**Rules that must not be broken** (from [What must never change](/guide/security#what-must-never-change)):

- Every view carries its own access policies.
- A group that a policy names has a name that no other group in the directory has. Group names reach Cube without their
  path, so a second group of the same name would get the same rights.
- A row filter does not name a member that is masked for the same person. Whoever needs that first revisits the rule for
  join conditions in the query hook (`queryRewrite` in `cube/cube.js`).
- No policy and no model file reads the person's role, and neither do `queryRewrite` and `contextToGroups` in
  `cube/cube.js`. Rows and masks follow groups and country only.
- `checkAuth` is not defined in `cube/cube.js`. Such a hook replaces Cube's own check of the token.

**What catches a mistake.** The check `access, rule 6` in `scripts/verify.sh` asks every view that Cube lists as a person
with no group and no country, and fails when it gets a value or an error back. So a view without policies does not pass.

**What does not catch a mistake.** The checks miss at least these, so look for them yourself:

- a sensitive member that was added to a view, `sales` included, and never masked: the checks know only the measures on
  the `MASKED` lists, so nothing notices one that is in no policy's masks and on no list;
- a policy that is too wide for people who do have a group or a country;
- a sensitive measure shown unmasked in any view other than `sales`, because both `MASKED` lists cover that view only.
  Such a view gets its masking policies and its own cases in both files in the same change.

**The review.** A change to a view's policies or masks is a change of permissions. It is reviewed at the
[security tier](/guide/workflow#independent-review-gates).

## Changing the model

Cube does not read the YAML from the working tree. The model and `cube/cube.js` are built into the image
`cubebi-cube:local` ([ADR 0024](/decisions/0024-cube-configuration-in-an-image)), and Cube compiles the model when it
starts. It does not watch model files. (File watching exists only in development mode, which disables authentication and
is never used here.)

1. **Edit the YAML.** Write a `description` on views and members: the app shows it, and future AI features will depend
   on it.
2. **Do not rename or remove a member without looking for its users.** A saved report stores the names of the members it
   queries, and nothing rewrites them: after a rename, those reports fail. Access policies, rollups and tests name
   members too.
3. **Prove it on a copy.** `./scripts/rehearse-rebuild.sh --worktree` builds a separate copy of the whole stack from your
   working tree, runs `scripts/verify.sh`, the API tests and the browser checks on it, among others, and removes it. `TMPDIR` must name a
   scratch folder outside the repository; the
   [workflow](/guide/workflow) says which, and when `CUBEBI_SLOT` is needed.
4. **Deploy it.** `docker compose up -d --build` rebuilds the image and recreates both Cube containers. No separate
   restart is needed.
