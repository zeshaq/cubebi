export function parseRowLimit(raw: string | undefined): number {
  if (raw === undefined || raw === '') return 100;
  if (!/^(?:[1-9]\d?|100)$/.test(raw)) {
    throw new Error('CUBEBI_AI_ROW_CAP: expected an integer from 1 to 100');
  }
  return Number(raw);
}

// The signed-in user and tool input cannot change this process-wide ceiling.
export const queryRowLimit = parseRowLimit(process.env.AI_ENABLED === 'true' ? process.env.CUBEBI_AI_ROW_CAP : undefined);
