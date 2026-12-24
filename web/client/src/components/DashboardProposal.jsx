import { useState } from 'react';
import Button from '../ui/Button.jsx';

const labels = { filter: 'Filter', 'time-grain': 'Time grain', 'cross-filter': 'Cross-filter' };

export default function DashboardProposal({ proposal, onApply }) {
  const [outcome, setOutcome] = useState(null);
  if (!proposal || !Object.hasOwn(labels, proposal.action) ||
    typeof proposal.target !== 'string' || typeof proposal.value !== 'string') return null;
  return <section aria-label="Proposed dashboard change">
    <p>{labels[proposal.action]} · <strong>{proposal.target}</strong> → <strong>{proposal.value}</strong></p>
    <p className="small muted">Only this tab will change. {proposal.action === 'time-grain' && 'Changing the time grain also clears cross-filters.'}</p>
    {outcome === null ? <Button variant="primary" onClick={() => setOutcome(onApply(proposal) === true)}>Apply to this view</Button>
      : outcome ? <p role="status">Applied to this view.</p>
      : <p role="alert">This change is unavailable or the view changed. Check the controls and ask again.</p>}
  </section>;
}
