import Button from '../../ui/Button.jsx';
import { recommend } from './recommend.js';
import registry from './registry.js';
import { describe } from './shape.js';

export default function Recommendation({ query, resultSet, type, onChange }) {
  if (!query || !resultSet) return null;
  let suggestion;
  try {
    suggestion = recommend({ query, shape: describe(resultSet, query), rows: resultSet.rawData(), limit: query.limit, has: registry.has });
  } catch {
    return null;
  }
  if (!suggestion?.type || !suggestion.reason || !registry.has(suggestion.type) || suggestion.type === type) return null;
  const label = registry.typeOf(suggestion.type)?.label ?? suggestion.type;
  const punctuation = /[.!?]$/.test(suggestion.reason.trim()) ? '' : '.';
  return (
    <p className="muted small">
      Suggested: {label}, because {suggestion.reason}{punctuation}{' '}
      <Button variant="link" onClick={() => onChange?.(suggestion.type)}>Use {label}</Button>
    </p>
  );
}
