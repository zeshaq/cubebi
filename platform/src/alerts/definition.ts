import type { AlertRule } from './target.js';
import { HttpError } from '../errors.js';
import type { Body } from '../validate.js';

function invalid(): never {
  throw new HttpError(400, 'Invalid alert condition');
}

function exactKeys(value: Body, keys: readonly string[]): void {
  if (Object.keys(value).length !== keys.length || !keys.every((key) => Object.hasOwn(value, key))) {
    invalid();
  }
}

function object(v: unknown): Body {
  if (!v || typeof v !== 'object' || Array.isArray(v)) invalid();
  return v as Body;
}

function parseRule(value: unknown): AlertRule {
  const rule = object(value);
  const { kind, is, line, direction, percent } = rule;
  switch (kind) {
    case 'level':
      exactKeys(rule, ['kind', 'is', 'line']);
      if ((is !== 'above' && is !== 'below') || typeof line !== 'number' || !Number.isFinite(line)) invalid();
      return { kind, is, line };
    case 'change':
      exactKeys(rule, ['kind', 'direction', 'percent']);
      if (
        (direction !== 'rise' && direction !== 'fall' && direction !== 'either') ||
        typeof percent !== 'number' ||
        !Number.isFinite(percent) ||
        percent <= 0
      )
        invalid();
      return { kind, direction, percent };
    case 'unusual':
      exactKeys(rule, ['kind']);
      return { kind };
    default:
      invalid();
  }
}

export function parseAlert(body: unknown, measures: readonly string[]) {
  const data = object(body);
  exactKeys(data, ['measure', 'rule']);
  const { measure, rule } = data;
  if (typeof measure !== 'string' || measure.length > 255 || !measures.includes(measure))
    throw new HttpError(400, 'Choose a measure from this report');
  return { measure, rule: parseRule(rule) };
}
