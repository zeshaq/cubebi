# ADR 0041: Content permissions

**Status:** Accepted · **Date:** 2026-12-23 · **Applies from:** epic 1.6, package 3 (task 1.6.3; the routes that grant are package 4's)

The owner answered D-1.6-a to D-1.6-e and D-1.6-k on 2026-12-22, all as recommended.

## Context

Since [ADR 0031](/decisions/0031-roles-and-permissions) a role decides which features a person may use. Within them everybody sees
every report, dashboard and folder, and every Explorer may change or delete each one. The owner of a report is recorded and not
enforced ([ADR 0039](/decisions/0039-report-object)), and folders protect nothing ([ADR 0040](/decisions/0040-folders)). Task 1.6.3 asks for
view, edit and full access for people, groups and everyone, inherited from folders, "the closest folder wins".

## Decision

### The rule

The levels are `view < edit < full`. What a person may do with a report, dashboard or folder follows from grants and owners:

- A person is matched by several principals: themselves, each of their groups, and everyone. **For each principal separately,** look
  at the object, then its folder, then each folder above. The first place that holds a grant for that principal gives its level. The person
  gets the **highest** of these levels.
- The owner of the object, or of any folder above it, has `full`. No grant lowers that.
- The role caps the result: a Viewer gets at most `view`. The stored grant stays, and applies in full once the role is raised.
- An Admin has `full` on everything, without a grant (D-1.6-e). Somebody must be able to recover content whose owner has left.
- There is no "deny" level. No match means no access.

So grants add up, and a subfolder never cuts anybody off (D-1.6-k). "The closest folder wins" holds for each principal, not for the person.
If the closest folder with any grant decided for everybody, sharing a report with one person would take it away from all others.

| # | Grants (report R lies in folder F) | Result on R |
|---|---|---|
| 1 | F: everyone `full`. Ana gives Ben `view` on R | Ben keeps `full`, and so does everybody else |
| 2 | F: sales `full`. Eve (sales) gives everyone `view` on R | Sales, Eve included, keeps `full`. All others get `view` |
| 3 | F: sales `edit`. The owner gives everyone `view` on R | Sales keeps `edit` |
| 4 | G: sales `view`. F, inside G: sales `edit` | Sales has `edit` in F and `view` in the rest of G |
| 5 | F: sales `edit`. R: sales `view` | Sales has `view` on R only: a deliberate narrowing |
| 6 | F: everyone `view`. R: Ben `full`; Ben is a Viewer | Ben has `view`, and `full` once his role is Explorer |
| 7 | "Company": everyone `view`. "Board", inside it: board `full`. R lies in "Board" | The board has `full`. **Everyone else still has `view`** |

Case 7 is the price. Private content lies at Home or under a private top-level folder, never inside an open one.

### What each request needs

| Request | Level, after the role gate |
|---|---|
| Open a report or dashboard | `view` |
| Save a report or dashboard; add, change, order or remove tiles; rename a folder; create a folder in one | `edit` |
| Add a tile | `edit` on the dashboard, `view` on the report |
| Move | `full` on the object, `edit` on the destination folder; Home needs nothing |
| Delete | `full` |

- **The role gate is unchanged and runs first.** A missing object answers as before. One without enough access answers
  `403 {"error":"Not allowed for this content"}` and names nothing. Ids are serial, so 403 against 404 tells only that an id exists.
- **The refusal is recorded** with the bounded `refused` record of [ADR 0032](/decisions/0032-audit-log). The record does not say whether the role or
  the content refused, and one can hide the other for 60 seconds. We accept that.
- **Lists hold only what the person may view.** Every report, dashboard and folder in an answer carries `access` and `everyone_access`.
- **A dashboard does not share its reports** (D-1.6-c). Its tile stays in place with `report: null`, without the report's name, id or query.
- **A visible folder or item under a hidden folder appears at the top level.** The hidden parent's id is in the answer, its name is not.
- **The text of a Semantic SQL report** is null in every answer to a role without `cube.semantic-sql`, and a full save of a stored one needs
  that permission whatever the new kind is. Before, every reader could read the SQL and an Explorer could overwrite it.
- **One module decides,** `platform/src/contentAccess.ts`. Every entry of the permission table has a class there, and a test fails for an entry
  without one.

### Whose access

- The decision uses the role and groups the request is decided with. The person's own subject counts only when no "view as" context
  is active ([ADR 0036](/decisions/0036-view-as)): a context describes a kind of person, so the admin's ownership and personal grants do not
  apply. A context with the role Admin has `full` on everything, as that role has.
- **No owner is nobody.** Ownership needs a subject and a recorded owner, both present and equal.
- The real admin stays the owner of what they create under a context, and the person of its audit records.

### Existing and new content

- **Everybody keeps the access they had** (D-1.6-a). Migration 0009 gives everyone `full` on every top-level folder and every unfiled report and
  dashboard; the rest inherits it. Closing the old content would have hidden everything without a recorded owner.
- **One consequence:** as soon as people can grant (package 4), any Explorer can give themselves `full` on open content and then remove everyone's grant.
  That is no more than today, when any Explorer can delete it. The grant is recorded, and an Admin can undo it.
- **New content is open until people can share it.** A new object at the top level gets everyone `full`. From package 4 on it is private unless the
  request says otherwise (D-1.6-b). The app says `everyone: "full"` from now on, so what it creates stays open until package 5 offers the choice.
- A new folder inside another inherits and gets no grant. `everyone` beside a `parent_id` is refused, so a folder made inside a private one is
  never opened by accident.

### A move takes nobody's access to the moved object away

Home holds no grants, and another folder holds others. So the object gets grants of its own in the move's transaction:

- for each principal that inherited a level at the old place, has no grant on the object, and would inherit less at the new place: the old level;
- for each owner of a folder above the old place who would lose `full`: a `full` grant for that person. It replaces a lower grant the object
  holds for them. It is not written when everyone keeps `full`, or when the person owns the object or a folder above the new place.

Its own grants travel with it, and what the new folder gives is added.

| # | Move | Afterwards |
|---|---|---|
| a | A dashboard without an owner, in F (everyone `full`), to Home by any Explorer | It gets its own everyone `full`. Same people, same levels |
| b | Folder S with its contents, from inside F to Home | S gets everyone `full`, the contents inherit it |
| c | Ana's report from F (sales `edit`, owner Rob) to G (marketing `view`) | Sales keeps `edit`, Rob keeps `full`, marketing gains `view`, Ana owns it |
| d | A report from F (sales `edit`) to G (sales `view`) | Sales keeps `edit` on this report |
| e | A report with its own everyone `full` into a private folder "HR" | **Still open to everyone.** Closing it is a choice of its own (package 4) |
| f | Sam's folder S from Rob's F (everyone `full`) to Home. In S: T without grants, and R with its own everyone `view` | S gets everyone `full`. Rob keeps `full` on S and T and **drops to `view` on R**. A third person keeps `view` on R |
| g | Sam's folder S from Eve's private F to Home. S holds Eve `view` | Eve's grant on S becomes `full` |
| h | Sam's folder S from Rob's private F to Home. In S: R with its own Rob `view` | S gets Rob `full`. Rob **drops to `view` on R** |

**The guarantee, exactly.** Nobody's level drops on the moved object, nor, when it is a folder, on contents that inherit from it. On contents that
hold a grant of their own, or lie in a subfolder that does, a former folder owner can drop from `full` to what the grants give (cases f and h).
Nobody else loses anything there. The content's owner or an Admin can give it back once package 4 is live.

### Order and time

- A change takes its locks in one order: the table lock on `folders` (when the body names a place, and for every change of a folder), the object's
  row, then the grants. It checks after the locks, in its own transaction. Reading the row first could deadlock with another move.
- A read loads folders, grants and objects from one snapshot, so it never shows a new version of a row under an old grant.
- A save checked just before a grant changed may still commit. The next request is refused.

### Records

`report.move`, `dashboard.move` and `folder.move` hold the ids of the old and the new folder, null for Home, in place of the plain update record. A save
that also moves writes both. `report.grant`, `dashboard.grant` and `folder.grant` hold the kind of principal, the principal, the new level and the previous
one. For a person the principal is their subject, so these records name a second person.

## Consequences

- Every content route reads the folders and their grants. They are small tables, read once per request and not once per row.
- **The query log still shows what private reports ask.** Developers read every query that was run, with its user (`query-log.read`), though not
  the report's name. Content permissions hide saved content, not queries that were run.
- **Data access does not change.** A grant decides who opens a saved definition. Its query runs as the person who opened it, under Cube's
  policies ([ADR 0030](/decisions/0030-access-policies)).
- A deleted report still loses its tiles everywhere, also on dashboards the person cannot see.
- The 409 for a folder that is not empty says that it may hold items the person cannot see.
- **A restore brings old access back,** and a dump from before migration 0009 opens everything in it. The restore runbook says so.
- The migration is one-way, as every migration.

## Alternatives considered

- **The closest folder with any grant replaces everything above it.** Private folders inside open ones would work, but one share would take a
  report away from everybody else (case 1).
- **A "deny" level.** It solves case 7 and makes every answer to "why can I not see this?" a search through all levels.
- **A move takes the destination's access only.** Simple, but content that lives on inherited access would vanish for its readers without a word. It
  comes as an explicit choice in package 4.
- **404 for content a person may not open.** It hides that an id exists, and makes a refused link look like a deleted report.
- **Row-level security in Postgres.** The platform connects as one role, and the rule needs the role and groups of the session.
