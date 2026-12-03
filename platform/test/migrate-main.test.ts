import { expect, it, vi } from 'vitest';

// The entry file of cubebi-migrate must run the runner whatever path it was started by, and exit with its status.
const { main } = vi.hoisted(() => ({ main: vi.fn(() => Promise.resolve(3)) }));
vi.mock('../src/migrate.js', () => ({ main }));

it('always calls main() once and exits with its status', async () => {
  const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
  await import('../src/migrate-main.js');
  await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(3));
  expect(main).toHaveBeenCalledTimes(1);
  expect(main).toHaveBeenCalledWith();
});
