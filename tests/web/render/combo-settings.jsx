import ComboSettings from '../../../web/client/src/components/charts/settings/combo.jsx';

const settings = (measures, lines) => (
  <ComboSettings shape={{ measures, measureMeta: () => ({}) }} options={{ combo: { lines } }} />
);
const three = ['Orders', 'Completed', 'Returned'];
export default [
  { name: 'last measure defaults to a line', element: settings(three),
    expect: { texts: three, checked: ['Column', 'Column', 'Line'], disabled: ['Column'] } },
  { name: 'stored lines keep the last column', element: settings(three, ['Orders', 'Completed']),
    expect: { checked: ['Line', 'Line', 'Column'], disabled: ['Line'] } },
  { name: 'two measures can swap in one action', element: settings(three.slice(0, 2)),
    expect: { labels: ['Swap column and line'], checked: ['Column', 'Line'], disabled: ['Line', 'Column'] } },
];
