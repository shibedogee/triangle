/** What the editor says about the scripts while they are built again and again. */
import { signal } from '@preact/signals';
import { ScriptBuildError } from '@triangle/scripts';
import { expect, test, vi } from 'vitest';

const ends: ((result: object | Error) => void)[] = [];
vi.mock('esbuild-wasm', () => ({ initialize: async () => {} }));
vi.mock('../src/scripts/module.ts', () => ({ loadModule: async () => ({ loadScript: async () => ({}) }), Places: class {} }));
vi.mock('@triangle/scripts', async (original) => ({
  ...(await original<object>()),
  buildScripts: () => new Promise((resolve, reject) => { ends.push((result) => (result instanceof Error ? reject(result) : resolve(result))); }),
}));

const { build, buildCount, isBuilding, problems, scriptsChanged } = await import('../src/scripts/build.ts');
const { beforeClose, project } = await import('../src/state.ts');

const GOOD = { code: '', map: '', warnings: [], ignored: [] };
const BAD = new ScriptBuildError([{ path: 'scripts/a.ts', line: 1, column: 1, message: 'Expected ";"', text: 'let 1' } as never]);
const started = (count: number) => vi.waitFor(() => expect(ends).toHaveLength(count));

test('only the newest build says what is wrong, also when an older one ends later', async () => {
  project.value = { paths: signal([]), text: () => null } as never;
  const older = build();
  await started(1);
  scriptsChanged();
  const newer = build();
  await started(2);
  ends[1]!(BAD);
  await expect(newer).rejects.toBe(BAD);
  expect([problems.value, isBuilding.value]).toEqual([BAD.problems, false]);
  ends[0]!(GOOD);
  await older;
  expect([problems.value, isBuilding.value, buildCount.value]).toEqual([BAD.problems, false, 0]);

  // The other way round: until the newest is ready, it is still being built.
  scriptsChanged();
  const third = build();
  await started(3);
  scriptsChanged();
  const fourth = build();
  await started(4);
  ends[2]!(BAD);
  await expect(third).rejects.toBe(BAD);
  expect(isBuilding.value).toBe(true);
  ends[3]!(GOOD);
  await fourth;
  expect([problems.value, isBuilding.value, buildCount.value]).toEqual([[], false, 1]);
});

test('a build that ends after its project was closed says nothing', async () => {
  scriptsChanged();
  const built = build();
  await started(5);
  for (const close of beforeClose) close();
  ends[4]!(BAD);
  await expect(built).rejects.toBe(BAD);
  expect([problems.value, isBuilding.value]).toEqual([[], false]);
});
