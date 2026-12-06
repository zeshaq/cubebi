// Percentages for the roadmap progress page (task 1.8.5; plan docs/plans/1.8-documentation.md, package 2).
//
// Kept apart from roadmap.data.mts so that it loads without VitePress: the rounding cases run on it alone with plain
// Node. It imports nothing.

// Rounded down, in integer arithmetic: Math.floor(100 * done / total), so 29 of 50 is 58 (not 57, as
// Math.floor(done / total * 100) gives) and 99.6 % shows as 99. It is 100 only when done equals total. A total of 0
// has no percentage: null.
export function percent(done: number, total: number): number | null {
  if (!Number.isSafeInteger(done) || !Number.isSafeInteger(total) || done < 0 || total < 0 || done > total)
    throw new Error(`[roadmap progress] cannot take a percentage of ${done} done of ${total}`)
  if (total === 0) return null
  return Math.floor((100 * done) / total)
}

// The percentage as the page shows it: "58 %", or "–" when the total is 0.
export function percentText(done: number, total: number): string {
  const p = percent(done, total)
  return p === null ? '–' : `${p} %`
}
