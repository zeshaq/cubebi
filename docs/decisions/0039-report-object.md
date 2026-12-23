# ADR 0039: The report object

**Status:** Accepted · **Date:** 2026-12-21 · **Applies from:** epic 1.6, package 1 (task 1.6.1)

**Later (2026-12-23):** since task 1.6.3 ([ADR 0041](/decisions/0041-content-permissions)) the owner has full access and others what they
were granted; a report without an owner belongs to nobody. The text of a Semantic SQL report is null for a role without
`cube.semantic-sql`, and saving over one needs that permission too.

## Context

What a person saved was a chart: a name, a Cube query and a chart type. Folders, permissions, sharing (tasks 1.6.2 to
1.6.5), the dashboard schema (2.1.1) and later features all need one central object that knows who made it, how its query is
written and how often it changed. The roadmap calls it the report, and its query may be a Cube query in JSON or Semantic SQL.

Semantic SQL is a Developer's ([ADR 0031](/decisions/0031-roles-and-permissions), D-1.5-f), because `cubesql` can show the
generated SQL. A report that holds such a query must not become a way around that.

## Decision

- **`charts` becomes `reports`, by one rename in place** (migration `0007_reports.sql`): the table, its id sequence and its
  keys. Every row keeps its id, and the sequence keeps its value, so no id is ever issued again. `dashboard_items.chart_id`
  becomes `report_id`.
- **A report gains three columns.**
  - `query_kind`: `json` or `sql`. For `sql` the query is `{"sql": "…"}`, exactly that key, at most 8192 characters. An
    update must name the kind, so that an old client cannot turn one kind into the other.
  - `owner_sub`: the subject of the person who created it, without the issuer; under "view as" the admin's own. Recorded,
    not enforced: until task 1.6.3 every holder of `content.write` may change or delete every report. `GET` returns it, with
    the rest of the row, to every holder of `content.read`: an opaque identifier, no name or address.
  - `version`: 1, and one more at every update. Nothing compares it yet, and no earlier version is kept.
- **Saving and running an `sql` report need `cube.semantic-sql`** (Developer). Running goes through `cubesql`, which the
  gate already guards. Saving is decided in the route, since the gate runs before the body is read: with the effective
  role, so a view-as context is refused as its role would be, before anything is written, with the gate's own 403 and a
  `refused` record that names `POST /api/reports` or `PUT /api/reports/:id`. It is the only permission decided from a body.
- **A lower role sees "Your role does not allow this"** on the report's page and on a dashboard's tile. It is a state, not
  an error, and the client asks Cube nothing.
- **An `sql` report is shown as a table and is not edited in Explore,** whose save would replace the SQL by a JSON query. A
  dashboard's date range does not reach it: there is no safe place in a SQL text to put one.
- **No alias.** `/api/charts`, `#/charts` and `#/chart/<id>` are gone. The client is the only caller, and it moved in the
  same change.
- **The audit log keeps its `chart.*` records.** New changes write `report.create`, `report.update` and `report.delete` with
  the object type `report`; the old actions stay in the checks and in the search, and nothing writes them.

## Consequences

- The later content tasks have an object with an owner to build on, and every report made from now on has one. Reports from
  before 0007 have none; 1.6.3 decides what that means.
- The migration is one-way: an earlier version refuses a database that holds 0007, so the way back is the backup taken
  before the deploy. The restore runbook accepts dumps from before and after it.
- A tab opened before the deploy, and a bookmark of `#/charts` or `#/chart/<id>`, stop working. The old addresses open the
  dashboards.
- An Explorer cannot edit an `sql` report, but may delete it, or overwrite it through the API with a `json` query: that
  needs only `content.write`, until 1.6.3.
- Semantic SQL reports are made through the API only, until a page to write them exists (task 2.7.3).

## Alternatives considered

- **A new table beside `charts`, with a copy.** Two sources of truth during the change, new ids or a hand-set sequence, and
  nothing gained: no reader of the old table remains.
- **Aliases for the old paths.** More entries in the permission table to guard and later remove, for no known caller.
- **`content.write` alone to save Semantic SQL.** An Explorer could then store a text that a Developer runs under their own,
  wider access, and that the Explorer may not run.
- **A second route for `sql` reports,** so that the gate could decide. Two routes for one object, and an update that changes
  the kind would belong to both.
