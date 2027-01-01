export const readerLimit = 19;

const identifier = value => typeof value === 'string' && value.length > 0 && value === value.trim();
const person = ({ sub, username }) => ({ sub, username });
const duplicate = (readers, candidate) => readers.some(reader =>
  reader.sub === candidate.sub || (candidate.username !== null && reader.username === candidate.username));

function validList(readers, allowUnknown = false) {
  if (!Array.isArray(readers) || readers.length > readerLimit) return false;
  const seen = [];
  for (const reader of readers) {
    if (!identifier(reader?.sub) || !(identifier(reader.username) || (allowUnknown && reader.username === null)) ||
        duplicate(seen, reader)) return false;
    seen.push(reader);
  }
  return true;
}

export function readerProblem(readers, candidate, username, owner) {
  if (!identifier(owner)) return 'Reopen the schedule to check your account.';
  if (!validList([candidate]) || candidate.username !== username) return 'No matching username found.';
  if (candidate.sub === owner) return 'You already receive this delivery.';
  if (duplicate(readers, candidate)) return 'This person is already on the list.';
  if (readers.length >= readerLimit) return 'The list is full.';
  return '';
}

export function readerForm(data) {
  const { readerId = null, readers } = data.delivery ?? {};
  if (readerId === null && readers == null) return { readerId, readers: [] };
  // A hidden list is never an instruction to remove everyone. Only an explicit
  // removal can turn this null into an empty draft for a saved approval.
  const known = validList(readers, true) && (readerId === null || readers.length > 0);
  return { readerId, readers: known ? readers.map(person) : null };
}

export function readerState(data, draft) {
  const saved = readerForm(data);
  const { readerId } = draft;
  const stale = saved.readerId !== readerId;
  const approved = Number.isSafeInteger(readerId) && readerId > 0;
  const invalid = readerId === null ? saved.readers?.length !== 0 : !approved;
  const available = data.readersEnabled === true && saved.readers !== null;
  // An account can disappear during polling without a change to the list ID.
  // Do not show or send its old username even if it remains in the draft.
  const hidden = !available && approved && draft.readers?.length > 0;
  const readers = !hidden && validList(draft.readers, true) ? draft.readers.map(({ sub, username }) => {
    const unknown = saved.readers?.some(reader => reader.sub === sub && reader.username === null);
    return { sub, username: unknown ? null : username };
  }) : null;
  const empty = readers?.length === 0;
  const changed = !readers || !saved.readers ? readers !== saved.readers :
    readers.length !== saved.readers.length || readers.some(({ sub, username }, index) =>
      sub !== saved.readers[index].sub || username !== saved.readers[index].username);
  const valid = !stale && !invalid && (empty || (available && readers?.every(reader => reader.username !== null)));
  const revision = approved ? { readerId } : {};
  return {
    stale, invalid, available, changed, readers,
    put: !valid ? null : approved || !empty ? { ...revision, readers } : {},
    now: valid && !changed ? revision : null,
  };
}
