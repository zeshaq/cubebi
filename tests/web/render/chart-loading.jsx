import EChart from '../../../web/client/src/components/charts/EChart.jsx';

const chart = (status) => <EChart name="Revenue" height={220} library={{ snapshot: () => ({ status }) }} />;

export default [
  { name: 'loading keeps the name and announces progress', element: chart('loading'), expect: { roles: { img: 1, status: 1 }, labels: ['Revenue'], texts: ['Loading…'] } },
  { name: 'a slow download keeps the name', element: chart('slow'), expect: { roles: { img: 1, status: 1 }, labels: ['Revenue'], texts: ['The chart is taking long to load.'] } },
  { name: 'a failed download leaves an accessible reload button', element: chart('failed'), expect: { roles: { img: 0, alert: 1, button: 1 }, labels: ['Load again'], texts: ['Save your work first'] } },
];
