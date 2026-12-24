import { useId } from 'react';

export default function ChatSkills({ skills, selected, onChange, disabled }) {
  const base = useId();
  const id = `${base}-skill`;
  const descriptionId = `${base}-skill-description`;
  const list = Array.isArray(skills) ? skills.filter(skill => skill?.name) : [];
  if (!list.length) return null;
  const chosen = list.find(skill => skill.name === selected);
  return (
    <div className="field">
      <label htmlFor={id}>Skill</label>
      <select id={id} value={chosen ? chosen.name : ''} disabled={disabled}
        aria-describedby={chosen?.description ? descriptionId : undefined}
        onChange={event => onChange(event.target.value)}>
        <option value="">No skill</option>
        {list.map(skill => (
          <option key={skill.name} value={skill.name}>
            {`/${skill.name}`}{skill.title && skill.title !== skill.name ? ` — ${skill.title}` : ''}
          </option>
        ))}
      </select>
      {chosen?.description && <p id={descriptionId} className="small muted">{chosen.description}</p>}
    </div>
  );
}
