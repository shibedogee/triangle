import { expect, test } from 'vitest';
import { Playhead } from '../../src/audio/playhead.ts';

test('it stands at its place until the sound gets going, and then moves with it', () => {
  const head = new Playhead();
  head.jump(10, 4, 1);
  expect([9, 10, 10.5, 12].map((at) => head.at(at))).toEqual([4, 4, 4.5, 6]);
});

test('a change of speed counts from its moment on, and not before', () => {
  const head = new Playhead();
  head.jump(0, 0, 1);
  head.setSpeed(2, 1.5);
  head.setSpeed(4, 0.5);
  expect([1, 2, 3, 4, 6].map((at) => head.at(at))).toEqual([1, 2, 3.5, 5, 6]);
  // One that comes sooner takes the place of those after it.
  head.setSpeed(3, 1);
  expect([3, 5].map((at) => head.at(at))).toEqual([3.5, 5.5]);
});

test('it stops at a place and goes on from there', () => {
  const head = new Playhead();
  head.jump(0, 0, 2);
  head.stand(3);
  expect([0, 100].map((at) => head.at(at))).toEqual([3, 3]);
  expect(head.whenAt(5, 0)).toBeNull();
  head.jump(20, 3, 2);
  expect(head.at(21)).toBe(5);
});

test('it repeats after its length, but not what comes before the start', () => {
  const head = new Playhead();
  head.repeat(8, 0);
  head.jump(0, -2, 1);
  expect([1, 2, 9, 10, 11, 19].map((at) => head.at(at))).toEqual([-1, 0, 7, 0, 1, 1]);
  // From then on it goes to the end, from where it is in this round.
  head.repeat(null, 19);
  expect([19, 28].map((at) => head.at(at))).toEqual([1, 10]);
});

test('it knows when it comes to a place', () => {
  const head = new Playhead();
  head.jump(10, 0, 1);
  head.setSpeed(12, 2);
  expect(head.whenAt(1, 0)).toBe(11);
  expect(head.whenAt(6, 0)).toBe(14);
  // It is past that already, and doesn't repeat.
  expect(head.whenAt(1, 11.5)).toBeNull();
  head.repeat(8, 11.5);
  expect(head.whenAt(1, 11.5)).toBe(15.5);
  // Each time around, also a long time later.
  expect(head.whenAt(1, 15.6)).toBe(19.5);
  // Places after the end never come.
  expect(head.whenAt(9, 0)).toBeNull();
});

test('many changes of speed, one in each frame, are not kept for ever', () => {
  const head = new Playhead();
  head.jump(0, 0, 1);
  for (let i = 1; i <= 10_000; i++) {
    head.setSpeed(i / 60, 1 + (i % 2));
    head.forget(i / 60 - 1);
  }
  expect(head.size).toBeLessThan(70);
  expect(head.at(10_000 / 60)).toBeCloseTo((10_000 / 60) * 1.5, 1);
});
