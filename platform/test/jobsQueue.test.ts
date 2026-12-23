import { readFileSync } from 'node:fs';
import { getConstructionPlans } from 'pg-boss';
import { expect, it } from 'vitest';

it('uses the pinned pg-boss schema inside the migration runner transaction', () => {
  const sql = readFileSync(new URL('../migrations/0015_job_queue.sql', import.meta.url), 'utf8');
  const plan = getConstructionPlans('cubebi_jobs')
    .trim()
    .replace(/^BEGIN;/, '')
    .replace(/COMMIT;$/, '')
    .replace(/[ \t]+$/gm, '')
    .trim();
  expect(sql.split('DROP SCHEMA IF EXISTS cubebi_jobs CASCADE;\n')[1]?.split('\nCOMMENT ON SCHEMA')[0]).toBe(plan);
});
