import { Audio, Input, Node2D, type Song, Time } from 'incline';
import { expect, test } from 'vitest';
import { MemorySettings } from '../../src/runtime/save.ts';
import { FakeAudio, startTestGame, type TestSetup } from './fakes.ts';

const CLIPS = { 'songs/band.ogg': { bpm: 120, firstBeat: 0.5 }, 'songs/voice.ogg': {}, 'tick.wav': {} };

/** A game that waits for `advance`, in which a frame moves the sound that is heard by `seconds`. */
async function startSong(setup: TestSetup = {}) {
  const audio = new FakeAudio();
  const started = await startTestGame({
    nodes: [{ name: 'Stage' }],
    project: { files: Object.keys(CLIPS), audio: { clips: CLIPS }, input: { actions: { left: { kind: 'button', bindings: ['KeyA'] }, right: { kind: 'button', bindings: ['KeyD'] } } } },
    files: Object.fromEntries(Object.keys(CLIPS).map((name) => [name, ''])),
    platform: { createAudio: async () => audio },
    ...setup,
  });
  const { game, clock } = started;
  const play = (seconds: number): void => {
    audio.heard += seconds;
    clock.time += seconds * 1000;
    game.advance(1 / 60);
  };
  return { ...started, audio, play };
}

const begin = (options?: Parameters<typeof Audio.playSynced>[1]): Song => Audio.playSynced(['band.ogg', { clip: 'voice.ogg', bus: 'Voices', name: 'singer' }], options);

test('tracks start together and are found by their name', async () => {
  const { audio, play, game } = await startSong();
  const song = begin({ speed: 1.5, delay: 2 });
  expect(audio.songs[0]!.options).toEqual({ speed: 1.5, delay: 2 });
  expect(song.tracks.map(({ clip }) => clip)).toEqual(['songs/band.ogg', 'songs/voice.ogg']);
  expect(song.track('singer')).toBe(song.tracks[1]);
  expect(song.track('band.ogg')).toBe(song.tracks[0]);
  expect(() => song.track('drums')).toThrow('This song has no track "drums". Its tracks are: ');
  play(0.5);
  expect([song.time, song.duration, song.playing]).toEqual([-1.5, 8, true]);
  song.time = 3;
  expect(song.time).toBe(3);
  song.stop();
  expect(song.playing).toBe(false);
  game.destroy();
});

test('it counts beats and bars by the tempo of its first clip that has one, or its own', async () => {
  const { play, game } = await startSong();
  const song = begin();
  play(3);
  expect([song.beat, song.bar, song.bpm]).toEqual([5, 1.25, 120]);
  expect([song.beatToTime(4), song.timeToBeat(2.5)]).toEqual([2.5, 4]);
  const other = Audio.playSynced(['voice.ogg'], { tempo: { bpm: 60, beatsPerBar: 3 } });
  play(3);
  expect([other.beat, other.bar]).toEqual([3, 1]);
  const none = Audio.playSynced(['voice.ogg']);
  expect(() => none.beat).toThrow('"songs/voice.ogg" has no tempo');
  expect(() => none.onBeat(() => {})).toThrow('has no tempo');
  expect(none.time).toBe(0);
  game.destroy();
});

test('each beat and bar is told once, in the order in which they are heard', async () => {
  const { play, game } = await startSong();
  const song = begin({ delay: 0.75 });
  const seen: string[] = [];
  song.onBeat((beat) => seen.push(`beat ${beat}`));
  song.onBeat((beat) => seen.push(`half ${beat}`), 0.5);
  const quiet = song.onBar((bar) => seen.push(`bar ${bar}`));
  play(0.3);
  // The countdown before the first beat, which is half a second into the song.
  expect(seen.splice(0)).toEqual(['half -2.5', 'beat -2', 'half -2']);
  play(0.95);
  expect(seen.splice(0)).toEqual(['half -1.5', 'beat -1', 'half -1', 'half -0.5']);
  play(0);
  play(0.01);
  expect(seen.splice(0)).toEqual(['bar 0', 'beat 0', 'half 0']);
  quiet();
  // A long frame leaves nothing out.
  play(1);
  expect(seen.splice(0)).toEqual(['half 0.5', 'beat 1', 'half 1', 'half 1.5', 'beat 2', 'half 2']);
  // What is jumped over isn't told, and the place itself is.
  song.time = 5.5;
  play(0.01);
  expect(seen.splice(0)).toEqual(['beat 10', 'half 10']);
  expect(() => song.onBeat(() => {}, 0)).toThrow('every');
  game.destroy();
});

