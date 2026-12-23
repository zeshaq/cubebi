# View as

For admins. "View as" lets you see CubeBI the way a person with a chosen role, chosen groups and a chosen country would, to
check what your access rules and roles really do, without a second account. You choose a **context**, not a person, so you
can also try a combination nobody has today.

## Start

1. Open the account menu (your name at the foot of the navigation) and choose **View as…**. Only admins have this entry.
2. In the panel choose the **role**; type the **groups**, one per line (up to 20), and the **country**, or leave them empty
   for no groups and no country. A name has 1 to 64 characters: letters and digits, and inside it also spaces, `.`, `_`, `:`
   and `-`. Spell groups and countries as your identity provider and your data do: CubeBI does not know which ones exist, so
   a misspelled name is accepted and simply matches nothing.
3. Choose **Start viewing as**. The page loads again. What was typed on it and not saved is lost, so save first.

When the server refuses the context, its sentence appears beside the button and your fields stay.

## While it is active

- Every page shows a banner at its top, for example "Viewing as: Viewer · no groups · country: Germany". It cannot be
  closed; it goes when you stop. When you scroll down, the banner leaves the screen but a sign with the same sentence stays:
  in the navigation, under the name CubeBI. With the navigation collapsed the sign is an eye; point at it to read the
  sentence. On a small screen it stands in the bar at the top, cut to one line. **Stop viewing as** is in the banner: scroll up.
- The navigation, the pages, the refusals and the numbers are those of the context. As a Viewer you have no Explore, and its
  address answers "Your role does not allow this".
- Reports, dashboards and folders open as they do for the context's role and groups. What is open only to you, because you made it or it was
  given to you by name, does not open. As an Admin context you see everything.
- It holds for this browser's sign-in: every tab of CubeBI in this browser follows. Your other browsers, and other people,
  see no difference.
- A tab with unsaved changes (a report in Explore that is not saved, a dashboard change that is not stored yet) is not loaded
  again by itself. It says "Your view has changed. What this page shows may be from before." and offers **Load again**, which
  drops what is not saved.
- What you save or delete while viewing as an Explorer, a Developer or an Admin is really saved or deleted, in your own name.

## Stop

Choose **Stop viewing as** in the banner. It asks first only when the page holds unsaved changes. The page loads again as
your own. To change the context, stop and start again.

A context also ends when you sign out, when your session ends (ten hours at the latest), and about a minute after you lose the
admin role. It has no time limit of its own.

## What it does not show

- **Not a person.** It does not look up anyone's groups or country; you type them. It shows nobody's browser, theme or drafts.
- **Not governed data.** "View as" is for CubeBI's own data. A request to data that is governed elsewhere will never carry a
  context and will be refused while one is active; no such request exists yet.
- **Not a page that has gone stale.** A page that is left open follows at the next thing you do: looking at the tab again, going to
  another page, or a refusal. The server applies the right context to every request all the same.
- A group whose name does not fit the form above cannot be tried.
- A content context uses its chosen role and groups. The admin’s own subject and ownership do not count; grant changes or private creation that would remove the context’s full access are refused.

## What is written down

Every start is in CubeBI's audit log with your name, the role, the groups and the country, and every end with its reason.
What you see is logged as your own queries: the query log names you, not the context. The log is kept for good, so use only names of
groups and countries in the fields. Admins read it on the page
[Audit log](/guide/audit-log): search for the action `view-as.start`. Stop viewing as a lower role first.

More: the rules and limits on the [security page](/guide/security#view-as-admins), the routes in the
[reference](/reference/configuration#view-as), the choices in [ADR 0036](/decisions/0036-view-as), and a set of users to
compare with in [Demo users](/guide/demo-users).
