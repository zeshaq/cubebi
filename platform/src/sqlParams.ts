// SQL parameter descriptors (saved on a report) and actual bindings (sent with a statement). Values are always
// literals: the type `expr`, which Cube reads as SQL, is never allowed.
import { HttpError } from './errors.js';

export type SqlParamType = 'string' | 'number' | 'time' | 'boolean';

const TYPES: readonly SqlParamType[] = ['string', 'number', 'time', 'boolean'];
const MAX_PARAMS = 20;
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const TIME = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

function bad(message: string): never {
  throw new HttpError(400, message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTime(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const m = TIME.exec(value);
  if (!m) return false;
  const [, year, month, day, hour, minute, second] = m;
  const days = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
  if (Number(month) < 1 || Number(month) > 12 || Number(day) < 1 || Number(day) > days) return false;
  if (hour !== undefined && (Number(hour) > 23 || Number(minute) > 59 || (second !== undefined && Number(second) > 59)))
    return false;
  return !Number.isNaN(Date.parse(value));
}

function valueMatches(type: SqlParamType, value: unknown): boolean {
  switch (type) {
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'time':
      return isTime(value);
  }
}

function checkName(value: unknown, where: string): string {
  if (typeof value !== 'string' || !NAME.test(value)) bad(`${where}.name must be a valid parameter name`);
  return value;
}

function checkType(value: unknown, where: string): SqlParamType {
  if (value === 'expr') bad(`${where}.type must not be expr`);
  if (typeof value !== 'string' || !TYPES.includes(value as SqlParamType))
    bad(`${where}.type must be string, number, time or boolean`);
  return value as SqlParamType;
}

function checkList(value: unknown, kind: 'params' | 'bindings'): unknown[] {
  if (!Array.isArray(value)) bad(`${kind} must be an array`);
  if (value.length > MAX_PARAMS) bad(`${kind} must contain at most ${MAX_PARAMS} entries`);
  return value;
}

function checkEntry(
  entry: unknown,
  where: string,
  allowed: readonly string[],
  seen: Set<string>,
): Record<string, unknown> {
  if (!isRecord(entry)) bad(`${where} must be an object`);
  if (Object.keys(entry).some((k) => !allowed.includes(k))) bad(`${where} has an unknown key`);
  const name = checkName(entry.name, where);
  if (seen.has(name)) bad(`${where}.name must be unique`);
  seen.add(name);
  return entry;
}

/** A saved report's parameter descriptors: `{ name, type, label?, default? }`, at most 20, names unique. */
export function validateParams(value: unknown): void {
  const entries = checkList(value, 'params');
  const seen = new Set<string>();
  entries.forEach((entry, i) => {
    const where = `params[${i}]`;
    const record = checkEntry(entry, where, ['name', 'type', 'label', 'default'], seen);
    const type = checkType(record.type, where);
    if (Object.hasOwn(record, 'label') && typeof record.label !== 'string') bad(`${where}.label must be a string`);
    if (Object.hasOwn(record, 'default') && !valueMatches(type, record.default))
      bad(`${where}.default must be a ${type}`);
  });
}

/** Actual bindings sent with a statement: `{ name, type, value }`, at most 20, names unique, values typed. */
export function validateBindings(value: unknown): void {
  const entries = checkList(value, 'bindings');
  const seen = new Set<string>();
  entries.forEach((entry, i) => {
    const where = `bindings[${i}]`;
    const record = checkEntry(entry, where, ['name', 'type', 'value'], seen);
    const type = checkType(record.type, where);
    if (!Object.hasOwn(record, 'value')) bad(`${where}.value is required`);
    if (!valueMatches(type, record.value)) bad(`${where}.value must be a ${type}`);
  });
}
