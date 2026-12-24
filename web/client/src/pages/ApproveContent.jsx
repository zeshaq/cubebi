import { useEffect, useState } from 'react';
import { api, currentMe } from '../api.js';
import Button from '../ui/Button.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import ErrorState from '../ui/ErrorState.jsx';
import Field from '../ui/Field.jsx';
import PageHeader from '../ui/PageHeader.jsx';

const strings = {
  title: 'Approve dashboard import',
  intro: 'This command creates a new private dashboard draft and private report copies in your account. You choose when to publish or share them.',
  check: 'Continue only if you started this import and trust the file. Enter the 12 characters after “Compare” in your terminal.',
  confirmation: 'Confirmation from your terminal',
  mismatch: 'The characters do not match. Check that you opened the correct link.',
  invalid: 'This approval link is invalid. Run the command again.',
  viewAs: 'Stop viewing as another person before approving an import.',
  failed: 'Approval could not be completed',
  codeIntro: 'Paste this one-use code into the terminal where you started the import. Keep it private.',
  expiresIn: (seconds) => `Expires in ${seconds} second${seconds === 1 ? '' : 's'}.`,
  expired: 'The approval code has expired. Run the command again.',
};

export default function ApproveContent({ challenge }) {
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [approval, setApproval] = useState(null);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!approval) return;
    const timer = setInterval(() => {
      const at = Date.now();
      if (at >= approval.until) {
        setApproval(null);
        setError(strings.expired);
      }
      setNow(at);
    }, 500);
    return () => clearInterval(timer);
  }, [approval]);

  const blocked = currentMe()?.viewAs ? strings.viewAs : !/^[0-9a-f]{64}$/.test(challenge) ? strings.invalid : '';
  const matches = !blocked && confirmation === challenge.slice(0, 12);
  async function submit(event) {
    event.preventDefault();
    if (busy || !matches || approval) return;
    setBusy(true);
    const at = Date.now();
    try {
      const { code } = await api.post('/api/content/approve', { challenge });
      if (!/^[0-9a-f]{32}$/.test(code)) throw new Error(strings.failed);
      setNow(Date.now());
      setApproval({ code, until: at + 60000 });
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <PageHeader title={strings.title} />
      {blocked ? <EmptyState message={blocked} /> : error ? <ErrorState message={error} /> : approval ? (
        <section className="card">
          <p>{strings.codeIntro}</p>
          <code role="status" style={{ overflowWrap: 'anywhere', userSelect: 'all' }}>{approval.code}</code>
          <p className="muted">{strings.expiresIn(Math.ceil((approval.until - now) / 1000))}</p>
        </section>
      ) : (
        <form className="card" onSubmit={submit}>
          <p>{strings.intro}</p>
          <p>{strings.check}</p>
          <Field label={strings.confirmation}>
            <input type="text" value={confirmation} autoComplete="off" autoCapitalize="none" spellCheck={false}
              disabled={busy} onChange={e => setConfirmation(e.target.value.trim())} />
          </Field>
          {confirmation.length >= 12 && !matches && <p className="error" role="alert">{strings.mismatch}</p>}
          <Button variant="primary" type="submit" disabled={!matches || busy}>{busy ? 'Approving…' : 'Approve import'}</Button>
        </form>
      )}
    </div>
  );
}
