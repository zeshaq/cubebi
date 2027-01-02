import { useEffect, useRef, useState } from 'react';
import { api, currentMe } from '../../api.js';
import Dialog from '../../ui/Dialog.jsx';
import ContentRefused from './ContentRefused.jsx';
import { isContentRefusal, mayManage } from './contentAccess.js';
import Button from '../../ui/Button.jsx';
import ErrorState from '../../ui/ErrorState.jsx';
import Field from '../../ui/Field.jsx';
import SidePanel from '../../ui/SidePanel.jsx';
import Skeleton from '../../ui/Skeleton.jsx';
import {
  LEVELS, LEVEL_LABELS, SELF_LOCKOUT, grantsPath, grantBody, inheritedLevel, isSelfGrant, levelCapNote,
  needsNarrow, principalLabel,
} from './sharing.js';

const strings = {
  title: 'Share',
  dataNote: 'Sharing gives access to this content, not to more data.',
  admins: 'Admins always have access',
  owners: 'Owners',
  ownGrants: 'Shared with',
  inherited: 'Inherited access',
  cannotSee: 'a folder you cannot see',
  noGrants: 'Not shared with anyone yet.',
  add: 'Grant access',
  type: 'Share with',
  person: 'Person',
  group: 'Group',
  everyone: 'Everyone',
  username: 'Username',
  lookup: 'Find',
  lookingUp: 'Finding…',
  notFound: 'No one with this username has signed in yet',
  notFoundHint: 'Try a group instead.',
  groupName: 'Group name',
  unknownGroup: 'CubeBI cannot check this name. It must match the group’s name in the sign-in service exactly, capitals included.',
  level: 'Access',
  share: 'Share',
  remove: 'Remove',
  saving: 'Saving…',
  retry: 'Try again',
  loadFailed: 'The sharing settings could not be loaded',
  waitingAutomatic: 'The sign-in service is not answering, so nothing has been changed yet. CubeBI will try again by itself in a few seconds. Try again now, or cancel.',
  waiting: 'The sign-in service is not answering, so nothing has been changed yet. Try again, or cancel.',
  narrowConfirm: (label, above) => `${label} inherits “${LEVEL_LABELS[above]}” from a folder. Lower access for this item?`,
  narrowSend: 'Narrow access',
  cancel: 'Cancel',
  folderNote: 'Dashboards in this folder may show reports kept elsewhere.',
  reportsHeading: 'Report access',
  reportsPerson: (label) => `${label} may not be able to open these reports on this dashboard.`,
  reportsOther: (label) => `${label} cannot open these reports on this dashboard.`,
  letView: (n) => `Let them view these ${n} report${n === 1 ? '' : 's'}`,
  askOwner: 'Ask their owner to share these reports.',
  hiddenReports: (n) => `${n} more report${n === 1 ? '' : 's'} you cannot see.`,
  placeholderNote: 'Until then they see a placeholder in place of each report.',
};

function LevelSelect({ value, onChange, busy, label }) {
  return (
    <select aria-label={label || 'Access'} value={value} disabled={busy} onChange={(e) => onChange(e.target.value)}>
      {LEVELS.map((level) => <option key={level} value={level}>{LEVEL_LABELS[level]}</option>)}
    </select>
  );
}

export default function SharePanel(props) {
  return props.open ? <Settings key={props.kind + props.id} {...props} /> : null;
}

