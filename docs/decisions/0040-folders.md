# ADR 0040: Folders

**Status:** Accepted · **Date:** 2026-12-22 · **Applies from:** epic 1.6, package 2 (task 1.6.2)

D-1.6-f to D-1.6-i below were taken by the orchestrator on 2026-12-22, under the owner's standing approval of recommended
answers (2026-12-04, [operating model](/design/operating-model)), and reported to the owner that day.

**Later (2026-12-23):** since task 1.6.3 ([ADR 0041](/decisions/0041-content-permissions)) a folder's permissions apply to what is in it, so filing
something can now share it. A move has an audit record of its own, and the 409 says "Folder is not empty (it may hold items you
cannot see)".

## Context

Reports and dashboards stood in two flat lists. Task 1.6.2 lets people file them in folders and browse from Home. Task
1.6.3 will give folders permissions, with the closest folder deciding, so the shape chosen here has to carry that.

## Decision

- **Only an empty folder can be deleted (D-1.6-f).** A report, a dashboard or a folder in it means 409, "Folder is not
  empty". Emptying a branch takes more steps, but a delete can neither lose someone's work nor silently move it.
- **One place per object (D-1.6-g).** A folder points to its parent (`folders.parent_id`), a report or dashboard to its
  folder (`folder_id`). Null means Home, the root, which has no row. Moving a branch changes one field of one row, and
  there are no stored paths to rewrite. Reading the tree costs a traversal, and a move needs a cycle check.
- **Folders organise shared content (D-1.6-h).** The role permissions of [ADR 0031](/decisions/0031-roles-and-permissions)
  apply: every holder of `content.read` sees the whole tree, and every holder of `content.write` can reorganise it, other
  people's folders included. The creator is recorded (`owner_sub`), as for reports
  ([ADR 0039](/decisions/0039-report-object)), and not enforced. **Filing something is not sharing or hiding it.**
- **Bounded trees and names (D-1.6-i).** At most 10 levels, a folder at the root being level 1, and 200 characters (code
  points) in a name. Without a bound, one Explorer could post a chain of thousands that makes Home and the picker unusable
  for everyone and takes one delete per folder to undo.
- **Names are labels.** Two folders may have the same name, also in one place. Links use the id, and the destination picker
  shows the id of folders whose paths are equal.
- **Writers of folders queue.** Creating, renaming and moving take `LOCK TABLE public.folders IN SHARE ROW EXCLUSIVE MODE`
  as the first statement of the transaction. The next statement then sees every earlier move, walks up from the new parent
  and down the moved branch, and refuses a move into the folder's own branch or past the tenth level (409). Two opposite
  moves at once therefore end as one 200 and one 409. Reads do not wait.
- **The foreign keys decide a delete.** Deleting is one `DELETE`; the database's refusal becomes the 409. This holds also
  when something is filed in the folder at the same moment: either the filing is refused (404) or the delete (409).
- **Filing has a form of its own.** `PUT /api/reports/:id` and `PUT /api/dashboards/:id` take `folder_id` in a full save, and
  a body with exactly that one key changes the place and nothing else a person saved. It is a change like any other: the time
  of the last update moves.
  - A full save without `folder_id` keeps the place, also one changed since the page was loaded.
  - The one-key form is a change of metadata also for an `sql` report, so an Explorer may file one. Saving or running its SQL
    still needs `cube.semantic-sql`, as ADR 0039 says: any further field makes it a full save, with every check of one.
- **The audit log** gets `folder.create`, `folder.update` and `folder.delete` with the object type `folder` and an empty
  detail. Filing a report or dashboard writes `report.update` or `dashboard.update`.

## Consequences

- A folder's name can suggest privacy that does not exist. Home and the guide say so until 1.6.3.
- Unrelated edits of folders wait for each other for the few milliseconds of a transaction.
- **For 1.6.3:** once a folder decides who sees content, the audit log must tell a move from a rename, with the numeric ids
  of both places in the detail. Today both write one `folder.update`.
- **At a new major version of Postgres,** check the 409 on delete again: it rests on SQLSTATE 23503 for a delete that
  `ON DELETE RESTRICT` refuses. With another code the answer would be a 500 (nothing would be deleted).
- The migration is one-way, as every migration: the way back is the backup taken before the deploy.

## Alternatives considered

- **Delete a folder with everything in it, or move its content up.** The first loses other people's work by one click; the
  second changes places nobody asked to change, and later their permissions.
- **Paths stored in each row, or a separate table of placements.** Faster to read, but a move rewrites a whole branch, and
  two sources of truth can disagree.
- **Private folders from the start.** They need the permission rules of 1.6.3; half of them would promise protection that the
  other routes do not give.
- **A separate move endpoint.** One more route and permission entry for what `PUT` already says.
