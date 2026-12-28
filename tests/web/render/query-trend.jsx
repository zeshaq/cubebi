import QueryTrend from '../../../web/client/src/components/QueryTrend.jsx';

const trend = (n) => <QueryTrend hours={168} series={Array.from({ length: n }, (_, i) => ({
  at: Date.UTC(2026, 11, i + 1), total: 2, errors: 0,
}))} />;

export default [
  { name: 'one retained day labels one date', element: trend(1),
    expect: { roles: { button: 1 }, texts: ['12-01 Peak'], noTexts: ['12-01 12-01'] } },
  { name: 'two retained days label distinct dates', element: trend(2),
    expect: { roles: { button: 2 }, texts: ['12-01 12-02 Peak'], noTexts: ['12-02 12-02'] } },
  { name: 'one week keeps three labels', element: trend(7),
    expect: { roles: { button: 7 }, texts: ['12-01 12-04 12-07 Peak'] } },
];
