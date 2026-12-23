// Cube substitutes zero even for a null sent by an access policy. Its default
// uses ??, so fillWithValue: null would still produce a zero. A private token
// cannot collide with a value returned as JSON. SQL tables ignore this option.
const missing = Symbol('missing measure');

export function tableRows(resultSet) {
  return resultSet.tablePivot({ fillWithValue: missing });
}

export function tableValue(row, key) {
  const value = Object.hasOwn(row, key) ? row[key] : undefined;
  return value === missing ? null : value;
}
