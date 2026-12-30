/**
 * `node packages/native/tests/sounds.ts "headless --v8 <V8's library>"`: plays the same sounds in the runtime that
 * headless.c is and in Chrome, which PulseAudio records, and says for each how much is left when one is taken off the
 * other. 0 dB is as loud as the sound itself, and -40 dB is a hundredth of it. The recordings are in test-results/native.
 *
 * Chrome plays in real time, so nothing else should keep the computer busy.
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FileSource } from '../../export/src/project.ts';
import { playInChrome, playInRuntime } from './both.ts';
import { root } from './native.ts';

/** What Chrome plays with, so that nothing changes the sound on its way here. */
const RATE = Number(/Sample Specification:.* (\d+)Hz/.exec(execFileSync('pactl', ['info'], { encoding: 'utf8' }))?.[1] ?? 48_000);
/** Seconds from one sound to the next, and how many of them are compared. */
const [STEP, LENGTH] = [1.4, 1.2];

function wav(rate: number, channels: readonly ((second: number, index: number) => number)[], seconds: number): Uint8Array<ArrayBuffer> {
  const count = Math.round(rate * seconds);
  const file = Buffer.alloc(44 + count * channels.length * 2);
  file.write('RIFF', 0);
  file.writeUInt32LE(file.length - 8, 4);
  file.write('WAVEfmt ', 8);
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(channels.length, 22);
  file.writeUInt32LE(rate, 24);
  file.writeUInt32LE(rate * channels.length * 2, 28);
  file.writeUInt16LE(channels.length * 2, 32);
  file.writeUInt16LE(16, 34);
  file.write('data', 36);
  file.writeUInt32LE(count * channels.length * 2, 40);
  for (let i = 0; i < count; i++) channels.forEach((channel, c) => file.writeInt16LE(Math.round(channel(i / rate, i) * 32767), 44 + (i * channels.length + c) * 2));
  return new Uint8Array(file);
}

let seed = 1;
const noise = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const tone = (hertz: number) => (second: number) => Math.sin(2 * Math.PI * hertz * second);
/** Tones that begin and end again and again, with a bit of noise: something for every effect. */
const rich = (hertz: number) => (second: number): number =>
  0.35 * Math.exp(-((second % 0.3) * 9)) * (tone(hertz)(second) + 0.5 * tone(hertz * 2.01)(second) + 0.3 * tone(hertz * 6.7)(second)) + 0.02 * noise();

