const strings = { label: 'Table' };

// Also what an unknown type is shown as (registryRules.js): a table takes every query, so it has no problem to name.
export default {
  id: 'table',
  label: strings.label,
  order: 10,
  uses: [],
  problem: () => null,
  view: 'Table',
};
