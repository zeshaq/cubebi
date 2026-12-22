// The chart types of this build: Vite finds the files, so a new type is a new file and nothing is registered by hand
// (docs/reference/charts/index.md). import.meta.glob exists in Vite only; the rules and their tests are in registryRules.js.
import DataTable from '../DataTable.jsx';
import { buildRegistry } from './registryRules.js';

const registry = buildRegistry(
  import.meta.glob('./types/*.js', { eager: true, import: 'default' }),
  import.meta.glob('./settings/*.jsx', { eager: true, import: 'default' }),
  // The table is a component of its own, which the pages use too.
  { ...import.meta.glob('./views/*.jsx', { eager: true, import: 'default' }), 'Table.jsx': DataTable },
);

export const { types, has, typeOf, settingsOf } = registry;
export default registry;