const files: Record<string, Uint8Array<ArrayBuffer>> = {
  'mark.wav': wav(RATE, [() => 0.5 * noise()], 0.05),
  'mono.wav': wav(48_000, [rich(330)], 1),
  'stereo.wav': wav(44_100, [rich(330), rich(495)], 1),
  'low.wav': wav(22_050, [rich(220)], 1),
  'loud.wav': wav(48_000, [(second) => 0.9 * tone(180)(second)], 1),
  'fades.wav': wav(44_100, [rich(330), rich(495)], 1),
  'music.mp3': new Uint8Array(readFileSync(join(root, 'games/first-playable/sounds/night.mp3'))),
};
const buses = {
  Low: { effects: [{ kind: 'lowPass', cutoff: 600 }] },
  High: { effects: [{ kind: 'highPass', cutoff: 2000 }] },
  Room: { effects: [{ kind: 'reverb', size: 0.7, mix: 0.5 }] },
  Echo: { effects: [{ kind: 'delay', time: 0.22, feedback: 0.5, mix: 0.5 }] },
  Even: { effects: [{ kind: 'compressor', threshold: -24, ratio: 6 }] },
  Capped: { effects: [{ kind: 'limiter', ceiling: -18 }] },
  Under: { duck: { by: 'SFX', db: 14 } },
  Side: { pan: -0.7 },
  Through: { output: 'Low', pan: 0.4, volume: 0.8 },
  Louder: { volume: 1.8 },
};
/** Each gets `at`, the moment when it has to begin. */
const CASES: readonly (readonly [name: string, code: string])[] = [
  ['as it is', `Audio.play('mono.wav', at)`],
  ['44.1 kHz stereo', `Audio.play('stereo.wav', at)`],
  ['22 kHz', `Audio.play('low.wav', at)`],
  ['volume and pan', `Audio.play('mono.wav', { ...at, volume: 0.4, pan: -0.6 })`],
  ['stereo with pan', `Audio.play('stereo.wav', { ...at, pan: 0.5 })`],
  ['higher', `Audio.play('mono.wav', { ...at, pitch: 1.37 })`],
  ['lower', `Audio.play('stereo.wav', { ...at, pitch: 0.6 })`],
  ['fade in', `Audio.play('mono.wav', { ...at, fadeIn: 0.8 })`],
  ['a part again and again', `Audio.play('mono.wav', { ...at, region: { from: 0.1, to: 0.35 }, loop: true }).cut = 1.1`],
  ['from the middle', `Audio.play('stereo.wav', { ...at, from: 0.43 })`],
  ['MP3', `Audio.play('music.mp3', { ...at, from: 20 }).cut = 1.1`],
  ['MP3 from the start', `Audio.play('music.mp3', at).cut = 1.1`],
  ['low pass', `Audio.play('mono.wav', { ...at, bus: 'Low' })`],
  ['high pass', `Audio.play('mono.wav', { ...at, bus: 'High' })`],
  ['reverb', `Audio.play('mono.wav', { ...at, bus: 'Room', region: { from: 0, to: 0.4 } })`],
  ['delay', `Audio.play('mono.wav', { ...at, bus: 'Echo', region: { from: 0, to: 0.4 } })`],
  ['compressor', `Audio.play('mono.wav', { ...at, bus: 'Even' })`],
  ['limiter', `Audio.play('mono.wav', { ...at, bus: 'Capped' })`],
  ['ducking', `Audio.play('loud.wav', { ...at, bus: 'Under', volume: 0.3 }), Audio.play('mono.wav', { when: at.when + 0.3, bus: 'SFX', region: { from: 0, to: 0.4 } })`],
  ['mono on a side', `Audio.play('mono.wav', { ...at, bus: 'Side' })`],
  ['through another bus', `Audio.play('stereo.wav', { ...at, bus: 'Through' })`],
  ['a bus above 0 dB', `Audio.play('stereo.wav', { ...at, bus: 'Louder', volume: 0.5 })`],
  ['fades of the clip', `Audio.play('fades.wav', at)`],
  ['too loud', `[330, 1, 2].map(() => Audio.play('loud.wav', at))`],
];
const project = {
  ...{ format: 1, name: 'Sounds', startScene: 'a.scene' },
  audio: { clips: Object.fromEntries(Object.keys(files).map((path) => [path, path === 'fades.wav' ? { fadeIn: 0.3, fadeOut: 0.5 } : {}])), buses },
};
const all: Readonly<Record<string, Uint8Array<ArrayBuffer>>> = {
  ...files,
  ...Object.fromEntries(Object.entries({ 'project.triangle': project, 'a.scene': { format: 1, name: 'A', nodes: [] } }).map(([path, json]) => [path, new TextEncoder().encode(JSON.stringify(json))])),
};
const source: FileSource = { list: async () => Object.keys(all), read: async (path) => all[path] ?? null };

const drive = `
const drive = async (game, give, { Audio, Assets }) => {
  const wait = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  await Assets.load(${JSON.stringify(Object.keys(files))});
  const start = Math.ceil((Audio.time + 1) * 100) / 100;
  Audio.play('mark.wav', { when: start });
  const cases = [${CASES.map(([, code]) => `(at) => (${code})`).join(', ')}];
  const cuts = [];
  for (const [index, play] of cases.entries()) {
    const when = start + 0.4 + index * ${STEP};
    await wait(when - 0.3 - Audio.time);
    const voice = play({ when });
    if (voice?.cut) setTimeout(() => voice.stop(), (when + voice.cut - Audio.time) * 1000);
  }
  await wait(${STEP} + 0.5);
};`;

const out = join(root, 'test-results/native');
mkdirSync(out, { recursive: true });
const pactl = (...args: string[]): string => execFileSync('pactl', args, { encoding: 'utf8' }).trim();

const read = (file: string): Float32Array => {
  const bytes = readFileSync(file);
  return new Float32Array(new Uint8Array(bytes.subarray(0, bytes.length - (bytes.length % 8))).buffer);
};

async function recordRuntime(): Promise<Float32Array> {
  const file = join(out, 'runtime.f32');
  await playInRuntime(`${process.argv[2]} --sound ${file} --rate ${RATE}`, play);
  return read(file);
}

