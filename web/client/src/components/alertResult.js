// Period labels are in the saved query's wall clock. Converting them to a
// browser Date would move some days to a different date.
const format = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 12 });
const integer = new Intl.NumberFormat("en-US");
const number = value => (Number.isInteger(value) ? integer : format).format(value === 0 ? 0 : value);
const reasons = {
  'no-rows': 'No rows for this check.',
  'not-a-number': 'No numeric value is available.',
  'no-previous': 'No previous value to compare.',
  'previous-zero': 'A percentage change from zero is undefined.',
  'too-few-values': 'At least 8 earlier values are needed.',
};

export function checkOutcome({ answer, fired }) {
  return answer === 'no-data' ? 'No data' : answer === 'holds-not' ? 'Not matching'
    : fired ? 'New match' : 'Still matching';
}

function matchDistance(rule, { value, percent, low, high }) {
  if (rule?.kind === 'change') {
    if (!Number.isFinite(percent) || !Number.isFinite(rule.percent)) return;
    const excess = Math.abs(percent) - rule.percent;
    if (!Number.isFinite(excess)) return;
    // Use the evaluator's relative tolerance at the inclusive boundary.
    if (Math.abs(excess) <= 1e-9 * Math.max(Math.abs(percent), rule.percent)) return 'Met the required change exactly';
    if (excess < 0) return;
    const amount = number(excess);
    return `${amount} percentage ${amount === '1' ? 'point' : 'points'} above the required change`;
  }
  if (!Number.isFinite(value)) return;
  let boundary;
  let label;
  if (rule?.kind === 'level') {
    boundary = rule.line;
    label = 'the threshold';
  } else if (rule?.kind === 'unusual' && Number.isFinite(low) && Number.isFinite(high)) {
    if (value >= low && value <= high) return;
    boundary = value < low ? low : high;
    label = 'the usual range';
  }
  if (!Number.isFinite(boundary)) return;
  const distance = value - boundary;
  if (!Number.isFinite(distance) || distance === 0) return;
  return `${number(Math.abs(distance))} ${distance > 0 ? 'above' : 'below'} ${label}`;
}

// Inbox details may be unavailable or stale. Only describe an actual match.
export function describeMatch(rule, numbers) {
  if (!Number.isFinite(numbers?.value) || Array.isArray(numbers) || Array.isArray(rule)) return;
  const { value, percent, low, high } = numbers;
  if ([percent, low, high].some(n => n !== undefined && !Number.isFinite(n))) return;
  if (rule?.kind === 'level') {
    if (!Number.isFinite(rule.line) || rule.is !== (value > rule.line ? 'above' : 'below')) return;
  } else if (rule?.kind === 'change') {
    if (!Number.isFinite(rule.percent) || rule.percent <= 0 || !Number.isFinite(percent) || percent === 0) return;
    const direction = percent > 0 ? 'rise' : 'fall';
    if (rule.direction !== 'either' && rule.direction !== direction) return;
    const distance = matchDistance(rule, numbers);
    if (distance) return `${number(Math.abs(percent))}% ${direction} · ${distance}`;
    return;
  } else if (rule?.kind !== 'unusual' || !Number.isFinite(low) || !Number.isFinite(high) || low > high) {
    return;
  }
  return matchDistance(rule, numbers);
}

export function describeCheck({ answer, fired, numbers, reason, timeZone }, rule) {
  const lines = [checkOutcome({ answer, fired })];
  const { period, value, previous, percent, earlier, low, high, median, mad } = numbers;
  if (period) lines.push(`Period starting ${period.slice(0, 16).replace('T', ' ')} (${timeZone})`);
  if (Number.isFinite(value)) lines.push(`Value ${number(value)}`);
  if (Number.isFinite(previous)) lines.push(`Previous ${number(previous)}`);
  if (Number.isFinite(percent)) lines.push(`Change ${percent > 0 ? '+' : ''}${number(percent)}%`);
  if (Number.isFinite(low) && Number.isFinite(high)) {
    lines.push(`Usual range ${number(low)} to ${number(high)}`);
    if (Number.isFinite(median) && Number.isFinite(mad)) lines.push(`Median ${number(median)} · MAD ${number(mad)}`);
  }
  if (Number.isFinite(earlier)) lines.push(`${earlier} earlier ${earlier === 1 ? 'value' : 'values'}`);
  if (answer === 'holds') {
    const distance = matchDistance(rule, numbers);
    if (distance) lines.push(distance);
  }
  if (reason) lines.push(reasons[reason]);
  return lines;
}
