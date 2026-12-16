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
