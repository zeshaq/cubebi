// Period labels are in the saved query's wall clock. Converting them to a
// browser Date would move some days to a different date.
const format = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 12 });
const integer = new Intl.NumberFormat("en-US");
const number = value => (Number.isInteger(value) ? integer : format).format(value);
const reasons = {
  'no-rows': 'No rows for this check.',
  'not-a-number': 'No numeric value is available.',
  'no-previous': 'No previous value to compare.',
  'previous-zero': 'A percentage change from zero is undefined.',
  'too-few-values': 'At least 8 earlier values are needed.',
};

export function describeCheck({ answer, fired, numbers, reason, timeZone }) {
  const title = answer === 'no-data' ? 'No data' : answer === 'holds-not' ? 'Not matching'
    : fired ? 'New match' : 'Still matching';
  const lines = [title];
  const { period, value, previous, percent, earlier, low, high, median, mad } = numbers;
  if (period) lines.push(`Period starting ${period.slice(0, 16).replace('T', ' ')} (${timeZone})`);
  if (Number.isFinite(value)) lines.push(`Value ${number(value)}`);
  if (Number.isFinite(previous)) lines.push(`Previous ${number(previous)}`);
  if (Number.isFinite(percent)) lines.push(`Change ${percent > 0 ? '+' : ''}${number(percent)}%`);
  if (Number.isFinite(low) && Number.isFinite(high)) {
    lines.push(`Usual range ${number(low)} to ${number(high)}`);
    lines.push(`Median ${number(median)} · MAD ${number(mad)}`);
  }
  if (earlier !== undefined) lines.push(`${earlier} earlier ${earlier === 1 ? 'value' : 'values'}`);
  if (reason) lines.push(reasons[reason]);
  return lines;
}
