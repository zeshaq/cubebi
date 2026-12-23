import { useEffect, useState } from 'react';
import { pageLinkQuery, linkIndex } from './cellLinks.js';
import { externalLinksOf } from '../interaction/linkQuery.js';
import { readOutsideLink } from './outsideLink.js';

// Link lookups run separately from the report so adding a hidden member
// never splits a row or changes a measure. Only resolve the current page.
export function useCellExtras(model, looks, start, disabled) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (disabled) return;
    const fields = model.rowFields.filter(field =>
      ['string', 'number'].includes(field.type) && looks.get(field.key)?.show !== 'text');
    if (!fields.length) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      const { currentMe, loadMeta, cubeApi } = await import('../../api.js');
      const hosts = currentMe()?.linkHosts;
      if (signal.aborted || !Array.isArray(hosts) || !hosts.length) return;
      const links = new Map();
      const commit = () => {
        if (!signal.aborted) setResult({ model, start, hosts, links: new Map(links) });
      };
      commit();
      const cubes = await loadMeta();
      const rows = model.rows.slice(start, start + model.options.pageSize);
      const { newRequestId } = await import('../useCubeQuery.js');
      for (const field of fields) {
        if (signal.aborted) return;
        const cube = cubes.find(c => c.name === field.member.split('.')[0]);
        const dimension = cube?.dimensions?.find(d => d.name === field.member);
        if (!dimension) continue;
        const choices = externalLinksOf(dimension, cube);
        const link = choices.find(c => c.primary) || choices[0];
        if (!link) continue;
        const query = pageLinkQuery(field.member, link.hidden, rows.map(row => row.source[field.key]));
        if (!query) continue;
        query.filters[0].values = query.filters[0].values.map(String);
        try {
          const answer = await cubeApi.load(query, { signal, baseRequestId: newRequestId() });
          const data = answer.rawData();
          if (data.length >= query.limit) continue; // an unseen row might have another address
          const index = linkIndex(data, field.member, link.hidden);
          links.set(field.key, index);
          commit();
        } catch { /* Keep text when a link cannot be resolved. */ }
      }
    }
    load().catch(() => {});
    return () => controller.abort();
  }, [model, looks, start, disabled]);
  return !disabled && result?.model === model && result.start === start ? result : null;
}

export function cellHref(extras, field, value, kind) {
  if (!extras || value == null) return null;
  const index = extras.links.get(field.key);
  const target = index ? index.get(value) : kind !== 'text' ? value : null;
  return readOutsideLink(target, extras.hosts);
}
