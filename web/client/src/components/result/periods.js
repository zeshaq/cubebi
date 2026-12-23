const DATE = /^(\d{4})-(\d{2})-(\d{2})(?:T00:00:00\.000)?$/;
const GRAINS = new Set(['day', 'week', 'month', 'quarter', 'year']);

const pad = (value, width) => String(value).padStart(width, '0');

function format(year, month, day) {
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

function utcDate(year, month, day) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(0, 0, 0, 0);
  return date;
}

function parseDate(value) {
  if (typeof value !== 'string') return null;
  const match = DATE.exec(value);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const date = utcDate(year, month, day);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return { year, month, day };
}

function addDays(date, amount) {
  const result = new Date(date.getTime());
  result.setUTCDate(result.getUTCDate() + amount);
  return result;
}

function addMonths(year, month, amount) {
  const index = year * 12 + (month - 1) + amount;
  return { year: Math.floor(index / 12), month: (((index % 12) + 12) % 12) + 1 };
}

function daysInMonth(year, month) {
  return utcDate(year, month + 1, 0).getUTCDate();
}

function periodStart(date, granularity) {
  if (granularity === 'day') return { year: date.year, month: date.month, day: date.day };
  if (granularity === 'week') {
    const offset = (utcDate(date.year, date.month, date.day).getUTCDay() + 6) % 7;
    const monday = addDays(utcDate(date.year, date.month, date.day), -offset);
    return { year: monday.getUTCFullYear(), month: monday.getUTCMonth() + 1, day: monday.getUTCDate() };
  }
  if (granularity === 'month') return { year: date.year, month: date.month, day: 1 };
  if (granularity === 'quarter') return { year: date.year, month: Math.floor((date.month - 1) / 3) * 3 + 1, day: 1 };
  return { year: date.year, month: 1, day: 1 };
}

export function todayIn(timeZone, now) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) return null;
  const zone = timeZone == null || timeZone === '' ? 'UTC' : timeZone;
  if (typeof zone !== 'string') return null;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const value = {};
    for (const part of parts) {
      if (part.type === 'year' || part.type === 'month' || part.type === 'day') value[part.type] = part.value;
    }
    if (!value.year || !value.month || !value.day) return null;
    return format(Number(value.year), Number(value.month), Number(value.day));
  } catch {
    return null;
  }
}

export function periodRange(start, granularity) {
  if (!GRAINS.has(granularity)) return null;
  const date = parseDate(start);
  if (!date) return null;
  const from = periodStart(date, granularity);
  let to;
  if (granularity === 'day') {
    to = from;
  } else if (granularity === 'week') {
    const end = addDays(utcDate(from.year, from.month, from.day), 6);
    to = { year: end.getUTCFullYear(), month: end.getUTCMonth() + 1, day: end.getUTCDate() };
  } else if (granularity === 'month') {
    to = { year: from.year, month: from.month, day: daysInMonth(from.year, from.month) };
  } else if (granularity === 'quarter') {
    const last = addMonths(from.year, from.month, 2);
    to = { year: last.year, month: last.month, day: daysInMonth(last.year, last.month) };
  } else {
    to = { year: from.year, month: 12, day: 31 };
  }
  return { from: format(from.year, from.month, from.day), to: format(to.year, to.month, to.day) };
}

function parseEndpoint(value) {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return { reason: 'invalid-range' };
    return { parts: { year: value.getUTCFullYear(), month: value.getUTCMonth() + 1, day: value.getUTCDate() } };
  }
  if (typeof value !== 'string') return { reason: 'invalid-range' };
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(.*))?$/.exec(value);
  if (!match) return { reason: 'invalid-range' };
  const [year, month, day] = match.slice(1, 4).map(Number);
  const date = utcDate(year, month, day);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return { reason: 'invalid-range' };
  }
  if (match[4] !== undefined && match[4] !== '00:00:00.000' && match[4] !== '23:59:59.999') {
    return { reason: 'not-whole-days' };
  }
  return { parts: { year, month, day } };
}

