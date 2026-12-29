// Makes the sounds of this game, all from scratch, so nobody else has rights to them.
// Needs ffmpeg for the music: node games/first-playable/sounds/make.mjs
import { execFileSync } from 'node:child_process';
import { copyFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const RATE = 44100;
const TAU = 2 * Math.PI;

const at = (name) => join(import.meta.dirname, name);

function writeWav(name, channels) {
  const count = channels[0].length;
  const data = Buffer.alloc(count * channels.length * 2);
  for (let i = 0; i < count; i++) {
    channels.forEach((samples, channel) => {
      const value = Math.max(-1, Math.min(1, samples[i]));
      data.writeInt16LE(Math.round(value * 32767), (i * channels.length + channel) * 2);
    });
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels.length, 22);
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * channels.length * 2, 28);
  header.writeUInt16LE(channels.length * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  writeFileSync(at(name), Buffer.concat([header, data]));
}

// The same noise each time, so that the files don't change when they are made again.
let seed = 1;
function noise() {
  seed = (seed * 48271) % 2147483647;
  return (seed / 2147483647) * 2 - 1;
}

/** `sample` gets the time in seconds. The sound is brought to `peak`, and its ends to silence. */
function effect(name, seconds, peak, sample) {
  const samples = Float64Array.from({ length: Math.round(seconds * RATE) }, (_, i) => sample(i / RATE));
  const loudest = samples.reduce((most, value) => Math.max(most, Math.abs(value)), 0);
  const edge = (t) => Math.min(1, t / 0.002, (seconds - t) / 0.01);
  writeWav(name, [samples.map((value, i) => (value * peak * edge(i / RATE)) / loudest)]);
}

/** Noise without its highs: the smaller `keep`, the duller. */
function dull(keep) {
  let low = 0;
  return () => (low += (noise() - low) * keep);
}

const triangle = (phase) => (2 / Math.PI) * Math.asin(Math.sin(TAU * phase));

let phase = 0;
effect('jump.wav', 0.2, 0.45, (t) => {
  phase += (240 + 1500 * t) / RATE;
  return triangle(phase) * Math.exp(-9 * t);
});

phase = 0;
const dirt = dull(0.12);
effect('land.wav', 0.2, 0.7, (t) => {
  phase += (55 + 90 * Math.exp(-30 * t)) / RATE;
  return Math.sin(TAU * phase) * Math.exp(-22 * t) + dirt() * 1.2 * Math.exp(-35 * t);
});

const grass = dull(0.3);
effect('step.wav', 0.08, 0.35, (t) => grass() * Math.exp(-60 * t));

const splinters = dull(0.5);
effect('knock.wav', 0.22, 0.7, (t) => {
  const wood = [[185, 24, 1], [410, 36, 0.6], [690, 55, 0.35]];
  const ring = wood.reduce((sum, [hz, fall, size]) => sum + size * Math.sin(TAU * hz * t) * Math.exp(-fall * t), 0);
  return ring + splinters() * 0.8 * Math.exp(-140 * t);
});

/** From 0 to 1 within this many seconds, without a corner that could be heard. */
const swell = (t, seconds) => 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, Math.min(1, t / seconds)));

// E6 and then A6, which fit the music. One fades into the other, since a wave that jumps pops.
effect('coin.wav', 0.5, 0.45, (t) => {
  const note = (hz, t) =>
    (Math.sin(TAU * hz * t) + 0.3 * Math.sin(TAU * hz * 2 * t)) * Math.exp(-9 * t) * swell(t, 0.004);
  return note(1318.5, t) * swell(0.086 - t, 0.008) + note(1760, t - 0.08);
});
// The lamps of the other example flash with the same sound.
copyFileSync(at('coin.wav'), at('../../four-languages/sounds/ping.wav'));

// The music: 8 bars of 4 beats. What rings on after the end goes to the start, so it has no seam.
const BEAT = 60 / 96;
const LENGTH = Math.round(32 * BEAT * RATE);
const music = [new Float64Array(LENGTH), new Float64Array(LENGTH)];
const hertz = (key) => 440 * 2 ** ((key - 69) / 12);

function play(beat, key, beats, volume, pan, voice) {
  const start = Math.round(beat * BEAT * RATE);
  const seconds = beats * BEAT;
  const gains = [Math.cos(((pan + 1) * Math.PI) / 4), Math.sin(((pan + 1) * Math.PI) / 4)];
  for (let i = 0; i < seconds * RATE; i++) {
    const t = i / RATE;
    const value = volume * voice(hertz(key), t, seconds) * Math.min(1, (seconds - t) / 0.02);
    gains.forEach((gain, channel) => {
      music[channel][(start + i) % LENGTH] += value * gain;
    });
  }
}

const pluck = (hz, t) => triangle(hz * t) * Math.exp(-4 * t) * Math.min(1, t / 0.004);
const bass = (hz, t) => (Math.sin(TAU * hz * t) + 0.25 * triangle(2 * hz * t)) * Math.exp(-1.2 * t) * Math.min(1, t / 0.01);
const pad = (hz, t, seconds) =>
  (Math.sin(TAU * hz * 0.998 * t) + Math.sin(TAU * hz * 1.002 * t)) * Math.sin((Math.PI * t) / seconds);

// A minor, F, C, G, twice.
const chords = [[57, 60, 64], [53, 57, 60], [48, 55, 64], [55, 59, 62]];
for (let bar = 0; bar < 8; bar++) {
  const chord = chords[bar % 4];
  const root = chord[0] - (chord[0] > 52 ? 24 : 12);
  play(bar * 4, root, 2.5, 0.3, 0, bass);
  play(bar * 4 + 2.5, root + 7, 1.5, 0.2, 0, bass);
  chord.forEach((key, i) => {
    play(bar * 4, key, 5, 0.05, (i - 1) * 0.6, pad);
  });
  for (let eighth = 0; eighth < 8; eighth++) {
    const key = chord[[0, 1, 2, 1, 2, 1, 0, 1][eighth]] + 12;
    play(bar * 4 + eighth / 2, key, 1.5, 0.09, eighth % 2 ? 0.45 : -0.45, pluck);
  }
}
const melody = [
  [0, 76, 1.5], [1.5, 74, 0.5], [2, 72, 2], [4, 69, 3], [8, 67, 1], [9, 72, 1], [10, 76, 2], [12, 74, 3],
  [16, 76, 1.5], [17.5, 79, 0.5], [18, 81, 2], [20, 77, 1.5], [21.5, 76, 0.5], [22, 72, 2],
  [24, 76, 1], [25, 74, 1], [26, 72, 2], [28, 71, 1.5], [29.5, 67, 2],
];
for (const [beat, key, beats] of melody) play(beat, key, beats + 1, 0.2, 0.1, pluck);

const loudest = Math.max(...music.map((samples) => samples.reduce((most, value) => Math.max(most, Math.abs(value)), 0)));
writeWav('night.wav', music.map((samples) => samples.map((value) => (value * 0.7) / loudest)));
// MP3 plays in every browser. Its header tells them where the loop begins and ends.
execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', at('night.wav'), '-codec:a', 'libmp3lame', '-b:a', '96k', at('night.mp3')]);
rmSync(at('night.wav'));
