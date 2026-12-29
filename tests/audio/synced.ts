/** Plays tracks together in a browser, records what goes to the speakers, and says where that is in the song. */
import { createAudio } from '../../packages/engine/src/audio/index.ts';

const RATE = 48_000;
const [LOW, HIGH] = [0.1, 0.8];

/** A clip whose samples say where they are: they go up evenly from `LOW` to `HIGH` in `whole` seconds. */
function ramp(seconds: number, whole = seconds): ArrayBuffer {
  const count = Math.round(seconds * RATE);
  const wav = new DataView(new ArrayBuffer(44 + count * 4));
  const text = (at: number, letters: string): void => [...letters].forEach((letter, i) => wav.setUint8(at + i, letter.charCodeAt(0)));
  text(0, 'RIFF');
  wav.setUint32(4, 36 + count * 4, true);
  text(8, 'WAVEfmt ');
  wav.setUint32(16, 16, true);
  wav.setUint16(20, 3, true);
  wav.setUint16(22, 1, true);
  wav.setUint32(24, RATE, true);
  wav.setUint32(28, RATE * 4, true);
  wav.setUint16(32, 4, true);
  wav.setUint16(34, 32, true);
  text(36, 'data');
  wav.setUint32(40, count * 4, true);
  for (let i = 0; i < count; i++) wav.setFloat32(44 + i * 4, LOW + ((HIGH - LOW) * i) / (whole * RATE), true);
  return wav.buffer;
}

const SECONDS = 3;
const placeOf = (sample: number): number => ((sample - LOW) / (HIGH - LOW)) * SECONDS;

const RECORDER = `registerProcessor('recorder', class extends AudioWorkletProcessor {
  process([[left, right = left]]) {
    this.port.postMessage(left === undefined ? { frame: currentFrame } : { frame: currentFrame, left: left.slice(), right: right.slice() });
    return true;
  }
});`;

