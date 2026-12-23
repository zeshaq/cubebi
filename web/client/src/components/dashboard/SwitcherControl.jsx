import Button from '../../ui/Button.jsx';
import SegmentedControl from '../../ui/SegmentedControl.jsx';

export default function SwitcherControl({ widget, value, visible, onChange }) {
  const grain = widget.type === 'time-grain';
  const label = widget.label || (grain ? 'Group by' : 'Field');
  const options = [{ id: '', label: 'As saved' }];
  if (grain) {
    for (const id of widget.grains) options.push({ id, label: id.charAt(0).toUpperCase() + id.slice(1) });
  } else {
    const first = widget.members.map(id => visible.get(id)).find(Boolean);
    for (const id of widget.members) {
      const field = visible.get(id);
      if (field && field.role === first.role) options.push({ id, label: field.shortTitle || field.title || id });
    }
    if (value && !options.some(option => option.id === value)) options.push({ id: value, label: 'Unavailable', disabled: true });
  }
  return <>
    <div className="row"><strong>{label}</strong>
      {value !== widget.default && <Button onClick={() => onChange(undefined)}>Reset</Button>}
    </div>
    {grain && options.length <= 6
      ? <SegmentedControl label={label} options={options} value={value ?? ''} onChange={id => onChange(id || null)} />
      : <select aria-label={label} value={value ?? ''} onChange={event => onChange(event.target.value || null)}>
        {options.map(o => <option key={o.id} value={o.id} disabled={o.disabled}>{o.label}</option>)}
      </select>}
  </>;
}
