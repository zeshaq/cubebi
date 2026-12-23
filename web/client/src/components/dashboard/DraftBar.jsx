import { useEffect, useId, useRef, useState } from 'react';
import Button from '../../ui/Button.jsx';

export default function DraftBar({ dashboard, busy, onPublish, onDiscard, onHistory }) {
  const [confirm, setConfirm] = useState(null);
  const target = useRef(null);
  const publish = useRef(null);
  const discard = useRef(null);
  const confirmId = useId();
  const version = dashboard.published_version;
  const unpublished = dashboard.unpublished || !version;
  const status = !version ? 'Not yet published'
    : unpublished ? 'Unpublished changes · version ' + version + ' is live'
      : 'Published version ' + version;

  useEffect(() => {
    if (confirm) target.current?.focus();
  }, [confirm]);

  function cancel() {
    const opener = confirm === 'publish' ? publish : discard;
    setConfirm(null);
    requestAnimationFrame(() => opener.current?.focus());
  }

  return (
    <section className="draft-bar" aria-label="Dashboard draft">
      <span role="status" tabIndex={-1} className="draft-state">{status} · revision {dashboard.revision}</span>
      {!confirm ? (
        <div className="draft-actions">
          {unpublished && <Button variant="primary" ref={publish} disabled={busy}
            onClick={() => setConfirm('publish')}>Publish</Button>}
          {!!version && unpublished && <Button ref={discard} disabled={busy}
            onClick={() => setConfirm('discard')}>Discard changes</Button>}
          <Button disabled={busy} onClick={onHistory}>History</Button>
        </div>
      ) : (
        <div className="draft-actions" role="group" aria-labelledby={confirmId}
          onKeyDown={e => { if (e.key === 'Escape') cancel(); }}>
          <span id={confirmId}>{confirm === 'publish'
            ? 'Make this draft visible to everyone with access?'
            : 'Replace all unpublished changes with version ' + version + '?'}</span>
          <Button ref={target} variant={confirm === 'publish' ? 'primary' : 'danger'} disabled={busy}
            onClick={() => {
              setConfirm(null);
              if (confirm === 'publish') onPublish();
              else onDiscard();
            }}>{confirm === 'publish' ? 'Confirm publish' : 'Confirm discard'}</Button>
          <Button onClick={cancel}>Cancel</Button>
        </div>
      )}
    </section>
  );
}
