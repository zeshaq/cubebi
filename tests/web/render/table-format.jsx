import DataTable from '../../../web/client/src/components/DataTable.jsx';
import TableSettings from '../../../web/client/src/components/table/TableSettings.jsx';

const props = {
  query: { measures: ['sales.net'], dimensions: ['sales.brand'] },
  resultSet: {
    annotation: () => ({
      measures: { 'sales.net': { type: 'number', shortTitle: 'Net' } },
      dimensions: { 'sales.brand': { type: 'string', shortTitle: 'Brand', format: 'link' } },
    }),
    rawData: () => [{ 'sales.brand': 'https://example.com/', 'sales.net': '-3' }],
  },
  options: { table: {
    v: 1,
    columns: [{ member: 'sales.net', show: 'bar' }],
    rules: [{ member: 'sales.net', kind: 'compare', operator: 'lt', value: 0, tone: 'bad' }],
  } },
};

export default [
  { name: 'negative cell has visible sign and no external link by default',
    element: <DataTable {...props} />, expect: { texts: ['✕', 'Net', 'Brand', 'https://example.com/'], roles: { link: 0 } } },
  { name: 'bar rendering is selected in the editor',
    element: <TableSettings {...props} />, expect: { texts: ['Columns', 'Bar', 'Plain text'] } },
];