/** Needs a click on the page first. */
export async function listen() {
  const connect = AudioNode.prototype.connect as (this: AudioNode, to: AudioNode, ...rest: number[]) => AudioNode;
  let last: AudioNode | null = null;
  Object.assign(AudioNode.prototype, {
    connect(this: AudioNode, to: AudioNode, ...rest: number[]) {
      if (to instanceof AudioDestinationNode) last = this;
      return connect.call(this, to, ...rest);
    },
  });
  const Context = AudioContext;
  // The computer's own rate would change the samples.
  Object.assign(window, { AudioContext: class extends Context { constructor(options: object) { super({ ...options, sampleRate: RATE }); } } });
  const audio = await createAudio({
    mixer: { clips: { 'a.wav': {}, 'b.wav': {}, 'short.wav': {}, 'click.wav': {} }, buses: { Music: {}, SFX: {}, Voices: {} } },
    loadFile: async (path) => (path === 'short.wav' ? ramp(2, SECONDS) : path === 'click.wav' ? ramp(0.05) : ramp(SECONDS)),
  });
  Object.assign(window, { AudioContext: Context });
  const speakers = last! as AudioNode;
  const context = speakers.context as AudioContext;
  await context.resume();
  await context.audioWorklet.addModule(URL.createObjectURL(new Blob([RECORDER], { type: 'text/javascript' })));
  const recorder = new AudioWorkletNode(context, 'recorder');
  connect.call(speakers, recorder);
  const blocks: { frame: number; left?: Float32Array; right?: Float32Array }[] = [];
  recorder.port.onmessage = ({ data }) => blocks.push(data);
  let isOver = false;
  const frame = (ms: number): void => {
    audio.beginFrame(ms);
    if (!isOver) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  const sleep = (seconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  /** Everything since the last call: the two sides, and the frame of the first sample. */
  const take = (): { first: number; left: Float32Array; right: Float32Array } => {
    const list = blocks.splice(0);
    const [left, right] = [new Float32Array(list.length * 128), new Float32Array(list.length * 128)];
    list.forEach((block, index) => {
      if (block.left) left.set(block.left, index * 128);
      if (block.right) right.set(block.right, index * 128);
    });
    // The limiter makes everything late by 32 samples.
    return { first: (list[0]?.frame ?? 0) - 32, left, right };
  };
  return { audio, context, sleep, take, end: () => { isOver = true; audio.destroy(); } };
}

/** How far apart the two sides ever are. */
const apart = (left: Float32Array, right: Float32Array): number => left.reduce((most, sample, i) => Math.max(most, Math.abs(sample - right[i]!)), 0);

/** The largest step from one sample to the next, which would be heard as a click. */
const steepest = (samples: Float32Array): number => samples.reduce((most, sample, i) => (i === 0 ? 0 : Math.max(most, Math.abs(sample - samples[i - 1]!))), 0);

/** Goes through all commands and compares each with what is heard. Times are samples. */
export async function commands() {
  const { audio, context, sleep, take, end } = await listen();
  await sleep(0.3);
  take();
  const song = audio.playSynced(['a.wav', { clip: 'b.wav', bus: 'Voices' }]);
  song.tracks[0]!.pan = -1;
  song.tracks[1]!.pan = 1;
  const seen: Record<string, { off: number; apart: number; steepest: number }> = {};
  /** By how many samples the song comes to a place at another moment than it says. */
  const check = async (name: string, place: number): Promise<void> => {
    const when = song.whenAt(place)!;
    await sleep(when - context.currentTime + 0.12);
    const { first, left, right } = take();
    // The place is passed last at the end of what was recorded.
    let at = left.length - 1;
    while (at > 0 && !(placeOf(left[at - 1]!) < place && placeOf(left[at]!) >= place && placeOf(left[at]!) < place + 0.01)) at--;
    const [before, after] = [placeOf(left[at - 1]!), placeOf(left[at]!)];
    const exact = first + at - 1 + (place - before) / (after - before);
    seen[name] = { off: exact - when * RATE, apart: apart(left, right), steepest: steepest(left) };
  };
  await check('start', 0.4);
  song.speed = 1.3;
  await check('faster', 1.1);
  song.speed = 0.7;
  await check('slower', 1.5);
  song.paused = true;
  const stoodAt = song.time;
  await sleep(0.2);
  const stood = song.time === stoodAt;
  song.paused = false;
  await check('resumed', stoodAt + 0.2);
  song.speed = 1;
  song.time = 0.5;
  const wentTo = song.time;
  await check('sought', 0.8);
  song.loop = true;
  await check('looped', 1.1);
  song.time = 2.7;
  await check('round', 0.2);
  song.loop = false;
  await check('once more', 0.5);
  song.time = 2.8;
  await song.finished;
  const ended = { time: song.time, playing: song.playing, duration: song.duration };
  await sleep(0.1);
  const { left } = take();
  end();
  return { seen, stood, wentTo, ended, silent: Math.abs(left.at(-1)!) };
}

/** The start, mute, and other sounds at a place of the song. Times are samples. */
export async function details() {
  const { audio, context, sleep, take, end } = await listen();
  await sleep(0.3);
  take();
  /** The sample at which silence ends for the first time. */
  const onset = (first: number, samples: Float32Array): number => first + samples.findIndex((sample) => Math.abs(sample) > 0.01);

  const song = audio.playSynced(['a.wav', { clip: 'short.wav', name: 'short' }], { delay: 0.4, loop: true });
  song.tracks[0]!.pan = -1;
  song.tracks[1]!.pan = 1;
  const before = song.time;
  const start = song.whenAt(0)!;
  await sleep(0.7);
  const begun = take();
  const starts = onset(begun.first, begun.left) - start * RATE;

  // Both are silenced and opened again.
  for (const track of song.tracks) track.muted = true;
  await sleep(0.2);
  const closed = take();
  const click = song.whenAt(1)!;
  audio.play('click.wav', { when: click });
  await sleep(click - context.currentTime + 0.15);
  const clicked = take();
  const clicks = onset(clicked.first, clicked.left) - click * RATE;
  for (const track of song.tracks) track.muted = false;
  await sleep(0.2);
  const opened = take();

  // The short one is over at 2 seconds, and waits for the long one.
  const [alone, again] = [song.whenAt(2.5)!, song.whenAt(0.3)!];
  await sleep(again - context.currentTime + 0.15);
  const { first, left, right } = take();
  const at = (when: number): [number, number] => [placeOf(left[Math.round(when * RATE) - first]!), right[Math.round(when * RATE) - first]!];
  const round = Math.round(again * RATE) - first;
  end();
  return {
    before,
    starts,
    together: apart(begun.left, begun.right),
    steepest: { closed: steepest(closed.left), opened: steepest(opened.left) },
    silent: Math.abs(closed.left.at(-1)!),
    clicks,
    alone: at(alone),
    again: apart(left.subarray(round), right.subarray(round)),
  };
}
