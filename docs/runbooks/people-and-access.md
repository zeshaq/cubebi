# People and access

Open **People** or **Groups** as a CubeBI Admin to inspect a record. **Change in Keycloak** opens the administrator console in another tab. Sign in with the Keycloak administrator account and select the **cubebi** realm. A CubeBI Admin role alone cannot change the directory.

## What decides what

Three things decide access, independently:

- **Role** — which features a person can use.
- **Country and two groups** — which rows a person sees, and whether cost and margin are shown.
- **Sharing** — which reports, dashboards and folders a person can open.

A role never adds rows (ADR 0031), and sharing never does either.

| In Keycloak | Effect in CubeBI |
|---|---|
| Realm role `viewer`, `explorer`, `developer`, `admin` | The features of that role; the highest one counts; without a role the person is a Viewer. An Admin also opens all content |
| User attribute `country`, spelled as in the data | Only that country's rows |
| Group `all-countries` | Every country's rows |
| Group `finance` | True cost, gross profit and margin; adds no rows |
| Neither `country` nor `all-countries` | Empty answers |
| Any other group | Can receive content by name. Check any roles and attributes assigned to the group |

See the permission matrix at [/reference/configuration#roles-and-permissions](/reference/configuration#roles-and-permissions) and [data access policies](/decisions/0030-access-policies).

Sharing limits to keep in mind when working the console (see [sharing](/guide/getting-started#sharing)):

- A group name with accents, a slash, or more than 64 characters cannot be shared with.
- Same-named subgroups are one group for sharing.
- After a user name is given to a new person, look-up finds the former holder until the new person has signed in once.

## Add a person

1. In **Users → Add user**, create a record with user name, e-mail, and first and last names.
2. Under **Credentials → Set password**, set a temporary password, and have the person replace it at first sign-in.
3. Under **Details**, set `country` exactly as it appears in the data. For worldwide access, use **Groups → Join group** to add `all-countries`. Add `finance` separately if the person should see cost and margin.
4. Under **Role mapping → Assign role**, filter by realm roles and choose one of `viewer`, `explorer`, `developer`, or `admin`.
5. Check the result (see “Check the result” below).

## Take access away

**Nothing here acts at once.** A change arrives at the person's next session check, up to about 70 seconds later, and menus follow when the page is loaded again. Allow for that before concluding a change failed.

- **A role:** remove the realm role. The person keeps their rows and shared content, but loses the role's features.
- **A country:** remove or change the `country` attribute. Row access follows the new value, subject to the delay above.
- **A group:** remove the group membership. `all-countries` and `finance` effects end; content shared with the group is unaffected for other members.
- **Disable:** prefer disabling to deleting. The person is kept, with their content and shares intact, but access is withdrawn.
- **Delete:** use only when the person must go. A deleted person's content stays: what was shared stays shared, and what was private opens for Admins only. Re-adding the same user name creates a new person, without the old person's content or shares.

## Groups

Keep exactly one `finance` group and one `all-countries` group, both at the top level. The token carries only a group's name, so a nested group of the same name gives the same access — do not create duplicates under other groups.

For a sharing group, use **Groups → Create group**, save the name and join people from the **Members** tab. Review **Role mapping** before adding members. Any realm role assigned here extends to members. Set country directly on each person. If group attributes may affect the result, the directory can show an uncertain country. Check actual access before relying on it.

Renaming a group loses what was shared with it under the old name, and a later group created with the old name gets that sharing.

## A new attribute or a group with a new meaning for data

Do not try this in the console. A new attribute, or a group that should change which rows or figures a person sees, needs a planned change: a realm script (profile and mapper), the platform's claim, a Cube policy, and its tests. An ordinary group created only so content can be shared with it by name needs none of that.

## Check the result

1. Open the People page and confirm the person's role, groups and country.
2. Use **View as** with the same role, groups and country. View as takes values, not a person, so enter exactly what the person has in Keycloak.

## What is recorded

Keycloak's admin events record changes made in the console. They do not say which real person held the shared administrator account, nor what the change did to rows, features or content in CubeBI — confirm that with the checks above. Events show the shared account `admin` (ADR 0032).

## Another identity provider or a federated directory

If people come from another identity provider or a federated directory, do the work there instead of in Keycloak: create, change and remove users, groups and roles in that provider or directory, and let CubeBI read what it receives from it. See [external identity providers](/decisions/0035-identity-provider-settings) and [directory federation](/runbooks/directory-federation).
