import { useEffect, useId, useState } from 'react';
import { api } from '../../api.js';
import Button from '../../ui/Button.jsx';
import Field from '../../ui/Field.jsx';

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export default function SlugEditor({ id, slug, onSaved }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(slug ?? '');
  const saved = slug;
  const [error, setError] = useState(null);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const inputId = useId();
  const panelId = `${inputId}-panel`;
  const errorId = `${inputId}-error`;
  const hintId = `${inputId}-hint`;

  useEffect(() => {
    setValue(slug ?? '');
    setError(null);
  }, [id, slug]);

  if (!id) return null;

  const save = async (event) => {
    event.preventDefault();
    if (busy) return;
    const trimmed = value.trim();
    const next = trimmed === '' ? null : trimmed;
    if (next !== null && (next.length > 64 || !SLUG_PATTERN.test(next))) {
      setError('Use 1 to 64 lowercase letters, digits and single hyphens.');
      setStatus(null);
      return;
    }
    setError(null);
    setStatus(null);
    setBusy(true);
    try {
      await api.put(`/api/dashboards/${encodeURIComponent(id)}/slug`, { slug: next });
      setValue(next ?? '');
      setStatus(next ? 'Link name saved.' : 'Link name cleared.');
      onSaved?.(next);
    } catch (e) {
      setError(e?.message || 'The link name could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  const clear = () => {
    if (busy) return;
    setValue('');
    setError(null);
    setStatus(null);
  };

  return (
    <section aria-label="Link name">
      <Button aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((wasOpen) => !wasOpen)}>
        Link name
      </Button>
      {open && (
        <div id={panelId} role="region" aria-label="Link name">
          <form className="card" onSubmit={save}>
            <Field label="Link name">
              <input
                id={inputId}
                type="text"
                value={value}
                maxLength={64}
                autoComplete="off"
                spellCheck={false}
                disabled={busy}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${hintId} ${errorId}` : hintId}
                onChange={(event) => setValue(event.target.value)}
              />
            </Field>
            <p id={hintId}>Lowercase letters, digits and single hyphens, at most 64. Leave empty to clear it.</p>
            {saved && <p>Changing the link name breaks links that use the old name.</p>}
            {error && <p id={errorId} role="alert">{error}</p>}
            {status && <p role="status">{status}</p>}
            <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>{' '}
            <Button type="button" disabled={busy || value === ''} onClick={clear}>Clear</Button>
          </form>
        </div>
      )}
    </section>
  );
}
