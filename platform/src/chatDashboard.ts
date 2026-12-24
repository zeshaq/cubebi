import { HttpError } from './errors.js';
import { onlyKeys, type Body } from './validate.js';

function bad(): never {
  throw new HttpError(400, 'Invalid chat dashboard');
}
function fields(value: unknown, keys: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) bad();
  const body = value as Body;
  onlyKeys(body, keys);
  return body;
}
function text(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || Array.from(value).length > 120 || /[\p{Cc}\p{Cs}]/u.test(value))
    bad();
  return value;
}
export function parseChatDashboard(value: unknown) {
  if (value === undefined) return undefined;
  const { title, tiles, controls } = fields(value, ['title', 'tiles', 'controls']);
  if (!Array.isArray(tiles) || tiles.length > 40 || !Array.isArray(controls) || controls.length > 20) bad();
  return {
    title: text(title),
    tiles: tiles.map(text),
    controls: controls.map((item: unknown) => {
      const { label, value } = fields(item, ['label', 'value']);
      return { label: text(label), value: text(value) };
    }),
  };
}