function shiftDaysParts(parts, amount) {
  const date = addDays(utcDate(parts.year, parts.month, parts.day), amount);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

function shiftMonthsParts(parts, amount, keepDay) {
  const shifted = addMonths(parts.year, parts.month, amount);
  const day = keepDay ? Math.min(parts.day, daysInMonth(shifted.year, shifted.month)) : 1;
  return { year: shifted.year, month: shifted.month, day };
}

function shiftYearParts(parts) {
  return { year: parts.year - 1, month: parts.month, day: Math.min(parts.day, daysInMonth(parts.year - 1, parts.month)) };
}

function compareParts(a, b) {
  return a.year - b.year || a.month - b.month || a.day - b.day;
}

function storedKind(stored) {
  if (typeof stored !== 'string') return {};
  const words = stored.toLowerCase();
  return {
    hours: /\b(hours?|hourly|hrs?|minutes?|minutely|mins?|seconds?|secondly|secs?)\b/.test(words),
    daysOrWeeks: /\b(days?|weeks?)\b/.test(words),
    weeks: /\bweeks?\b/.test(words),
  };
}

export function earlierRange(input) {
  if (!input || typeof input !== 'object') return { reason: 'no-range' };
  const { stored, resolved, granularity, compare, today } = input;
  if (compare !== 'previous' && compare !== 'year') return { reason: 'unknown-compare' };
  if (granularity !== undefined && granularity !== null && !GRAINS.has(granularity)) {
    return { reason: 'unknown-granularity' };
  }
  if (!Array.isArray(resolved) || resolved.length !== 2) return { reason: 'no-range' };
  const from = parseEndpoint(resolved[0]);
  if (from.reason) return { reason: from.reason };
  const to = parseEndpoint(resolved[1]);
  if (to.reason) return { reason: to.reason };
  const todayParsed = parseEndpoint(today);
  if (todayParsed.reason) return { reason: todayParsed.reason };
  if (compareParts(from.parts, to.parts) > 0) return { reason: 'invalid-range' };
  if (compareParts(from.parts, todayParsed.parts) > 0) return { reason: 'future-range' };
  const kind = storedKind(stored);
  if (kind.hours) return { reason: 'not-whole-days' };

  const wholeMonths = from.parts.day === 1 && to.parts.day === daysInMonth(to.parts.year, to.parts.month);
  const monthCount = wholeMonths
    ? (to.parts.year - from.parts.year) * 12 + (to.parts.month - from.parts.month) + 1
    : 0;
  const length = Math.round((utcDate(to.parts.year, to.parts.month, to.parts.day) - utcDate(from.parts.year, from.parts.month, from.parts.day)) / 86400000) + 1;
  const byMonths = wholeMonths && !kind.daysOrWeeks;
  const byWeeks = granularity === 'week' || kind.weeks;

  let earlierFrom;
  let earlierTo;
  if (compare === 'previous') {
    if (byMonths) {
      earlierFrom = shiftMonthsParts(from.parts, -monthCount, false);
      const shiftedTo = shiftMonthsParts(to.parts, -monthCount, false);
      earlierTo = { year: shiftedTo.year, month: shiftedTo.month, day: daysInMonth(shiftedTo.year, shiftedTo.month) };
    } else {
      earlierFrom = shiftDaysParts(from.parts, -length);
      earlierTo = shiftDaysParts(to.parts, -length);
    }
  } else if (byWeeks) {
    earlierFrom = shiftDaysParts(from.parts, -364);
    earlierTo = shiftDaysParts(to.parts, -364);
  } else if (wholeMonths) {
    earlierFrom = shiftMonthsParts(from.parts, -12, false);
    const shiftedTo = shiftMonthsParts(to.parts, -12, false);
    earlierTo = { year: shiftedTo.year, month: shiftedTo.month, day: daysInMonth(shiftedTo.year, shiftedTo.month) };
  } else {
    earlierFrom = shiftYearParts(from.parts);
    earlierTo = shiftYearParts(to.parts);
  }

  let upTo = null;
  let finalTo = earlierTo;
  if (compareParts(to.parts, todayParsed.parts) > 0) {
    let capped;
    if (compare === 'previous') {
      capped = byMonths ? shiftMonthsParts(todayParsed.parts, -monthCount, true) : shiftDaysParts(todayParsed.parts, -length);
    } else if (byWeeks) {
      capped = shiftDaysParts(todayParsed.parts, -364);
    } else if (wholeMonths) {
      capped = shiftMonthsParts(todayParsed.parts, -12, true);
    } else {
      capped = shiftYearParts(todayParsed.parts);
    }
    if (compareParts(capped, finalTo) < 0) finalTo = capped;
    upTo = format(todayParsed.parts.year, todayParsed.parts.month, todayParsed.parts.day);
  }
  return {
    from: format(earlierFrom.year, earlierFrom.month, earlierFrom.day),
    to: format(finalTo.year, finalTo.month, finalTo.day),
    upTo,
  };
}

export function periodBefore(start, granularity, compare) {
  if (!GRAINS.has(granularity) || (compare !== 'previous' && compare !== 'year')) return null;
  const date = parseDate(start);
  if (!date) return null;
  const from = periodStart(date, granularity);
  if (compare === 'previous') {
    if (granularity === 'day') {
      const previous = addDays(utcDate(date.year, date.month, date.day), -1);
      return format(previous.getUTCFullYear(), previous.getUTCMonth() + 1, previous.getUTCDate());
    }
    if (granularity === 'week') {
      const previous = addDays(utcDate(from.year, from.month, from.day), -7);
      return format(previous.getUTCFullYear(), previous.getUTCMonth() + 1, previous.getUTCDate());
    }
    if (granularity === 'month') {
      const previous = addMonths(from.year, from.month, -1);
      return format(previous.year, previous.month, 1);
    }
    if (granularity === 'quarter') {
      const previous = addMonths(from.year, from.month, -3);
      return format(previous.year, previous.month, 1);
    }
    return format(from.year - 1, 1, 1);
  }
  if (granularity === 'day') {
    if (date.month === 2 && date.day === 29) return null;
    return format(date.year - 1, date.month, date.day);
  }
  if (granularity === 'week') {
    const previous = addDays(utcDate(from.year, from.month, from.day), -364);
    return format(previous.getUTCFullYear(), previous.getUTCMonth() + 1, previous.getUTCDate());
  }
  return format(from.year - 1, from.month, 1);
}
