const MAX_COLUMNS = 200;
const MAX_CELLS = 1000000;

function valueOf(row, key) {
  return Object.hasOwn(row, key) ? row[key] : undefined;
}

// A missing field differs from a null in an explicitly answered row.
function encodeValues(values) {
  return JSON.stringify(values.map(v => v === undefined ? [] : [v]));
}

export function pivotRows(rows, rowKeys, pivotKeys, measureCount) {
  const list = Array.isArray(rows) ? rows : [];
  const rowFields = Array.isArray(rowKeys) ? rowKeys : [];
  const pivotFields = Array.isArray(pivotKeys) ? pivotKeys : [];
  const measures = Number.isInteger(measureCount) && measureCount > 0 ? measureCount : 1;

  const groups = [];
  const byRowValues = new Map();
  const headings = [];
  const seenHeadings = new Set();

  for (const row of list) {
    const values = rowFields.map((key) => valueOf(row, key));
    const pivotValues = pivotFields.map((key) => valueOf(row, key));

    let group = byRowValues.get(encodeValues(values));
    if (!group) {
      group = { values, cells: new Map() };
      byRowValues.set(encodeValues(values), group);
      groups.push(group);
    }

    const cellKey = JSON.stringify(pivotValues);
    if (group.cells.has(cellKey)) {
      return { error: `Duplicate pivot cell. Select another field.` };
    }

    const headingKey = cellKey;
    if (!seenHeadings.has(headingKey)) {
      seenHeadings.add(headingKey);
      headings.push(pivotValues);
      if (headings.length * measures > MAX_COLUMNS) {
        return { error: `Pivot would create ${headings.length * measures} result columns, more than the limit of ${MAX_COLUMNS}.` };
      }
    }

    if (groups.length * headings.length * measures > MAX_CELLS) {
      return { error: `Pivot would create ${groups.length * headings.length * measures} cells, more than the limit of ${MAX_CELLS}.` };
    }

    group.cells.set(cellKey, row);
  }

  return { groups, headings };
}
