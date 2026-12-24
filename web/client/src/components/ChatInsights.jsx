import { useId, useState } from 'react';
import Button from '../ui/Button.jsx';
import { insightPrompt } from './chatInsights.js';

export default function ChatInsights({ dashboard, onChoose, disabled }) {
  const id = useId();
  const [choice, setChoice] = useState('');
  const tiles = dashboard.tiles;
  const number = Number(choice);
  const selected = number > 0 && number <= tiles.length;
  return <div className="chat-actions chat-insights">
    <Button type="button" disabled={disabled} onClick={() => onChoose(insightPrompt('summary'))}>Summarize dashboard</Button>
    {!!tiles.length && <>
      <label htmlFor={id}>Tile</label>
      <select id={id} value={selected ? choice : ''} disabled={disabled} onChange={e => setChoice(e.target.value)}>
        <option value="">Choose a tile</option>
        {tiles.map((name, i) => <option key={i} value={i + 1}>{i + 1}. {name}</option>)}
      </select>
      <Button type="button" disabled={disabled || !selected} onClick={() => onChoose(insightPrompt('explain', number))}>Explain tile</Button>
      <Button type="button" disabled={disabled || !selected} onClick={() => onChoose(insightPrompt('change', number))}>Why did this change?</Button>
    </>}
    <small>Review the question before sending. Saved calculations and filters may differ from the analysis.</small>
  </div>;
}
