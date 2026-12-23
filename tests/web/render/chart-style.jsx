import SeriesSettings from '../../../web/client/src/components/charts/SeriesSettings.jsx';
import ChartStyle from '../../../web/client/src/components/charts/ChartStyle.jsx';

const props = {
  query: { dimensions: ['sales.country'], measures: ['sales.units'] },
  resultSet: {
    annotation: () => ({ measures: { 'sales.units': { shortTitle: 'Units' } } }),
    seriesNames: () => [{ key: 'sales.units', yValues: ['sales.units'] }],
  },
  options: { labels: 'none', stack: 'percent' },
  onChange() {},
};

export default [
  { name: 'series controls without saved options', element: <SeriesSettings series={[{ name: 'Units', yValues: ['sales.units'] }]} />, expect: { texts: ['Name for Units'] } },
  { name: 'stacked controls', element: <ChartStyle {...props} type="stacked" />, expect: { texts: ['Data labels', 'Series names and order', 'Stacking', 'Reset chart style'] } },
  { name: 'line leaves out stacking', element: <ChartStyle {...props} type="line" />, expect: { texts: ['Data labels'], noTexts: ['Stacking'] } },
  { name: 'table has its own controls', element: <ChartStyle {...props} type="table" />, expect: { noTexts: ['Data labels', 'Stacking'] } },
];
