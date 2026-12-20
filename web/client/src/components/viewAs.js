// "View as" for admins, the client's pure parts (plan 1.4 package 9, task 1.4.6; ADR 0036): what the panel sends, what the
// banner says, who sees the entry, whose page asks GET /api/me again, and what a changed answer does to an open page. No
// imports, so that Node's test runner reads it as it is (tests/web/view-as.test.mjs).
//
// The server decides everything: who may start a context, which names it takes (the panel's hints state the form, nothing
// here checks it) and what every request is answered with. What is here only decides what the page shows. Every function
// reads `realRole` and `viewAs` of GET /api/me, never `role` or `permissions`: those are the context's while one is
// active, and an admin who views as a Viewer must still see the banner and its stop.

const strings = {
  banner: (role, groups, country) => `Viewing as: ${role} · ${groups} · ${country}`,
  roles: { viewer: 'Viewer', explorer: 'Explorer', developer: 'Developer', admin: 'Admin' },
  groups: (names) => `groups: ${names.join(', ')}`,
  noGroups: 'no groups',
  country: (name) => `country: ${name}`,
  noCountry: 'no country',
};

/** The four roles in the order the panel offers them, Viewer first. */
export const ROLES = ['viewer', 'explorer', 'developer', 'admin'].map((id) => ({ id, label: strings.roles[id] }));

/** A page that loaded again less than this long ago is not loaded again by the client's own decision. */
export const HOLD_MS = 10_000;

/**
 * The body of POST /api/admin/view-as from the panel's fields: the groups typed one per line, trimmed, empty lines dropped;
 * an empty country is null. Names the server would refuse are sent as typed: its refusal is what the panel shows.
 */
export function contextBody({ role, groups, country }) {
  const name = String(country ?? '').trim();
  return {
    role,
    groups: String(groups ?? '').split(/\r\n|\r|\n/).map((line) => line.trim()).filter(Boolean),
    country: name || null,
  };
}

/**
 * The sentence of the banner and of the open rail for an answer of GET /api/me: its context, with "no groups" and "no
 * country" spelled out; '' when none is active (no banner, no line).
 */
export function contextSentence(me) {
  const viewAs = me?.viewAs;
  if (!viewAs) return '';
  const role = Object.hasOwn(strings.roles, viewAs.role) ? strings.roles[viewAs.role] : String(viewAs.role);
  const groups = viewAs.groups?.length ? strings.groups(viewAs.groups) : strings.noGroups;
  return strings.banner(role, groups, viewAs.country ? strings.country(viewAs.country) : strings.noCountry);
}

/** Whether the account menu offers "View as…": the person's own role is admin and no context is active. */
export function offersViewAs(me) {
  return me?.realRole === 'admin' && !me.viewAs;
}

/** Whether a page with this answer asks GET /api/me again on what the person does: an admin's, and any with a context. */
export function asksAgain(me) {
  return me?.realRole === 'admin' || Boolean(me?.viewAs);
}

const drawnWith = (me) => JSON.stringify([
  me.sub, me.role, me.realRole, me.viewAs ? [me.viewAs.role, me.viewAs.groups, me.viewAs.country] : null,
]);

/** Whether two answers of GET /api/me differ in what a page is drawn with: the subject, both roles, the context. */
export function differs(a, b) {
  return drawnWith(a) !== drawnWith(b);
}

/**
 * Whether a reload the client decides by itself is held back, and for how long: null when it is not; else `{ wait }`, the
 * milliseconds until the time alone no longer holds it (0 when only the unsaved changes do). `last` is when this tab last
 * loaded again (null when no time is kept). A `last` after `now` (the clock was set back) is no time to count from.
 */
export function reloadHeld({ now, last, unsaved }) {
  const passed = typeof last === 'number' ? now - last : Infinity;
  const wait = passed >= 0 && passed < HOLD_MS ? HOLD_MS - passed : 0;
  return wait > 0 || unsaved ? { wait } : null;
}

/**
 * What an open page does with the latest answer: 'none' when it is the one the page was drawn with (also when a hold's time
 * is over and the answer came back to it), 'load' (the page loads again), or 'hold' (a notice; `wait` as above).
 */
export function pageStep({ drawn, latest, now, last, unsaved }) {
  if (!differs(drawn, latest)) return { step: 'none', wait: 0 };
  const held = reloadHeld({ now, last, unsaved });
  return held ? { step: 'hold', wait: held.wait } : { step: 'load', wait: 0 };
}