test('a song that repeats counts its beats again, and one that ends tells the last ones', async () => {
  const { play, audio, game } = await startSong();
  const song = begin({ loop: true });
  const seen: number[] = [];
  song.onBeat((beat) => seen.push(beat), 4);
  song.time = 6;
  play(3);
  expect(seen.splice(0)).toEqual([12, 0]);
  expect(song.time).toBe(1);
  song.loop = false;
  song.time = 6;
  play(3);
  audio.songs[0]!.playing = false;
  play(1);
  play(1);
  expect(seen).toEqual([12]);
  game.destroy();
});

test('a song keeps to its region, and counts the beats that are heard', async () => {
  const { play, audio, game } = await startSong();
  audio.clips = { 'songs/band.ogg': { regions: { verse: { from: 0.5, to: 2.5 }, chorus: { from: 4.5, to: 6.5 } } } };
  const song = begin({ region: 'verse', loop: true });
  const seen: string[] = [];
  song.onBeat((beat) => seen.push(`${song.region} ${beat}`));
  play(2.2);
  expect(seen.splice(0)).toEqual(['verse 0', 'verse 1', 'verse 2', 'verse 3', 'verse 0']);
  expect(song.time).toBeCloseTo(0.7);
  // At the end of this round, which is 1.8 s away.
  song.goTo('chorus', { when: 'end' });
  play(1);
  expect(song.region).toBe('verse');
  seen.length = 0;
  play(1);
  expect(song.region).toBe('chorus');
  expect(seen.splice(0)).toEqual(['chorus 3', 'chorus 8']);
  // It goes on repeating, unless it is told not to.
  play(2);
  expect([song.loop, song.time]).toEqual([true, expect.closeTo(4.7)]);
  song.goTo('verse', { when: 'beat', loop: false });
  play(0.31);
  expect([song.loop, song.region, song.time]).toEqual([false, 'verse', expect.closeTo(0.51)]);
  expect(() => song.goTo('intro')).toThrow('"songs/band.ogg" has no region "intro". Its regions are: verse, chorus');
  game.destroy();
});

test('sounds that wait for a place of a song find it in the region that comes next', async () => {
  const { play, audio, game } = await startSong();
  audio.clips = { 'songs/band.ogg': { regions: { verse: { from: 0, to: 2 }, chorus: { from: 4, to: 6 } } } };
  const song = begin({ region: 'verse', loop: true });
  song.playAt(4.5, 'tick.wav');
  play(0.5);
  expect(audio.voices).toEqual([]);
  song.goTo('chorus', { when: 'end' });
  play(0.75);
  // 2 seconds of the verse, and half a second into the chorus.
  expect(audio.voices.map(({ options }) => options.when)).toEqual([2.5]);
  game.destroy();
});

test('without a tempo a song can not wait for its next bar', async () => {
  const { game } = await startSong();
  const song = Audio.playSynced(['voice.ogg']);
  expect(() => song.goTo({ from: 1, to: 2 }, { when: 'bar' })).toThrow('has no tempo');
  game.destroy();
});

test('going to another place in a listener ends what was still to be told', async () => {
  const { play, game } = await startSong();
  const song = begin();
  const seen: number[] = [];
  song.onBeat((beat) => {
    seen.push(beat);
    if (beat === 2) song.time = 0.5;
  });
  play(4);
  play(0.1);
  expect(seen).toEqual([-1, 0, 1, 2, 0]);
  game.destroy();
});

