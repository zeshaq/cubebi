import Button from '../../ui/Button.jsx';
import { defaults } from './viewState.js';

const display = value => value === null ? 'No value' : value === '' ? 'Empty text' : value;

export default function ViewChips({ view, change, paper = false }) {
  if (!view.choices.size && !view.passed.size && !view.cross.size && !view.values.size) return null;
  return (
    <div className="dashboard-picks">
      {[...view.choices].map(([id, value]) => {
        const widget = view.switchers.find(entry => entry.id === id);
        if (!widget) return null;
        return <Button key={'switch.' + id} disabled={paper} onClick={() => {
          const choices = new Map(view.choices);
          choices.delete(id);
          change({ choices, cross: new Map() });
        }}>{widget.label || (widget.type === 'time-grain' ? 'Group by' : 'Field')} · {value ?? 'As saved'} ×</Button>;
      })}
      {[...view.passed].map(([member, value]) => (
        <Button disabled={paper} key={'m.' + member} onClick={() => {
          const passed = new Map(view.passed);
          passed.delete(member);
          change({ passed });
        }}>{member} = {display(value)} ×</Button>
      ))}
      {[...view.values].map(([id, values]) => {
        const control = view.controls.find(entry => entry.id === id);
        const label = control.label || control.member;
        const description = values.length ? control.operator + ' ' + values.map(display).join(', ') : 'cleared';
        return (
          <Button disabled={paper} key={id} onClick={() => {
            const next = new Map(view.values);
            next.delete(id);
            change({ values: next });
          }}>{label} · {description} ×</Button>
        );
      })}
      {[...view.cross].flatMap(([id, picks]) => picks.map((pick, index) => (
        <Button disabled={paper} key={id + ':' + index} onClick={() => {
          const next = new Map(view.cross);
          if (picks.length === 1) next.delete(id);
          else next.set(id, picks.filter((_, i) => i !== index));
          change({ cross: next });
        }}>
          {view.sources.get(id).name} · {pick.not && 'Exclude '}
          {pick.parts.map(p => p.member + ' = ' + display(p.value)).join(', ')} ×
        </Button>
      )))}
      {!paper && <Button onClick={() => change({ ...defaults(), activeTabs: view.activeTabs })}>Reset filters</Button>}
    </div>
  );
}
