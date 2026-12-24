// Cube returns local wall times without an offset. Use the report's zone
// for planning and reading, independent of the server's local time.
export function localNow(at: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
    minute: '2-digit',
    second: '2-digit',
    fractionalSecondDigits: 3,
  }).formatToParts(at);
  const field = (type: Intl.DateTimeFormatPartTypes): string => {
    const part = parts.find((p) => p.type === type);
    if (!part) throw new Error('Missing local date field');
    return part.value;
  };
  return (
    `${field('year').padStart(4, '0')}-${field('month')}-${field('day')}` +
    `T${field('hour')}:${field('minute')}:${field('second')}.${field('fractionalSecond')}`
  );
}
