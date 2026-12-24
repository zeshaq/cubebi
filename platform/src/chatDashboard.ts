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
  const { title, tiles, controls, fields: members } = fields(value, ['title', 'tiles', 'controls', 'fields']);
  if (!Array.isArray(tiles) || tiles.length > 40 || !Array.isArray(controls) || controls.length > 20) bad();
  if (members !== undefined && (!Array.isArray(members) || members.length !== tiles.length)) bad();
  return {
    ...(members !== undefined && {
      fields: members.map((names: unknown) => {
        if (!Array.isArray(names) || names.length > 8) bad();
        return names.map((name: unknown) => {
          const field = text(name);
          if (!/^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$/.test(field)) bad();
          return field;
        });
      }),
    }),
    title: text(title),
    tiles: tiles.map(text),
    controls: controls.map((item: unknown) => {
      const { label, value } = fields(item, ['label', 'value']);
      return { label: text(label), value: text(value) };
    }),
  };
}
