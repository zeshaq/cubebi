// Development tools only. The runtime agent never needs the editor index.
import { editableChart } from '../src/chart.js';
import type { Config } from '../src/config.js';

type Example = Config['certified_queries'][number];

// Use the same eligible projection as the agent. editableChart also checks
// that filter and order keys belong to the projection.
export function dependencies(item: Example) {
  if (typeof item.header.user_request !== 'string') return;
  const json = /^```json\n([\s\S]+)\n```$/.exec(item.body)?.[1];
  if (!json) return;
  const chart = editableChart(JSON.parse(json));
  if (!chart) return;
  const { measures = [], dimensions = [], timeDimensions = [] } = chart.query as {
    measures?: string[];
    dimensions?: string[];
    timeDimensions?: { dimension: string }[];
  };
  return [...new Set([...measures, ...dimensions, ...timeDimensions.map(t => t.dimension)])].sort();
}

export function publicIndex(items: Config['certified_queries']) {
  const examples: { name: string; members: string[] }[] = [];
  for (const item of items) {
    // A local administrator may not meet an example's conditions. Omit
    // even its name. The offline check still covers every audience.
    if (item.header.conditions !== undefined) continue;
    const members = dependencies(item);
    if (members?.length) examples.push({ name: item.name, members });
  }
  examples.sort((a,b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  return { examples, reviewRequired: examples.length !== items.length };
}
