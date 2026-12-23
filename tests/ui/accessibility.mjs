// Accessibility checks over Chromium's accessibility tree (task 6.6.3), via page.send like driver.mjs. Failures name only
// the required role/name pairs the caller asked for and counts of unnamed controls by role: never a node's name or
// value, so page data is not dumped on failure.
import { CheckError, oneLine } from './driver.mjs';

const CONTROLS = new Set([
  'button', 'link', 'textbox', 'searchbox', 'checkbox', 'radio', 'combobox', 'listbox', 'spinbutton', 'slider',
  'switch', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'option', 'treeitem',
]);

const roleOf = (node) => String(node?.role?.value || '').toLowerCase();
const nameOf = (node) => String(node?.name?.value || '').trim();
const matches = (name, wanted) => {
  if (typeof wanted === 'string') return name === wanted.trim();
  wanted.lastIndex = 0;
  return wanted.test(name);
};

export async function assertAccessible(page, requirements = []) {
  if (typeof page?.send !== 'function') throw new CheckError('assertAccessible needs a page with send()');
  if (!Array.isArray(requirements)) throw new CheckError('assertAccessible requirements must be an array of [role, name]');
  const { nodes } = await page.send('Accessibility.getFullAXTree', {}) || {};
  if (!Array.isArray(nodes)) throw new CheckError('the accessibility tree could not be read');
  const visible = nodes.filter((node) => !node.ignored && roleOf(node));

  const missing = [];
  for (const [i, pair] of requirements.entries()) {
    if (!Array.isArray(pair) || typeof pair[0] !== 'string' || !pair[0] || !(typeof pair[1] === 'string' || pair[1] instanceof RegExp)) {
      throw new CheckError(`accessibility requirement ${i + 1} is not [role, name]`);
    }
    const [role, wanted] = pair;
    if (!visible.some((node) => roleOf(node) === role.toLowerCase() && matches(nameOf(node), wanted))) {
      missing.push(`${role}: ${typeof wanted === 'string' ? wanted : `/${wanted.source}/${wanted.flags}`}`);
    }
  }

  const unnamed = new Map();
  for (const node of visible) {
    if (CONTROLS.has(roleOf(node)) && !nameOf(node)) unnamed.set(roleOf(node), (unnamed.get(roleOf(node)) || 0) + 1);
  }

  const problems = [];
  if (missing.length) problems.push(`missing accessible ${missing.length === 1 ? 'element' : 'elements'}: ${missing.map((m) => oneLine(m, 120)).join('; ')}`);
  if (unnamed.size) problems.push(`unnamed visible ${[...unnamed].map(([role, count]) => `${count} ${role}${count === 1 ? '' : 's'}`).join(', ')}`);
  if (problems.length) throw new CheckError(`accessibility: ${problems.join('; ')}`);
}