test('sounds are handed over a moment ahead, with the exact time', async () => {
  const { play, audio, game } = await startSong();
  const song = begin();
  song.playAt(song.beatToTime(4), 'tick.wav', { volume: 0.5 });
  const cancel = song.playAt(2.6, 'tick.wav');
  cancel();
  expect(audio.voices).toEqual([]);
  // The song is mixed a second before it is heard.
  play(1);
  expect(audio.voices).toEqual([]);
  play(0.3);
  expect(audio.voices.map(({ clip, options }) => [clip, options])).toEqual([['tick.wav', { volume: 0.5, when: 2.5 }]]);
  play(0.1);
  play(1);
  play(1);
  expect(audio.voices).toHaveLength(1);
  // One that is close already doesn't wait for the next frame.
  song.playAt(song.time + 1.1, 'tick.wav');
  expect(audio.voices).toHaveLength(2);
  game.destroy();
});

test('sounds that wait follow their song when it stands still, moves, or is stopped', async () => {
  const { play, audio, game } = await startSong();
  const song = begin();
  song.playAt(1.2, 'tick.wav');
  const [first] = audio.voices;
  expect(first!.options.when).toBeCloseTo(1.2);
  song.paused = true;
  expect(first!.playing).toBe(false);
  play(1);
  song.time = 0;
  song.paused = false;
  expect(audio.voices).toHaveLength(2);
  expect(audio.voices[1]!.options.when).toBeCloseTo(2.2);
  song.time = 0.1;
  expect(audio.voices.map(({ playing }) => playing)).toEqual([false, false, true]);
  song.stop();
  expect(audio.voices.map(({ playing }) => playing)).toEqual([false, false, false]);
  game.destroy();
});

test('a press of a button is placed in the song at the moment in which it happened', async () => {
  const { play, audio, window, clock, game } = await startSong();
  clock.time = 10_000;
  const song = begin();
  play(1);
  // Between two frames. The place in the song at the next one is 1.05.
  window.key('keydown', 'KeyA', { timeStamp: clock.time + 12.5 });
  play(0.05);
  const [press] = Input.events('left');
  expect(press).toEqual({ button: 'left', down: true, time: 11.0125 });
  expect(song.timeOf(press!)).toBeCloseTo(1.0125, 9);
  audio.offset = 0.1;
  expect(song.timeOf(press!)).toBeCloseTo(0.9125, 9);
  expect(Time.clock).toBeCloseTo(11.05, 9);
  expect(song.timeOf({ time: Time.clock })).toBeCloseTo(0.95, 9);
  game.destroy();
});

test('songs know the time of their frame before scripts run', async () => {
  const frames: number[] = [];
  const audio = new FakeAudio();
  class Watcher extends Node2D {
    override onUpdate() {
      frames.push(audio.frame);
    }
  }
  const { game, clock } = await startSong({ scripts: { 'w.ts': Watcher }, nodes: [{ name: 'W', script: { file: 'w.ts' } }], platform: { createAudio: async () => audio } });
  game.resume();
  clock.tick(16);
  clock.tick(16);
  // The time of the frame, and not of when the browser got round to it.
  expect(frames).toEqual([clock.time - 16, clock.time]);
  game.destroy();
});

test('the offset of the sound is kept for the next visit', async () => {
  const settings = new MemorySettings();
  const visit = async () => {
    const audio = new FakeAudio();
    return { ...(await startSong({ platform: { settings, createAudio: async () => audio } })), audio };
  };
  const first = await visit();
  expect([Audio.offset, Audio.latency, Audio.time]).toEqual([0, 1, 1]);
  Audio.offset = 0.12;
  expect(first.audio.offset).toBe(0.12);
  expect(() => (Audio.offset = Number.NaN)).toThrow('offset');
  first.game.destroy();
  const second = await visit();
  expect([Audio.offset, second.audio.offset]).toEqual([0.12, 0.12]);
  second.game.destroy();
});
