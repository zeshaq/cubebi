import { useEffect, useId, useMemo, useRef, useState } from 'react';
import useCubeQuery from '../useCubeQuery.js';
import Button from '../../ui/Button.jsx';
import EmptyState from '../../ui/EmptyState.jsx';
import ErrorState from '../../ui/ErrorState.jsx';
import Skeleton from '../../ui/Skeleton.jsx';

const PAGE_SIZE = 25;
const FETCH_SIZE = 26;
const MAX_VALUES = 100;
const DEBOUNCE_MS = 300;

export default function ValuePicker({ member, values, onChange }) {
  const id = useId();
  const panelId = `${id}-panel`;
  const searchId = `${id}-search`;
  const searchRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(0);

  const draft = values || [];
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    setPage(0);
  }, [debouncedSearch, member]);

  useEffect(() => {
    if (open) searchRef.current?.focus();
  }, [open]);

  const query = useMemo(() => {
    if (!open || !member) return null;
    return {
      dimensions: [member],
      order: { [member]: 'asc' },
      limit: FETCH_SIZE,
      offset: page * PAGE_SIZE,
      filters: [debouncedSearch ? { member, operator: 'contains', values: [debouncedSearch] } : { member, operator: 'set' }],
    };
  }, [open, member, page, debouncedSearch]);

  const { loading, error, reference, retry, resultSet } = useCubeQuery(query);

  const fetched = resultSet?.rawData().map(row => String(row[member])) || [];
  const pageValues = fetched.slice(0, PAGE_SIZE);
  const hasMore = fetched.length > PAGE_SIZE;
  const label = member ? member.split('.').pop() : 'Values';
  const atMaximum = draft.length >= MAX_VALUES;

  const toggle = (value) => {
    const next = draft.includes(value)
      ? draft.filter((item) => item !== value)
      : atMaximum
        ? draft
        : [...draft, value].slice(0, MAX_VALUES);
    if (next === draft) return;
    if (typeof onChange === 'function') onChange(next);
  };

  const clear = () => {
    if (typeof onChange === 'function') onChange([]);
  };

  const trigger = useRef(null);
  const close = () => {
    setOpen(false);
    trigger.current?.querySelector('button')?.focus();
  };
  const busy = loading || debouncedSearch !== search.trim();


  return (
    <div ref={trigger} className="value-picker" onKeyDown={(event) => { if (event.key === 'Escape' && open) close(); }}>
      <Button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`Choose values for ${member || label}`}
        onClick={() => setOpen((value) => !value)}
      >
        {draft.length ? `${draft.length} selected` : 'Choose values'}
      </Button>
      {open && (
        <div id={panelId} role="region" aria-label={`Values for ${label}`}>
          <div className="row">
            <strong>{label}</strong>
            <span className="muted small">
              {draft.length ? `${draft.length} of ${MAX_VALUES} selected` : 'No values selected'}
            </span>
            <Button type="button" onClick={close}>Close</Button>
          </div>
          {!member ? (
            <EmptyState message="No dimension selected." />
          ) : (
            <>
              <label className="field" htmlFor={searchId}>
                <span>Search values</span>
                <input
                  ref={searchRef}
                  id={searchId}
                  type="search" maxLength={200}
                  onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Filter values"
                />
              </label>
              {error ? (
                <ErrorState
                  what="Values could not be loaded"
                  message={error}
                  reference={reference}
                  onRetry={retry}
                  onDismiss={close}
                />
              ) : loading || debouncedSearch !== search.trim() ? (
                <Skeleton lines={5} />
              ) : pageValues.length === 0 && !loading ? (
                <EmptyState
                  message={debouncedSearch ? `No values match "${debouncedSearch}".` : 'No values found.'}
                />
              ) : (
                <>
                  <fieldset>
                    <legend>Values</legend>
                    {pageValues.map((value) => {
                      const checked = draft.includes(value);
                      return (
                        <label key={value} className="field inline">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={!checked && atMaximum}
                            onChange={() => toggle(value)}
                          />
                          <span>{value || '(empty)'}</span>
                        </label>
                      );
                    })}
                  </fieldset>
                  {atMaximum && <p className="muted small">Maximum of {MAX_VALUES} values selected.</p>}

                </>
              )}
            </>
          )}
          <div className="row">
            <Button aria-disabled={busy || page === 0} onClick={() => !busy && page > 0 && setPage(page - 1)}>Previous</Button>
            <span aria-live="polite">Page {page + 1}</span>
            <Button aria-disabled={busy || !hasMore || !!error} onClick={() => !busy && hasMore && !error && setPage(page + 1)}>Next</Button>
            {draft.length > 0 && <Button onClick={clear}>Clear all</Button>}
          </div>
        </div>
      )}
    </div>
  );
}
