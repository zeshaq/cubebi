// Accessibility helpers of the interface parts (plan 2.0 package 1). Plain JavaScript with no imports, so that Node's
// test runner loads it as it is (tests/web/a11y.test.mjs).

const strings = {
  missing:
    'An icon-only button needs an accessible name: pass `label`, a fixed string from the calling module\'s strings object.',
};

/**
 * The accessible name of an icon-only control, from its props: `label`, else `aria-label`, trimmed. Throws when there is
 * none, in every build (no development-only check): a button with no name is a defect a person using a screen reader
 * cannot work around. The throw is safe only because every label is a fixed string from the calling module's `strings`
 * object (rule R4 of the plan), never a value from the server, so a page cannot fail on data.
 */
export function requireLabel(props) {
  for (const key of ['label', 'aria-label']) {
    const value = props?.[key];
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  throw new TypeError(strings.missing);
}

/**
 * The accessible name of a menu's trigger button. A trigger that shows visible text (a non-empty string or a number, such
 * as the account menu's user name) is named by that text, and `triggerLabel`, if given, is returned for aria-label. Any
 * other trigger (an icon, an element, nothing) is icon-only, and its name goes through requireLabel: it throws, in every
 * build, when `triggerLabel` is missing. Fails closed: whatever is not plain visible text needs a fixed label.
 */
export function menuTriggerName(trigger, triggerLabel) {
  const text = (typeof trigger === 'string' && trigger.trim() !== '') || typeof trigger === 'number';
  if (!text) return requireLabel({ label: triggerLabel });
  return typeof triggerLabel === 'string' && triggerLabel.trim() !== '' ? triggerLabel.trim() : undefined;
}
