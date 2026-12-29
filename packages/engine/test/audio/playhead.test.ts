import { expect, test } from 'vitest';
import { Playhead, type Section, type State, WHOLE } from '../../src/audio/playhead.ts';

const at = (place: number, parts: Partial<State> = {}): State => ({ place, section: WHOLE, repeats: false, first: 0, ...parts });

const part = (from: number, to: number, name: string | null = null): Section => ({ name, from, to });

const SONG = part(0, 8);

/** From, to, and `-` in place of what isn't heard. */
const told = (head: Playhead, after: number, until: number): string[] =>
  head.steps(after, until).map(({ from, to, isHeard }) => `${isHeard ? '' : '- '}${from} to ${to}`);

test('it stands at its place until the sound gets going, and then moves with it', () => {
  const head = new Playhead();
  head.jump(10, 1, at(4));
  expect([9, 10, 10.5, 12].map((moment) => head.at(moment))).toEqual([4, 4, 4.5, 6]);
});

test('a change of speed counts from its moment on, and not before', () => {
  const head = new Playhead();
  head.jump(0, 1, at(0));
  head.change(2, { speed: 1.5 });
  head.change(4, { speed: 0.5 });
  expect([1, 2, 3, 4, 6].map((moment) => head.at(moment))).toEqual([1, 2, 3.5, 5, 6]);
  // One that comes sooner takes the place of those after it.
  head.change(3, { speed: 1 });
  expect([3, 5].map((moment) => head.at(moment))).toEqual([3.5, 5.5]);
});

test('it stops at a place and goes on from there', () => {
  const head = new Playhead();
  head.jump(0, 2, at(0));
  head.stand(at(3));
  expect([0, 100].map((moment) => head.at(moment))).toEqual([3, 3]);
  expect(head.whenAt(5, 0)).toBeNull();
  head.jump(20, 2, at(3));
  expect(head.at(21)).toBe(5);
});

test('it repeats after its length, but not what comes before the start', () => {
  const head = new Playhead();
  head.jump(0, 1, at(-2, { section: SONG, repeats: true }));
  expect([1, 2, 9, 10, 11, 19].map((moment) => head.at(moment))).toEqual([-1, 0, 7, 0, 1, 1]);
  // From then on it goes to the end, from where it is in this round.
  head.change(19, { repeats: false });
  expect([19, 28].map((moment) => head.at(moment))).toEqual([1, 8]);
});

test('it knows when it comes to a place', () => {
  const head = new Playhead();
  head.jump(10, 1, at(0, { section: SONG }));
  head.change(12, { speed: 2 });
  expect(head.whenAt(1, 0)).toBe(11);
  expect(head.whenAt(6, 0)).toBe(14);
  // It is past that already, and doesn't repeat.
  expect(head.whenAt(1, 11.5)).toBeNull();
  head.jump(10, 1, at(0, { section: SONG, repeats: true }));
  head.change(12, { speed: 2 });
  expect(head.whenAt(1, 11.5)).toBe(15.5);
  // Each time around, also a long time later.
  expect(head.whenAt(1, 15.6)).toBe(19.5);
  // Places after the end never come.
  expect(head.whenAt(9, 0)).toBeNull();
});

test('a section repeats by itself, also one that is entered in the middle or before its start', () => {
  const head = new Playhead();
  const section = part(3, 5, 'chorus');
  head.jump(0, 1, at(4, { section, repeats: true, first: 4 }));
  expect([0, 0.5, 1, 2, 3].map((moment) => head.at(moment))).toEqual([4, 4.5, 3, 4, 3]);
  expect(head.whenAt(3.5, 0)).toBe(1.5);
  // What is outside of it never comes.
  expect([head.whenAt(2, 0), head.whenAt(6, 0)]).toEqual([null, null]);
  head.jump(0, 1, at(1, { section, repeats: true, first: 3 }));
  expect([1, 2, 4].map((moment) => head.at(moment))).toEqual([2, 3, 3]);
});

test('it goes from one section to the next, and forgets a plan', () => {
  const head = new Playhead();
  head.jump(0, 1, at(0, { section: part(0, 4, 'intro') }));
  head.goTo(4, part(6, 7, 'loop'), true);
  expect([3.5, 4, 4.5, 5.25].map((moment) => [head.at(moment), head.stateAt(moment).section.name])).toEqual([[3.5, 'intro'], [6, 'loop'], [6.5, 'loop'], [6.25, 'loop']]);
  expect(head.whenAt(6.5, 0)).toBe(4.5);
  head.dropAfter(2);
  expect(head.at(9)).toBe(4);
});

test('nothing is heard before the first place, until it has been there', () => {
  const head = new Playhead();
  head.jump(0, 1, at(2, { section: SONG, repeats: true, first: 3 }));
  expect(told(head, 0, 2)).toEqual(['- 2 to 3', '3 to 4']);
  // In the next round it is.
  expect(told(head, 5, 8)).toEqual(['7 to 8', '0 to 2']);
  expect([head.stateAt(0.5).first, head.stateAt(7).first]).toEqual([3, -Infinity]);
});

test('it tells the places on its way, each once', () => {
  const head = new Playhead();
  head.jump(10, 2, at(0, { section: SONG }));
  head.goTo(12, part(2, 3), true);
  expect(told(head, 0, 10)).toEqual([]);
  expect(told(head, 0, 11)).toEqual(['0 to 2']);
  // Over the change, and around the end of the section several times in one step.
  expect(told(head, 11, 13.25)).toEqual(['2 to 4', '2 to 3', '2 to 3', '2 to 2.5']);
  expect(told(head, 13.25, 13.25)).toEqual([]);
});

test('it tells nothing while it stands, and stops at the end', () => {
  const head = new Playhead();
  head.stand(at(2, { section: SONG }));
  expect(told(head, 0, 5)).toEqual([]);
  head.jump(0, 1, at(7, { section: SONG }));
  expect(told(head, 0, 5)).toEqual(['7 to 8']);
  expect(told(head, 5, 6)).toEqual([]);
});

test('a very long frame of a very short section ends', () => {
  const head = new Playhead();
  head.jump(0, 1, at(0, { section: part(0, 1 / 48_000), repeats: true }));
  expect(told(head, 0, 60).length).toBeLessThan(200);
});

test('many changes of speed, one in each frame, are not kept for ever', () => {
  const head = new Playhead();
  head.jump(0, 1, at(0));
  for (let i = 1; i <= 10_000; i++) {
    head.change(i, { speed: 1 + (i % 2) });
    head.forget(i - 5);
  }
  expect(head.size).toBeLessThan(10);
  // Half of the seconds count twice.
  expect(head.at(10_000)).toBe(1 + 9_999 + 5_000);
});
