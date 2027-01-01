export const conditionChoices = {
  above: 'Above', below: 'Below', rise: 'Rises by at least', fall: 'Falls by at least',
  either: 'Changes by at least', unusual: 'Is unusual',
};

function readCondition(saved) {
  if (saved?.conditionCurrent !== true) return null;
  const { measure, rule } = saved.condition ?? {};
  if (rule?.kind === 'level' && ['above', 'below'].includes(rule.is) && Number.isFinite(rule.line)) {
    return { measure, choice: rule.is, value: String(rule.line) };
  }
  if (rule?.kind === 'change' && ['rise', 'fall', 'either'].includes(rule.direction) &&
      Number.isFinite(rule.percent) && rule.percent > 0) {
    return { measure, choice: rule.direction, value: String(rule.percent) };
  }
  return rule?.kind === 'unusual' ? { measure, choice: 'unusual', value: '' } : null;
}

export function conditionForm(data) {
  const saved = data?.delivery;
  const enabled = saved?.conditionCurrent != null || saved?.condition != null;
  const current = readCondition(saved);
  return {
    enabled, reportVersion: data?.reportVersion, savedState: saved?.conditionCurrent ?? null,
    measure: enabled ? '' : data?.conditionMeasures?.[0] ?? '',
    choice: 'above', value: '', ...current,
  };
}

export function refreshCondition(previous, data) {
  const next = conditionForm(data);
  if (previous.savedState !== next.savedState || previous.reportVersion !== next.reportVersion) {
    // Never rebind an edited rule to a different report version without review.
    if (previous.enabled) return { ...next, enabled: true, measure: '', choice: 'above', value: '' };
    return next;
  }
  return previous;
}

// An invalid condition must never serialize like an unchecked one.
export function conditionFields(data, draft, email, prompt) {
  if (!draft.enabled) return {};
  const { reportVersion, measure, choice, value } = draft;
  if (!data?.aiEnabled || email || !prompt.trim() || !Number.isInteger(reportVersion) ||
      reportVersion <= 0 || reportVersion !== data.reportVersion ||
      !measure || !data.conditionMeasures?.includes(measure)) return null;
  const number = value.trim() ? Number(value) : NaN;
  let rule;
  if (choice === 'unusual') rule = { kind: 'unusual' };
  else if (!Number.isFinite(number)) return null;
  else if (choice === 'above' || choice === 'below') rule = { kind: 'level', is: choice, line: number };
  else if (['rise', 'fall', 'either'].includes(choice) && number > 0) {
    rule = { kind: 'change', direction: choice, percent: number };
  } else return null;
  return { reportVersion, condition: { measure, rule } };
}

export function conditionChanged(saved, fields) {
  if (!fields) return true;
  if (!fields.condition) return saved?.conditionCurrent != null || saved?.condition != null;
  const current = readCondition(saved);
  const { measure, rule } = fields.condition;
  return !current || current.measure !== measure ||
    current.choice !== (rule.is ?? rule.direction ?? 'unusual') ||
    current.value !== String(rule.line ?? rule.percent ?? '');
}
