import { useEffect, useState } from 'react';
import SidePanel from '../../ui/SidePanel.jsx';
import Button from '../../ui/Button.jsx';
import { pickOf } from './filters.js';
import { loadMeta } from '../../api.js';
import ModelLink from './ModelLink.jsx';
import { externalLinksOf, linksOf } from './linkQuery.js';
import { safeLink } from './safeLink.js';

const displayValue = (value) => (value === null || value === undefined ? '∅' : value === '' ? '(empty)' : String(value));

function ModelLinks({ mark, onClose }) {
  const [meta, setMeta] = useState(null);
  useEffect(() => {
    let live = true;
    loadMeta().then(data => { if (live) setMeta(data); }, () => {});
    return () => { live = false; };
  }, []);
  if (!meta) return null;
  return mark.parts.flatMap(part => {
    if (part.grain || part.value == null) return [];
    const view = meta.find(cube => cube.name === part.member.split('.')[0]);
    const dimension = view?.dimensions?.find(d => d.name === part.member);
    if (!dimension) return [];
    const outside = externalLinksOf(dimension, view).map(link => ({ ...link, member: part.member }));
    return [...linksOf(dimension, view), ...outside].map(link => (
      <ModelLink key={JSON.stringify([link.hidden, part.value])} mark={mark} link={link} meta={meta} onClose={onClose} />
    ));
  });
}

export default function ValueMenu({ source, onClose, onDrill, onFilter }) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(null);
  const mark = source?.mark;
  const query = source?.query;

  useEffect(() => {
    setCopied(false);
    setCopyError(null);
  }, [source]);

  if (!mark) return null;

  const parts = Array.isArray(mark.parts) ? mark.parts : [];
  const hasValue = mark.value !== null && mark.value !== undefined;
  const canCopy = hasValue && typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function';
  const pick = parts.length > 0 ? pickOf(mark) : { reason: 'no-part' };
  const validPick = Boolean(pick) && !pick.reason;
  const validMeasure = typeof mark.measure === 'string' && mark.measure.length > 0 && !mark.copyOnly
    && (!Array.isArray(query?.measures) || query.measures.includes(mark.measure));
  const href = typeof mark.value === 'string' ? safeLink(mark.value) : null;
  const linkHref = typeof href === 'string' && href.startsWith('https://') ? href : null;

  const copyValue = async () => {
    if (!canCopy) return;
    try {
      await navigator.clipboard.writeText(String(mark.value));
      setCopied(true);
      setCopyError(null);
    } catch {
      setCopied(false);
      setCopyError('Copy failed.');
    }
  };

  const applyFilter = (not) => {
    if (typeof onFilter !== 'function') return;
    const next = pickOf(mark, not);
    if (next.reason) return;
    onFilter(next);
  };

  return (
    <SidePanel open focusKey={source} title="Value" onClose={onClose}>
      {mark.measure && (
        <p>
          <strong>{mark.measure}</strong>: {displayValue(mark.value)}
        </p>
      )}
      {!mark.measure && parts.length === 0 && <p>{displayValue(mark.value)}</p>}
      {parts.length > 0 && (
        <ul>
          {parts.map((part) => (
            <li key={`${part.member}:${part.grain || ''}`}>
              {part.member}{part.grain ? ` (${part.grain})` : ''}: {displayValue(part.value)}
            </li>
          ))}
        </ul>
      )}
      <div>
        <Button disabled={!canCopy} onClick={copyValue} aria-label="Copy value">Copy value</Button>
        {!hasValue && <p className="muted small">There is no value.</p>}
        {hasValue && !canCopy && <p className="muted small">Clipboard is unavailable.</p>}
        {copyError && <p role="alert">{copyError}</p>}
        {copied && <p role="status">Copied</p>}
      </div>
      {typeof onFilter === 'function' && validPick && (
        <div>
          <Button onClick={() => applyFilter(false)}>Filter</Button>{' '}
          <Button onClick={() => applyFilter(true)}>Exclude</Button>
        </div>
      )}
      {typeof onDrill === 'function' && validMeasure && (
        <div>
          <Button onClick={() => onDrill()}>Drill</Button>
        </div>
      )}
      {!!parts.length && !mark.copyOnly && <ModelLinks mark={mark} onClose={onClose} />}
      {linkHref && (
        <p>
          <a href={linkHref} target="_blank" rel="noopener noreferrer">Open link</a>
        </p>
      )}
    </SidePanel>
  );
}
