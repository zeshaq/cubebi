import { isPart } from './filters.js';

// A link declared on a dimension is computed in Cube as a separate, synthetic
// field. View aliases can keep the original name on that field.
function declared(dimension, view) {
  if (!view?.name || !Array.isArray(dimension?.links) || typeof dimension.name !== 'string' || !dimension.name.startsWith(view.name + '.') ||
      dimension.public === false || dimension.isVisible === false || dimension.synthetic) return [];
  const candidates = view.syntheticDimensions || view.dimensions;
  if (!Array.isArray(candidates)) return [];
  const fields = new Set(candidates
    .filter(d => d?.synthetic && d.public !== false).map(d => d.name));
  const prefixes = [dimension.name];
  if (typeof dimension.aliasMember === 'string') prefixes.push(view.name + '.' + dimension.aliasMember.split('.').at(-1));
  return dimension.links.flatMap(link => {
    if (!link?.name || typeof link.name !== 'string') return [];
    const hidden = prefixes.map(base => base + '___link_' + link.name + '_url').find(name => fields.has(name));
    return hidden ? [{ ...link, label: typeof link.label === 'string' && link.label || link.name, member: dimension.name, hidden }] : [];
  });
}

export const externalLinksOf = (dimension, view) => declared(dimension, view)
  .filter(link => !Object.hasOwn(link, 'dashboard'))
  .map(({ label, hidden, primary }) => ({ label, hidden, primary: primary === true }));

export const linksOf = (dimension, view) => declared(dimension, view)
  .filter(link => typeof link.dashboard === 'string' && link.dashboard)
  .map(({ dashboard, label, member, hidden }) => ({ dashboard, label, member, hidden }));

export function linkQuery(mark, link) {
  if (mark?.copyOnly || !Array.isArray(mark?.parts) || !link?.member || !link.hidden) return null;
  const part = mark.parts.find(p => p?.member === link.member);
  if (!part || part.value == null || part.grain) return null;
  const filter = isPart(part);
  return filter ? { dimensions: [link.hidden], filters: [filter], limit: 2 } : null;
}
