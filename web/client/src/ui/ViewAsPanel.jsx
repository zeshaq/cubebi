import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { loadAgain, startViewAs } from '../api.js';
import { ROLES, contextBody } from '../components/viewAs.js';
import Button from './Button.jsx';
import Field from './Field.jsx';
import SegmentedControl from './SegmentedControl.jsx';
import SidePanel from './SidePanel.jsx';

// The panel an admin starts a "view as" context from (plan 1.4 package 9, D-1.4-af): a role, groups and a country, never a
// person (ADR 0036, D-1.4-x). It is mounted while it is open, so it opens with empty fields, and drawn into document.body
// (a portal, as Dialog is), since the account menu that opens it stands in the rail, which is hidden on a narrow screen.
//
// The hints state the form of a name; nothing here checks it: the server's refusal is shown beside the button as it wrote
// it, with the fields kept. A 201 loads the page again. A 409 means another tab started one meanwhile: the panel says so
// and the page loads again too. While the request waits for the sign-in service the panel says so, its button becomes "Try
// again" (sends that request again now), and Cancel, Escape and the close button drop it unsent; while it is being sent
// they do nothing, since the server may act on it and its outcome follows. Whether it waits is read from a ref that api.js
// sets synchronously, as the account menu's "Sign out everywhere" does.

const strings = {
  title: 'View as…',
  intro: 'You see CubeBI as a person with this role, these groups and this country would. CubeBI writes down that you did. Your own account stays signed in.',
  role: 'Role',
  groups: 'Groups',
  groupsHint: 'One per line, up to 20. A name has up to 64 characters: letters and digits, and inside it also spaces and . _ : -',
  country: 'Country',
  countryPlaceholder: 'No country',
  countryHint: 'One name of the same form, or empty for no country.',
  unsaved: 'This page loads again when you start. Changes on it that are not saved are lost.',
  cancel: 'Cancel',
  start: 'Start viewing as',
  starting: 'Starting…',
  retry: 'Try again',
  failed: 'The context could not be started',
  already: 'A context is already active in another tab. This page loads again.',
  waitingAutomatic: 'The sign-in service is not answering, so nothing has been started yet. CubeBI will try again by itself in a few seconds, which starts the context if the service answers. Try again now, or cancel.',
  waiting: 'The sign-in service is not answering, so nothing has been started yet. Try again, or cancel.',
};

export default function ViewAsPanel({ csrf, onClose }) {
  const [role, setRole] = useState(ROLES[0].id);
  const [groups, setGroups] = useState('');
  const [country, setCountry] = useState('');
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(null);
  const [error, setError] = useState('');
  const abort = useRef(null);
  const sending = useRef(false);
  const waitingNow = useRef(false);
  const ids = { groups: useId(), country: useId() };
  // Dropped with the panel: nothing would show a waiting request any more.
  useEffect(() => () => abort.current?.abort(), []);

  const start = async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError('');
    const controller = new AbortController();
    abort.current = controller;
    const onWait = (run, info) => {
      waitingNow.current = Boolean(run);
      setWaiting(run ? { run, automatic: Boolean(info?.automatic) } : null);
    };
    try {
      await startViewAs(contextBody({ role, groups, country }), { csrf, signal: controller.signal, onWait });
      loadAgain();
    } catch (e) {
      if (e?.status === 409) {
        setError(strings.already);
        loadAgain();
        return;
      }
      sending.current = false;
      setBusy(false);
      if (e?.name === 'AbortError') onClose();
      else setError(`${strings.failed}: ${e.message}`);
    }
  };
  const cancel = () => {
    if (waitingNow.current) abort.current?.abort();
    else if (!sending.current) onClose();
  };
  const confirm = () => (waiting ? waiting.run() : start());
  let notice = error;
  if (waiting) notice = waiting.automatic ? strings.waitingAutomatic : strings.waiting;
  let label = strings.start;
  if (waiting) label = strings.retry;
  else if (busy) label = strings.starting;
  const locked = busy && !waiting;

  return createPortal(
    <SidePanel
      open
      title={strings.title}
      onClose={cancel}
      footer={(
        <div className="view-as-foot">
          {notice && <p className="error small" role="alert">{notice}</p>}
          <Button aria-disabled={locked || undefined} onClick={cancel}>{strings.cancel}</Button>
          <Button variant="primary" aria-disabled={locked || undefined} onClick={confirm}>{label}</Button>
        </div>
      )}
    >
      <p className="view-as-text">{strings.intro}</p>
      <div className="field">
        <span>{strings.role}</span>
        <SegmentedControl label={strings.role} options={ROLES} value={role} onChange={setRole} />
      </div>
      <div>
        <Field label={strings.groups}>
          <textarea rows={4} value={groups} aria-describedby={ids.groups} onChange={(e) => setGroups(e.target.value)} />
        </Field>
        <p className="view-as-hint muted small" id={ids.groups}>{strings.groupsHint}</p>
      </div>
      <div>
        <Field label={strings.country}>
          <input value={country} placeholder={strings.countryPlaceholder} aria-describedby={ids.country} onChange={(e) => setCountry(e.target.value)} />
        </Field>
        <p className="view-as-hint muted small" id={ids.country}>{strings.countryHint}</p>
      </div>
      <p className="view-as-text muted">{strings.unsaved}</p>
    </SidePanel>,
    document.body,
  );
}
