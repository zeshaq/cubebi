// Each series combination shares one loader, even across route changes and React strict-mode remounts.
// Loading starts with the first mounted chart, never while importing the chart registry.
export function chartLibrary(load, clock = globalThis) {
  const listeners = new Set();
  let state = { status: 'loading' };
  let request;
  function update(next) {
    state = next;
    listeners.forEach((notify) => notify());
  }
  return {
    snapshot: () => state,
    subscribe(notify) {
      listeners.add(notify);
      if (!request) {
        const timer = clock.setTimeout(() => update({ status: 'slow' }), 30_000);
        request = Promise.resolve().then(load).then(
          (echarts) => update({ status: 'ready', echarts }),
          () => update({ status: 'failed' }),
        ).finally(() => clock.clearTimeout(timer));
      }
      return () => listeners.delete(notify);
    },
  };
}

// Import only the components used by the drawing. A combo has bars and
// lines, and a heatmap may include a scatter overlay to mark missing cells.
const cartesian = () => import('./runtime/cartesian.js');
const loaders = new Map([
  ['bar', cartesian],
  ['line', cartesian],
  ['pie', () => import('./runtime/pie.js')],
  ['scatter', () => import('./runtime/scatter.js')],
  ['heatmap', () => import('./runtime/heatmap.js')],
]);
const libraries = new Map();

export function libraryFor(option) {
  const series = Array.isArray(option?.series) ? option.series : [];
  const types = [...new Set(series.map(item => item.type))].sort();
  const key = types.join(',');
  if (!libraries.has(key)) {
    libraries.set(key, chartLibrary(async () => {
      const modules = new Set(types.map(type => loaders.get(type)));
      const [base] = await Promise.all([
        import('./runtime/base.js'),
        ...Array.from(modules, load => load()),
      ]);
      return base;
    }));
  }
  return libraries.get(key);
}
