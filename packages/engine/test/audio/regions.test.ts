import { expect, test } from 'vitest';
import { NameError } from '../../src/errors.ts';
import type { Step } from '../../src/audio/playhead.ts';
import { findRegion, marksOf, RegionWatch } from '../../src/audio/regions.ts';
import type { MixerDef } from '../../src/audio/types.ts';

const MIXER: MixerDef = {
  clips: {
    'song.ogg': {
      regions: {
        verse: { from: 0, to: 4, event: 'part' },
        chorus: { from: 4, to: 6, event: 'part' },
        fill: { from: 3, to: 5, event: 'drums' },
        end: { from: 6, to: 8 },
      },
    },
    'voice.ogg': { regions: { chorus: { from: 1, to: 2 }, solo: { from: 2, to: 3 } } },
    'plain.ogg': {},
  },
  buses: {},
};

const heard = (from: number, to: number): Step => ({ from, to, isHeard: true });

/** Follows song.ogg. `+` is on entering, `-` on leaving. */
function watch(): { go: (...steps: Step[]) => string[]; end: () => string[] } {
  const watch = new RegionWatch(marksOf(['song.ogg'], MIXER, 48_000));
  const inWords = (passed: ReturnType<RegionWatch['end']>): string[] => passed.map(({ mark, entered }) => `${entered ? '+' : '-'}${mark.region}`);
  return { go: (...steps) => inWords(watch.go(steps)), end: () => inWords(watch.end()) };
}

test('a region is found by its name, in the first clip that has it', () => {
  expect(findRegion('chorus', ['voice.ogg', 'song.ogg'], MIXER)).toEqual({ name: 'chorus', from: 1, to: 2 });
  expect(findRegion('verse', ['voice.ogg', 'song.ogg'], MIXER)).toEqual({ name: 'verse', from: 0, to: 4 });
  expect(findRegion({ from: 1, to: 1.5 }, ['plain.ogg'], MIXER)).toEqual({ name: null, from: 1, to: 1.5 });
});

test('a wrong name says which there are, so that the editor can offer them', () => {
  let error: unknown;
  try {
    findRegion('Chorus', ['song.ogg'], MIXER);
  } catch (thrown) {
    error = thrown;
  }
  expect(error).toBeInstanceOf(NameError);
  expect((error as NameError).message).toBe('"song.ogg" has no region "Chorus". Its regions are: verse, chorus, fill, end');
  expect((error as NameError).unknown).toEqual({ kind: 'region', name: 'Chorus', known: ['verse', 'chorus', 'fill', 'end'], file: 'song.ogg' });
  expect(() => findRegion('chorus', ['plain.ogg'], MIXER)).toThrow('It has none. Mark it in the Audio sheet');
  expect(() => findRegion('toString', ['song.ogg'], MIXER)).toThrow('has no region "toString"');
  expect(() => findRegion({ from: 2, to: 2 }, ['song.ogg'], MIXER)).toThrow('not from 2 to 2');
  expect(() => findRegion({ from: Number.NaN, to: 2 }, ['song.ogg'], MIXER)).toThrow('not from NaN');
});

test('a clip that the project does not have is reported elsewhere', () => {
  expect(findRegion('chorus', ['gone.ogg'], MIXER)).toEqual({ name: null, from: 0, to: Infinity });
});

test('it tells what begins and what ends, with those that end first', () => {
  const { go, end } = watch();
  expect(go(heard(0, 1))).toEqual(['+verse']);
  expect(go(heard(1, 2))).toEqual([]);
  expect(go(heard(2, 4.5))).toEqual(['+fill', '-verse', '+chorus']);
  expect(go(heard(4.5, 7))).toEqual(['-fill', '-chorus']);
  expect(end()).toEqual([]);
});

test('a slow frame leaves out no region, however short', () => {
  const { go } = watch();
  expect(go(heard(0, 8))).toEqual(['+verse', '+fill', '-verse', '+chorus', '-fill', '-chorus']);
});

test('a region that repeats stays entered, and is left when the sound ends', () => {
  const { go, end } = watch();
  expect(go(heard(4, 6), heard(4, 6), heard(4, 4.5))).toEqual(['+chorus', '+fill', '-fill', '+fill', '-fill', '+fill']);
  expect(end()).toEqual(['-chorus', '-fill']);
  expect(end()).toEqual([]);
});

test('the silence before a start enters nothing', () => {
  const { go } = watch();
  expect(go({ from: 2, to: 4, isHeard: false })).toEqual([]);
  expect(go(heard(4, 4.1))).toEqual(['+chorus', '+fill']);
});

test('only regions with an event are watched, on whole samples', () => {
  const marks = marksOf(['song.ogg', 'song.ogg', 'voice.ogg'], MIXER, 48_000);
  expect(marks.map(({ clip, region }) => `${clip} ${region}`)).toEqual(['song.ogg verse', 'song.ogg chorus', 'song.ogg fill']);
  const odd = marksOf(['a.ogg'], { clips: { 'a.ogg': { regions: { a: { from: 0.10001, to: 1, event: 'x' } } } }, buses: {} }, 44_100);
  expect(odd[0]!.from * 44_100).toBeCloseTo(4410, 9);
});
