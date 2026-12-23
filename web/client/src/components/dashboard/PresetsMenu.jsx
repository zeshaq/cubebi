import { useRef, useState } from 'react';
import { api } from '../../api.js';
import Button from '../../ui/Button.jsx';
import Field from '../../ui/Field.jsx';

const MAX_NAME = 100;
const SHARED_WARNING = 'A shared view is visible to everyone who can open this dashboard, including the values in this view. Only save it as shared if everyone who can open this dashboard should see it.';

export default function PresetsMenu({ id, view, apply, canWrite, canEdit, privateAllowed }) {
  const [presets, setPresets] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [actionError, setActionError] = useState('');
  const [saveName, setSaveName] = useState('');
  const [saveShared, setSaveShared] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [renameName, setRenameName] = useState('');
  const [renameError, setRenameError] = useState('');
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);

  const canSavePrivate = Boolean(canWrite && privateAllowed);
  const canSaveShared = Boolean(canEdit);
  const canSave = canSavePrivate || canSaveShared;
  const sharedWillBe = canSaveShared && (!canSavePrivate || saveShared);
  const url = `/api/dashboards/${encodeURIComponent(id)}/presets`;

  const load = async () => {
    if (saving || inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    setError('');
    try {
      const data = await api.get(url);
      setPresets(Array.isArray(data) ? data : []);
    } catch (e) {
      setError(e?.message || 'The saved views could not be loaded.');
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  };

  const linkFor = (presetView) => {
    const hash = `#/dashboards/${encodeURIComponent(id)}${presetView ? `?${presetView}` : ''}`;
    try {
      return new URL(hash, window.location.href).href;
    } catch {
      return hash;
    }
  };

  const copyLink = async (presetView) => {
    setStatus('');
    setActionError('');
    const link = linkFor(presetView);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(link);
      } else {
        const area = document.createElement('textarea');
        area.value = link;
        area.setAttribute('readonly', '');
        area.style.position = 'absolute';
        area.style.left = '-9999px';
        document.body.appendChild(area);
        area.select();
        const copied = document.execCommand('copy');
        document.body.removeChild(area);
        if (!copied) throw new Error('The link could not be copied.');
      }
      setStatus('Link copied.');
    } catch {
      setActionError('The link could not be copied.');
    }
  };

  const handleSave = async (event) => {
    event.preventDefault();
    if (saving || loading) return;
    const name = saveName.trim();
    if (name.length < 1 || name.length > MAX_NAME) {
      setSaveError('Enter a name of 1 to 100 characters.');
      return;
    }
    setSaving(true);
    setSaveError('');
    setActionError('');
    setStatus('');
    try {
      const created = await api.post(url, { name, view: view ?? '', shared: sharedWillBe });
      if (created && typeof created === 'object' && 'id' in created) {
        setPresets((current) => [...current.filter((preset) => preset.id !== created.id), created]);
      } else {
        await load();
      }
      setSaveName('');
      setSaveShared(false);
      setStatus(sharedWillBe ? 'Shared view saved.' : 'View saved.');
    } catch (e) {
      setSaveError(e?.message || 'The view could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  const startRename = (preset) => {
    setEditingId(preset.id);
    setRenameName(preset.name ?? '');
    setRenameError('');
    setActionError('');
  };

  const handleRename = async (event, preset) => {
    event.preventDefault();
    const name = renameName.trim();
    if (name.length < 1 || name.length > MAX_NAME) {
      setRenameError('Enter a name of 1 to 100 characters.');
      return;
    }
    setRenameError('');
    setActionError('');
    setStatus('');
    try {
      const updated = await api.put(`${url}/${encodeURIComponent(preset.id)}`, { name, view: preset.view ?? '' });
      if (updated && typeof updated === 'object' && 'id' in updated) {
        setPresets((current) => current.map((entry) => (entry.id === preset.id ? updated : entry)));
      } else {
        await load();
      }
      setEditingId(null);
      setRenameName('');
      setStatus(`Renamed to “${name}”.`);
    } catch (e) {
      setRenameError(e?.message || 'The name could not be saved.');
    }
  };

  const handleDelete = async (preset) => {
    if (!window.confirm(`Delete “${preset.name}”${preset.shared ? ' for everyone' : ''}?`)) return;
    setActionError('');
    setStatus('');
    try {
      await api.del(`${url}/${encodeURIComponent(preset.id)}`);
      setPresets((current) => current.filter((entry) => entry.id !== preset.id));
      if (editingId === preset.id) {
        setEditingId(null);
        setRenameName('');
      }
      setStatus(`Deleted “${preset.name}”.`);
    } catch (e) {
      setActionError(e?.message || 'The view could not be deleted.');
    }
  };

  const editable = (preset) => (preset.shared ? canEdit : canWrite && privateAllowed);
  const privatePresets = presets.filter((preset) => !preset.shared);
  const sharedPresets = presets.filter((preset) => preset.shared);

  const renderPreset = (preset) => {
    const current = preset.view === view;
    const isEditable = editable(preset);
    const renaming = editingId === preset.id;
    return (
      <li key={preset.id}>
        <Button
          onClick={() => { if (typeof apply === 'function') apply(preset.view ?? ''); }}
          aria-current={current || undefined}
        >
          {preset.name}{current ? ' (current)' : ''}
        </Button>
        <span>{preset.shared ? 'Shared' : 'Private'}</span>
        <Button aria-label={`Copy link for ${preset.name}`} onClick={() => copyLink(preset.view ?? '')}>Copy link</Button>
        {isEditable && !renaming && (
          <>
            <Button aria-label={`Rename ${preset.name}`} onClick={() => startRename(preset)}>Rename</Button>
            <Button variant="danger" aria-label={`Delete ${preset.name}`} onClick={() => handleDelete(preset)}>Delete</Button>
          </>
        )}
        {isEditable && renaming && (
          <form onSubmit={(event) => handleRename(event, preset)}>
            <Field label="Name">
              <input
                aria-label={`New name for ${preset.name}`}
                value={renameName}
                maxLength={MAX_NAME}
                required
                onChange={(event) => setRenameName(event.target.value)}
              />
            </Field>
            {renameError && <p role="alert">{renameError}</p>}
            <Button type="submit" aria-label={`Save rename for ${preset.name}`}>Save</Button>
            <Button onClick={() => { setEditingId(null); setRenameName(''); setRenameError(''); }}>Cancel</Button>
          </form>
        )}
      </li>
    );
  };

  return (
    <details
      className="presets-menu"
      onToggle={(event) => { if (event.currentTarget.open) load(); }}
    >
      <summary>Saved views</summary>
      <div className="presets-menu-body">
        <h3>Saved views</h3>
        <Button aria-label="Copy link for current view" onClick={() => copyLink(view ?? '')}>Copy link</Button>
        {loading && <p role="status">Loading saved views…</p>}
        {error && (
          <>
            <p role="alert">{error}</p>
            <Button onClick={load}>Retry</Button>
          </>
        )}
        {!loading && !error && presets.length === 0 && <p>No saved views yet.</p>}
        {!loading && !error && privatePresets.length > 0 && (
          <section>
            <h4>Mine (private)</h4>
            <ul>{privatePresets.map(renderPreset)}</ul>
          </section>
        )}
        {!loading && !error && sharedPresets.length > 0 && (
          <section>
            <h4>Shared</h4>
            <ul>{sharedPresets.map(renderPreset)}</ul>
          </section>
        )}
        {canSave && (
          <form onSubmit={handleSave}>
            <h4>Save this view</h4>
            <p className="muted small">Profile defaults stay personal. Explicit filters are included.</p>
            <Field label="Name">
              <input
                aria-label="Preset name"
                value={saveName}
                maxLength={MAX_NAME}
                required
                onChange={(event) => setSaveName(event.target.value)}
              />
            </Field>
            {canSavePrivate && canSaveShared && (
              <label>
                <input type="checkbox" checked={saveShared} onChange={(event) => setSaveShared(event.target.checked)} />
                Share with everyone who can open this dashboard
              </label>
            )}
            {canSaveShared && !canSavePrivate && (
              <label>
                <input type="checkbox" checked disabled />
                Share with everyone who can open this dashboard
              </label>
            )}
            {sharedWillBe && <p role="note">{SHARED_WARNING}</p>}
            {saveError && <p role="alert">{saveError}</p>}
            <Button type="submit" disabled={loading || saving} aria-label="Save this view">Save view</Button>
          </form>
        )}
        {status && <p role="status">{status}</p>}
        {actionError && <p role="alert">{actionError}</p>}
      </div>
    </details>
  );
}
