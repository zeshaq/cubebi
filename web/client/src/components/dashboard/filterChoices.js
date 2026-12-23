import { todayIn } from '../result/periods.js';
import { DATE_RANGES } from '../../format.js';

const OPERATORS = {
  string: ['equals', 'notEquals', 'contains', 'notContains', 'startsWith', 'notStartsWith', 'endsWith', 'notEndsWith', 'set', 'notSet'],
  number: ['equals', 'notEquals', 'gt', 'gte', 'lt', 'lte', 'set', 'notSet'],
  boolean: ['equals', 'notEquals', 'set', 'notSet'],
  time: ['inDateRange', 'notInDateRange', 'beforeDate', 'afterDate', 'beforeOrOnDate', 'afterOrOnDate', 'set', 'notSet'],
};

export function operatorsFor(type) {
  return Object.prototype.hasOwnProperty.call(OPERATORS, type) ? [...OPERATORS[type]] : [];
}

const iso = (year, month, day) =>
  `${String(year).padStart(4, '0')}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

const lastDay = (year, month) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

const shiftedMonth = (year, month, amount) => {
  const total = year * 12 + month + amount;
  return [Math.floor(total / 12), ((total % 12) + 12) % 12];
};

const firstOf = (year, month) => iso(year, month, 1);
const lastOf = (year, month) => iso(year, month, lastDay(year, month));

export function relativeDates(name, now = new Date(), timeZone) {
  if (!DATE_RANGES.includes(name)) return null;
  const instant = now instanceof Date ? now : new Date(now);
  const dayInZone = timeZone && todayIn(timeZone, instant);
  if (timeZone && !dayInZone) return null;
  const date = timeZone ? new Date(dayInZone + 'T00:00:00Z') : instant;
  if (Number.isNaN(date.getTime())) return null;
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const shiftedDay = (amount) => {
    const shifted = new Date(Date.UTC(year, month, day + amount));
    return iso(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
  };
  switch (name) {
    case 'last 7 days': return [shiftedDay(-7), shiftedDay(-1)];
    case 'last 30 days': return [shiftedDay(-30), shiftedDay(-1)];
    case 'last 90 days': return [shiftedDay(-90), shiftedDay(-1)];
    case 'last 12 months': {
      const [startYear, startMonth] = shiftedMonth(year, month, -12);
      const [endYear, endMonth] = shiftedMonth(year, month, -1);
      return [firstOf(startYear, startMonth), lastOf(endYear, endMonth)];
    }
    case 'this month': return [firstOf(year, month), lastOf(year, month)];
    case 'this quarter': {
      const startMonth = month - (month % 3);
      return [firstOf(year, startMonth), lastOf(year, startMonth + 2)];
    }
    case 'this year': return [iso(year, 0, 1), iso(year, 11, 31)];
    case 'last month': {
      const [prevYear, prevMonth] = shiftedMonth(year, month, -1);
      return [firstOf(prevYear, prevMonth), lastOf(prevYear, prevMonth)];
    }
    case 'last quarter': {
      const startMonth = month - (month % 3) - 3;
      const [startYear, normalizedStart] = shiftedMonth(year, startMonth, 0);
      return [firstOf(startYear, normalizedStart), lastOf(startYear, normalizedStart + 2)];
    }
    case 'last year': return [iso(year - 1, 0, 1), iso(year - 1, 11, 31)];
    default: return null;
  }
}