async function recordChrome(): Promise<Float32Array> {
  const file = join(out, 'chrome.f32');
  const module = pactl('load-module', 'module-null-sink', 'sink_name=triangle_test', `rate=${RATE}`, 'format=float32le', 'channels=2');
  const recorder = spawn('parec', ['-d', 'triangle_test.monitor', '--format=float32le', `--rate=${RATE}`, '--channels=2', '--latency-msec=50']);
  const parts: Buffer[] = [];
  recorder.stdout.on('data', (data: Buffer) => parts.push(data));
  try {
    await playInChrome({ ...play, env: { PULSE_SINK: 'triangle_test' } });
  } finally {
    recorder.kill();
    pactl('unload-module', module);
  }
  writeFileSync(file, Buffer.concat(parts));
  return read(file);
}

/** The place in `sound` where `mark` fits best, looking at every sample of one side. */
function find(sound: Float32Array, mark: Float32Array): number {
  let [best, place] = [0, -1];
  for (let at = 0; at + mark.length < sound.length / 2; at++) {
    if (Math.abs(sound[2 * at]!) < 1e-4) continue;
    let sum = 0;
    for (let i = 0; i < mark.length; i += 1) sum += sound[2 * (at + i)]! * mark[i]!;
    if (sum > best) [best, place] = [sum, at];
  }
  return place;
}

const play = { source, drive, width: 64, height: 64, patience: 60 };
const [ours, theirs] = await Promise.all([recordRuntime(), recordChrome()]);
const markFile = Buffer.from(files['mark.wav']!);
const mark = Float32Array.from({ length: 800 }, (_, i) => markFile.readInt16LE(44 + i * 2) / 32768);
const [ourStart, theirStart] = [ours, theirs].map((sound) => find(sound, mark)) as [number, number];
if (ourStart < 0 || theirStart < 0) throw new Error(`Nothing was heard in ${ourStart < 0 ? 'the runtime' : 'Chrome'}`);

const decibels = (value: number): string => `${(10 * Math.log10(Math.max(value, 1e-12))).toFixed(1)} dB`;
const energyOf = (sound: Float32Array): number => sound.reduce((sum, value) => sum + value * value, 0);

/** `sound` as it is a part of a sample later. */
function moved(sound: Float32Array, part: number): Float32Array {
  const REACH = 24;
  const weights = Array.from({ length: 2 * REACH }, (_, i) => {
    const x = i - REACH + 1 - part;
    return x === 0 ? 1 : (Math.sin(Math.PI * x) / (Math.PI * x)) * (0.5 + 0.5 * Math.cos((Math.PI * x) / REACH));
  });
  return sound.map((_, index) => weights.reduce((sum, weight, i) => sum + weight * (sound[index + 2 * (i - REACH + 1)] ?? 0), 0));
}

let isAlike = true;
CASES.forEach(([name], index) => {
  const count = LENGTH * RATE;
  const from = (start: number): number => start + Math.round((0.4 + index * STEP) * RATE);
  const pick = (sound: Float32Array, at: number): Float32Array => sound.subarray(2 * at, 2 * (at + count));
  const other = pick(theirs, from(theirStart));
  const energy = energyOf(other);
  // Chrome may have lost some samples on the way when the computer is busy.
  const fits = new Map<number, number>();
  const fit = (lag: number): number => {
    const one = pick(ours, from(ourStart) + lag);
    let sum = 0;
    for (let i = 0; i < one.length; i++) sum += one[i]! * other[i]!;
    fits.set(lag, sum);
    return sum;
  };
  let lag = 0;
  for (let each = -400; each <= 400; each++) if (fit(each) > (fits.get(lag) ?? -Infinity) || !fits.has(lag)) lag = each;
  // The top of a parabola through the best place and the ones beside it.
  const [before, best, after] = [fit(lag - 1), fit(lag), fit(lag + 1)];
  const part = (0.5 * (before - after)) / (before - 2 * best + after);
  const one = moved(pick(ours, from(ourStart) + lag), part);
  const left = energyOf(one.map((value, i) => value - other[i]!)) / energy;
  if (left > 1e-3) isAlike = false;
  console.log(`${name.padEnd(24)} differs by ${decibels(left).padStart(9)}, louder by ${decibels(energyOf(one) / energy).padStart(8)}, ${(lag + part).toFixed(2)} samples later`);
});
console.log(isAlike ? 'All sounds are alike' : 'Some sounds differ by more than -30 dB');
process.exit(isAlike ? 0 : 1);