function Settings({ kind, id, onClose, onChanged, unpublished }) {
  const me = currentMe();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(null); // key of the change in flight, or 'reports'
  const [waiting, setWaiting] = useState(null);
  const [addType, setAddType] = useState('person');
  const [username, setUsername] = useState('');
  const [found, setFound] = useState(null); // { sub, username } | 'none' | null
  const groups = me?.viewAs?.groups || me?.groups || [];
  const [groupName, setGroupName] = useState('');
  const [level, setLevel] = useState('view');
  const [pendingNarrow, setPendingNarrow] = useState(null); // { grant, level }
  const [reports, setReports] = useState(null);
  const [results, setResults] = useState([]);
  const active = useRef(null);
  const path = grantsPath(kind, id);
  const addControls = useRef(null);

  // Disabling the fieldset during a request can leave focus on the body.
  // Restore it only if the person has not moved to another control.
  useEffect(() => {
    const fields = addControls.current;
    if (busy || document.activeElement !== document.body || !fields?.closest('dialog[open]')) return;
    const next = fields.querySelector('select') || fields.querySelector('input:not([type=radio])');
    next?.focus();
  }, [busy, found]);

  // Serialize lookups and changes. Only the current panel may display an answer.
  const run = async (key, work) => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(key);
    setError('');
    setResults([]);
    const options = {
      signal: controller.signal,
      onWait: (retry, info) => setWaiting(retry ? { run: retry, automatic: info?.automatic } : null),
    };
    try {
      await work(options);
    } catch (e) {
      if (!controller.signal.aborted) setError(e.message);
    } finally {
      if (controller === active.current) {
        active.current = null;
        setBusy(null);
        setWaiting(null);
      }
    }
  };

  const refresh = async (options) => {
    const next = await api.get(path, options);
    if (kind === 'dashboard') setReports(await api.get('/api/reports', options));
    if (!options.signal.aborted) setData(next);
  };
  const load = () => run('load', refresh);
  useEffect(() => {
    load();
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [path]);

  const send = (grant, narrow = false) => {
    if (!narrow && needsNarrow(data.inherited, grant, grant.level)) {
      setPendingNarrow(grant);
      return;
    }
    setPendingNarrow(null);
    run('save', async (options) => {
      const next = await api.put(path, grantBody({ ...grant, narrow }), options);
      if (options.signal.aborted) return;
      setData(next);
      setResults(['Sharing updated.']);
      setFound(null);
      setUsername('');
      setGroupName('');
      setLevel('view');
      onChanged?.();
      await refresh(options);
    });
  };
  const lookup = () => {
    if (!username.trim()) return;
    setFound(null);
    run('lookup', async (options) => {
      const rows = await api.get('/api/people?username=' + encodeURIComponent(username.trim()), options);
      setFound(rows.length === 1 ? rows[0] : 'none');
    });
  };
  const addPerson = () => send({ principal_type: 'user', principal: found.sub, username: found.username, level });
  const addGroup = () => send({ principal_type: 'group', principal: groupName.trim(), level });
  const addEveryone = () => send({ principal_type: 'everyone', principal: null, level });

  const renderReportsNotShared = (grant) => {
    const missing = grant.reports_not_shared;
    if (!missing || (!missing.ids?.length && !missing.hidden)) return null;
    const byId = new Map((reports || []).map((r) => [r.id, r]));
    const full = []; const ask = [];
    for (const reportId of missing.ids || []) {
      const row = byId.get(reportId);
      if (!row) continue;
      if (mayManage(row)) full.push(row);
      else ask.push(row);
    }
    const hidden = missing.hidden + missing.ids.length - full.length - ask.length;
    const label = principalLabel(grant);
    const intro = grant.principal_type === 'user' ? strings.reportsPerson(label) : strings.reportsOther(label);
    return (
      <div key={`rns-${grant.principal_type}-${grant.principal}`} className="share-reports-not-shared">
        <h3>{strings.reportsHeading}</h3>
        <p className="small">{intro}</p>
        {full.length > 0 && (
          <>
            <ul>{full.map((r) => <li key={r.id}>{r.name}</li>)}</ul>
            <Button disabled={Boolean(busy)} onClick={() => shareReportsFor(grant, full)}>{strings.letView(full.length)}</Button>
            <p className="muted small">{strings.placeholderNote}</p>
          </>
        )}
        {ask.length > 0 && (<><ul>{ask.map((r) => <li key={r.id}>{r.name}</li>)}</ul><p className="small">{strings.askOwner}</p></>)}
        {hidden > 0 && <p className="small">{strings.hiddenReports(hidden)}</p>}
      </div>
    );
  };
  const shareReportsFor = (grant, rows) => run('reports', async (options) => {
    for (const row of rows) {
      if (options.signal.aborted) return;
      let outcome;
      try {
        await api.put(grantsPath('report', row.id), grantBody({ ...grant, level: 'view' }), options);
        outcome = 'Shared';
      } catch (e) { outcome = e.message; }
      setResults((prior) => [...prior, row.name + ' · ' + outcome]);
    }
    if (!options.signal.aborted) await refresh(options);
  });

  const waitingText = waiting ? (waiting.automatic ? strings.waitingAutomatic : strings.waiting) : '';
  const runWaiting = () => waiting?.run();

  return (
    <SidePanel open modalOnPhone title={strings.title} onClose={() => { if (!busy || waiting || busy === 'load') onClose(); }}>
      {unpublished && <p role="note">People with view access can open this dashboard after the first publication.</p>}
      <p className="muted small">{strings.dataNote}</p>
      {kind === 'folder' && <p className="muted small">{strings.folderNote}</p>}
      {!data && !error && <Skeleton lines={3} />}
      {waiting && <p className="error small" role="alert">{waitingText} <Button variant="link" onClick={runWaiting}>{strings.retry}</Button></p>}
      {error && (isContentRefusal(error) ? <ContentRefused /> : <ErrorState what={data ? 'Sharing could not be updated' : strings.loadFailed} message={error} onRetry={load} />)}
      <div role="status">{results.map((result, i) => <p key={i}>{result}</p>)}</div>
      {data && (
        <>
          {data.owners?.length > 0 && (
            <section><h3>{strings.owners}</h3>
              <ul>{data.owners.map((owner, i) => <li key={`${owner.sub}-${i}`}>{owner.username || 'Owner'} {owner.folder_id != null ? `· ${owner.folder_name || strings.cannotSee}` : ''}</li>)}</ul>
            </section>
          )}
          <p className="small">{strings.admins}</p>
          <section><h3>{strings.ownGrants}</h3>
            {data.grants?.length === 0 && <p className="muted small">{strings.noGrants}</p>}
            {data.grants?.map((grant) => (
              <div key={`${grant.principal_type}:${grant.principal}`} className="share-grant">
                <span>{principalLabel(grant)}</span>
                <LevelSelect value={grant.level} busy={Boolean(busy)} onChange={(next) => send({ ...grant, level: next })} label={`${strings.level} for ${principalLabel(grant)}`} />
                <Button variant="link-danger" disabled={Boolean(busy)} onClick={() => send({ ...grant, level: null })}>{strings.remove}</Button>
                {isSelfGrant(grant, me) && <p className="muted small">{SELF_LOCKOUT}</p>}
              </div>
            ))}
          </section>
          {data.inherited?.length > 0 && (
            <section><h3>{strings.inherited}</h3>
              <ul>{data.inherited.map((entry, i) => (
                <li key={`${entry.principal_type}:${entry.principal}-${i}`} className="muted small">
                  {principalLabel(entry)} · {LEVEL_LABELS[entry.level]} · {entry.folder_name || strings.cannotSee}
                </li>
              ))}</ul>
            </section>
          )}
          {data.grants?.map(renderReportsNotShared)}
          {data.inherited?.filter((g) => !data.grants.some((entry) => entry.principal_type === g.principal_type && entry.principal === g.principal)).map(renderReportsNotShared)}
          <fieldset ref={addControls} className="share-add" disabled={Boolean(busy)}>
            <legend>{strings.add}</legend>
            <div className="row" role="group" aria-label={strings.type}>
              {[['person', strings.person], ['group', strings.group], ['everyone', strings.everyone]].map(([value, label]) => (
                <label key={value} className="small"><input name="share-type" type="radio" checked={addType === value} onChange={() => { setAddType(value); setFound(null); setLevel('view'); setError(''); }} /> {label}</label>
              ))}
            </div>
            {addType === 'person' && (
              <>
                <Field label={strings.username}>
                  <input value={username} onChange={(e) => { setUsername(e.target.value); setFound(null); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); lookup(); } }} />
                </Field>
                <Button onClick={lookup} disabled={!username.trim()}>{busy === 'lookup' ? strings.lookingUp : strings.lookup}</Button>
                {found === 'none' && (<p className="small" role="alert">{strings.notFound}. {strings.notFoundHint}</p>)}
                {found && found !== 'none' && (
                  <div className="row">
                    <span>{found.username}</span>
                    <LevelSelect value={level} onChange={setLevel} />
                    <Button variant="primary" disabled={Boolean(busy)} onClick={addPerson}>{busy === 'save' ? strings.saving : strings.share}</Button>
                  </div>
                )}
              </>
            )}
            {addType === 'group' && (
              <>
                <Field label={strings.groupName}>
                  <input value={groupName} list="share-groups" onChange={(e) => setGroupName(e.target.value)} />
                  <datalist id="share-groups">{groups.map((g) => <option key={g} value={g} />)}</datalist>
                </Field>
                {groupName.trim() && !groups.includes(groupName.trim()) && <p className="small" role="alert">{strings.unknownGroup}</p>}
                <div className="row"><LevelSelect value={level} onChange={setLevel} /><Button variant="primary" disabled={Boolean(busy) || !groupName.trim()} onClick={addGroup}>{busy === 'save' ? strings.saving : strings.share}</Button></div>
              </>
            )}
            {addType === 'everyone' && (
              <div className="row"><LevelSelect value={level} onChange={setLevel} /><Button variant="primary" disabled={Boolean(busy)} onClick={addEveryone}>{busy === 'save' ? strings.saving : strings.share}</Button></div>
            )}
            {level !== 'view' && <p className="muted small">{levelCapNote(level)}</p>}
          </fieldset>
          <Dialog open={!!pendingNarrow} title="Lower inherited access?" confirmLabel={strings.narrowSend}
            onCancel={() => setPendingNarrow(null)} onConfirm={() => send(pendingNarrow, true)}>
            {pendingNarrow && <p>{strings.narrowConfirm(principalLabel(pendingNarrow), inheritedLevel(data.inherited, pendingNarrow))}</p>}
          </Dialog>
        </>
      )}
    </SidePanel>
  );
}
