import { expect, test } from 'vitest';
import { TempoMap } from '../../src/audio/tempo.ts';

test('beats come evenly from the first one on', () => {
  const tempo = new TempoMap({ bpm: 120, firstBeat: 0.25 });
  expect([0.25, 1.25, 2.5].map((time) => tempo.beatAt(time))).toEqual([0, 2, 4.5]);
  expect([0, 2, 4.5].map((beat) => tempo.timeOf(beat))).toEqual([0.25, 1.25, 2.5]);
  // Before it, they count backwards, for a countdown.
  expect(tempo.beatAt(-0.75)).toBe(-2);
  expect(tempo.timeOf(-2)).toBe(-0.75);
  expect([-4, 0, 4, 6].map((beat) => tempo.barAt(beat))).toEqual([-1, 0, 1, 1.5]);
  expect(tempo.timeOfBar(2)).toBe(4.25);
});

test('the tempo changes at a beat, or at a time', () => {
  const tempo = new TempoMap({ bpm: 120, changes: [{ beat: 8, bpm: 60 }, { time: 6, bpm: 240 }] });
  expect([3, 4, 5, 6, 7].map((time) => tempo.beatAt(time))).toEqual([6, 8, 9, 10, 14]);
  expect([6, 8, 9, 10, 14].map((beat) => tempo.timeOf(beat))).toEqual([3, 4, 5, 6, 7]);
  expect([0, 4, 5.9, 6].map((time) => tempo.bpmAt(time))).toEqual([120, 60, 60, 240]);
});

test('a change of the beats in a bar begins a new bar', () => {
  const tempo = new TempoMap({ bpm: 60, changes: [{ beat: 6, bpm: 60, beatsPerBar: 3 }, { beat: 12, bpm: 120 }] });
  // The second bar is cut short after two beats.
  expect([0, 4, 6, 9, 12].map((beat) => tempo.barAt(beat))).toEqual([0, 1, 2, 3, 4]);
  expect([1, 2, 3, 4, 5].map((bar) => tempo.timeOfBar(bar))).toEqual([4, 6, 9, 12, 13.5]);
});

test('it knows the next beat and bar, also over a change', () => {
  const tempo = new TempoMap({ bpm: 120, firstBeat: 0.25, changes: [{ beat: 6, bpm: 60 }] });
  expect([-3, 0.2, 0.25, 0.7, 3.24, 3.25, 3.3].map((time) => tempo.timeOfNext('beat', time))).toEqual([0.25, 0.25, 0.75, 0.75, 3.25, 4.25, 4.25]);
  expect([-Infinity, 0.25, 2.3, 5.5].map((time) => tempo.timeOfNext('bar', time))).toEqual([0.25, 2.25, 5.25, 9.25]);
});

test('beats and bars between two times are found once, whatever the frames are', () => {
  const tempo = new TempoMap({ bpm: 174, firstBeat: 0.1, changes: [{ beat: 7, bpm: 133 }] });
  for (const every of [1, 0.25, 3]) {
    const found: number[] = [];
    let time = 0.1;
    for (let frame = 1; time < 20; frame++) {
      const next = 0.1 + frame / 144.3;
      found.push(...tempo.beatsBetween(time, next, every));
      time = next;
    }
    expect(found).toEqual(Array.from({ length: found.length }, (_, i) => i * every));
    expect(found.length).toBe(Math.floor(tempo.beatAt(time) / every) + 1);
  }
  expect(tempo.beatsBetween(0.1, 0.1, 1)).toEqual([]);
  // The countdown before the first one.
  expect(tempo.beatsBetween(-1, 0.1, 1)).toEqual([-3, -2, -1]);
  expect(tempo.barsBetween(0.1, 5)).toEqual([0, 1, 2, 3]);
});

test.each([
  [{ bpm: 0 }, 'bpm must be a positive number, not 0'],
  [{ bpm: 100, beatsPerBar: 2.5 }, 'beatsPerBar must be a whole number from 1 on, not 2.5'],
  [{ bpm: 100, changes: [{ beat: 4, bpm: -1 }] }, 'changes[0].bpm must be a positive number, not -1'],
  [{ bpm: 100, changes: [{ beat: 8, bpm: 90 }, { beat: 4, bpm: 80 }] }, 'changes[1] comes before the one in front of it'],
  [{ bpm: 100, changes: [{ bpm: 90 } as never] }, 'changes[0] needs a "beat" or a "time"'],
])('mistakes are found: %o', (tempo, message) => {
  expect(() => new TempoMap(tempo)).toThrow(message);
});
