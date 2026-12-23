// Every actionable table contributes a single tab stop. Arrow keys move across
// real cells, skipping absent pivot combinations, masked numbers and totals.
export function moveCell(event) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const button = event.target.closest('.table-action :is(button,a)');
  if (!button) return;
  const { key } = event;
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) return;
  event.preventDefault();
  const cell = button.closest('td');
  const row = cell.parentElement;
  const next = key === 'ArrowRight' || key === 'ArrowDown' ? 'nextElementSibling' : 'previousElementSibling';
  const vertical = key === 'ArrowUp' || key === 'ArrowDown';
  if (key === 'Home' || key === 'End') {
    const buttons = row.querySelectorAll('.table-action :is(button,a)');
    buttons[key === 'Home' ? 0 : buttons.length - 1]?.focus();
    return;
  }
  for (let el = (vertical ? row : cell)[next]; el; el = el[next]) {
    const target = (vertical ? el.cells[cell.cellIndex] : el)?.querySelector('button,a');
    if (target) {
      target.focus();
      break;
    }
  }
}

export function rememberCell(event) {
  const previous = event.currentTarget.querySelector(':is(a,button)[tabindex="0"]');
  if (previous) previous.tabIndex = -1;
  event.target.tabIndex = 0;
}
