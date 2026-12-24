import { useRef } from 'react';
import Button from '../ui/Button.jsx';

export default function WorkbookTabs({ tabs = [], activeId, onSelect }) {
  const refs = useRef([]);
  const index = Math.max(0, tabs.findIndex((tab) => tab.id === activeId));
  const onKeyDown = (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    let next = null;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    if (next === null || !tabs.length) return;
    event.preventDefault();
    const tab = tabs[next];
    onSelect(tab.id);
    refs.current[next]?.focus();
  };
  return (
    <div className="workbook-tabs" role="group" aria-label="Workbook tabs" onKeyDown={onKeyDown}>
      {tabs.map((tab, i) => {
        const id = tab.id;
        return (
          <Button
            key={id}
            ref={(el) => { refs.current[i] = el; }}
            aria-pressed={id === activeId}
            tabIndex={i === index ? 0 : -1}
            onClick={() => onSelect(id)}
          >
            {tab.name}
          </Button>
        );
      })}
    </div>
  );
}
