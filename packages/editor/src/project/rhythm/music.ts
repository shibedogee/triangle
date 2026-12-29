/**
 * The song of the rhythm template, "Pip on the Wire", all made from scratch: the band, the voice, and the
 * notes that the player has to hit, which are those that the voice sings.
 */
import { TempoMap } from 'triangle/files';
import type { Bytes } from '../store.ts';
import { toWav } from '../wav.ts';

const RATE = 22_050;
const TAU = 2 * Math.PI;

/** From bar 14 on it is faster. */
export const TEMPO = { bpm: 120, tempoChanges: [{ beat: 56, bpm: 132 }] } as const;
const tempo = new TempoMap({ bpm: TEMPO.bpm, changes: TEMPO.tempoChanges });
const BARS = 22;
/** The last sounds have some time to fade. */
const SECONDS = tempo.timeOf(BARS * 4) + 1.2;

/** What each bar sings, in halves of a beat. `-` holds the note before, and `.` is silence. */
const VOICE: Readonly<Record<number, string>> = {
  2: 'A4 - C5 - E5 - C5 -', 3: 'A4 - C5 - D5 - C5 .', 4: 'G4 - C5 - E5 - G5 -', 5: 'D5 - B4 - G4 - . .',
  6: 'A4 . A4 C5 E5 - C5 -', 7: 'A4 . A4 C5 D5 - C5 -', 8: 'G4 C5 E5 - G5 - E5 -', 9: 'D5 - E5 D5 B4 - . .',
  10: 'E5 - . E5 D5 C5 A4 -', 11: '. A4 C5 - D5 - C5 -', 12: 'E5 - . E5 G5 E5 C5 -', 13: '. B4 D5 - G5 - B4 -',
  14: 'A5 - G5 E5 . E5 G5 -', 15: 'A5 - G5 E5 . D5 C5 -', 16: 'C5 D5 E5 G5 E5 D5 C5 D5', 17: 'E5 - E5 - E5 . . .',
  18: 'A4 C5 E5 C5 D5 E5 G5 -', 19: 'A5 - - - C5 - D5 -', 20: 'E5 - D5 B4 . D5 E5 -', 21: 'A4 - - - - - - -',
};
/** The lowest note of each bar and its chord, as steps above the A below middle C. */
const CHORDS = {
  Am: [0, [0, 3, 7]], F: [-4, [-4, 0, 3]], C: [3, [-5, 3, 7]], G: [-2, [-2, 2, 5]], E: [-5, [-5, -1, 2]],
} as const satisfies Record<string, readonly [number, readonly number[]]>;
const HARMONY = 'Am F Am F C G Am F C G Am F C G Am F C E Am F E Am'.split(' ') as (keyof typeof CHORDS)[];

const STEPS: Readonly<Record<string, number>> = { C: -9, D: -7, E: -5, F: -4, G: -2, A: 0, B: 2 };
/** Of a note such as `C5`, in steps above A4. */
const stepOf = (note: string): number => STEPS[note[0]!]! + 12 * (Number(note[1]) - 4);
const pitchOf = (step: number, base = 440): number => base * 2 ** (step / 12);

interface Sung {
  readonly beat: number;
  /** Beats. */
  readonly length: number;
  /** Above A4. */
  readonly step: number;
}

const sung: readonly Sung[] = Object.entries(VOICE).flatMap(([bar, words]) => {
  const parts = words.split(' ');
  return parts.flatMap((word, index) => {
    if (word === '-' || word === '.') return [];
    const rest = parts.slice(index + 1).findIndex((each) => each !== '-');
    return [{ beat: Number(bar) * 4 + index / 2, length: (rest < 0 ? parts.length - index : rest + 1) / 2, step: stepOf(word) }];
  });
});

/** Each note as `[beat, lane]`. Higher ones are further to the right, and the way goes with the tune. */
export function chart(): (readonly [beat: number, lane: number])[] {
  let last: { lane: number; step: number } | null = null;
  return sung.map(({ beat, step }) => {
    let lane = step < 3 ? 0 : step < 5 ? 1 : step < 10 ? 2 : 3;
    // Another tone is another key.
    if (last !== null && lane === last.lane && step !== last.step) lane += step > last.step ? 1 : -1;
    lane = Math.min(Math.max(lane, 0), 3);
    last = { lane, step };
    return [beat, lane];
  });
}

// Sounds

/** The same noise each time. */
function createNoise(): () => number {
  let seed = 7;
  return () => {
    seed = (seed * 48_271) % 2_147_483_647;
    return (seed / 2_147_483_647) * 2 - 1;
  };
}

/** Adds a sound at a time, sample by sample. `sound` gets the seconds since its start. */
function add(to: Float32Array, start: number, seconds: number, sound: (time: number) => number): void {
  const first = Math.round(start * RATE);
  const end = Math.min(first + Math.round(seconds * RATE), to.length);
  for (let at = Math.max(first, 0); at < end; at++) to[at]! += sound((at - first) / RATE);
}

/** From 0 to 1 and back, so that nothing clicks. */
const edges = (time: number, seconds: number, attack: number, release: number): number => Math.min(time / attack, (seconds - time) / release, 1);

/** As loud as `peak` at the loudest place. */
function level(samples: Float32Array, peak: number): Float32Array {
  const loudest = samples.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);
  return samples.map((sample) => (sample / loudest) * peak);
}

function band(): Float32Array {
  const samples = new Float32Array(Math.ceil(SECONDS * RATE));
  const noise = createNoise();
  const kick = (time: number): void => add(samples, time, 0.28, (t) => 0.95 * Math.sin(TAU * (48 * t + 5.5 * (1 - Math.exp(-t * 30)))) * Math.exp(-t * 9) * Math.min(t * 800, 1) * edges(t, 0.28, 1e-4, 0.03));
  const snare = (time: number, volume = 1): void => {
    let low = 0;
    add(samples, time, 0.2, (t) => { const now = noise(); low += (now - low) * 0.35; return volume * (0.5 * (now - low) * Math.exp(-t * 22) + 0.35 * Math.sin(TAU * 185 * t) * Math.exp(-t * 28)) * edges(t, 0.2, 1e-3, 0.03); });
  };
  const hat = (time: number, volume: number): void => {
    let last = 0;
    add(samples, time, 0.05, (t) => { const now = noise(); const high = now - last; last = now; return volume * high * Math.exp(-t * 90); });
  };
  const bass = (time: number, seconds: number, step: number): void => {
    const pitch = pitchOf(step, 110);
    add(samples, time, seconds, (t) => 0.42 * (Math.sin(TAU * pitch * t) + 0.35 * Math.sin(TAU * 2 * pitch * t) * Math.exp(-t * 7) + 0.18 * Math.sin(TAU * 3 * pitch * t) * Math.exp(-t * 12)) * edges(t, seconds, 0.006, 0.04));
  };
  /** Like an old electric piano. */
  const chord = (time: number, seconds: number, steps: readonly number[], volume: number): void => {
    for (const step of steps) {
      const pitch = pitchOf(step, 220);
      add(samples, time, seconds, (t) => volume * (Math.sin(TAU * pitch * t + 1.3 * Math.sin(TAU * 2 * pitch * t) * Math.exp(-t * 9)) + 0.15 * Math.sin(TAU * 7 * pitch * t) * Math.exp(-t * 30)) * Math.exp(-t * 3) * edges(t, seconds, 0.004, 0.05));
    }
  };

  for (let bar = 0; bar < BARS; bar++) {
    const at = (beat: number): number => tempo.timeOf(bar * 4 + beat);
    const [root, tones] = CHORDS[HARMONY[bar]!];
    const isLast = bar === BARS - 1;
    const isFast = bar >= 14;
    if (isLast) {
      kick(at(0));
      bass(at(0), 1.8, root);
      chord(at(0), 2.6, [...tones, 12], 0.16);
      continue;
    }
    for (const beat of isFast ? [0, 1, 2, 3] : [0, 2, ...(bar % 2 === 1 ? [2.5] : [])]) kick(at(beat));
    // The first bars leave room for the rest to come in.
    if (bar > 0) for (const beat of [1, 3]) snare(at(beat));
    if (bar === 13) for (const beat of [2, 2.5, 3.25, 3.5, 3.75]) snare(at(beat), 0.7);
    for (let half = 0; half < 8; half++) hat(at(half / 2), half % 2 === 1 ? 0.5 : 0.28);
    const notes = isFast ? [[0, 0.5, 0], [0.5, 0.5, 12], [1.5, 0.5, 0], [2, 0.5, 12], [2.5, 0.5, 0], [3, 0.5, 7], [3.5, 0.5, 12]] as const : [[0, 1, 0], [1.5, 0.5, 0], [2, 1, 7], [3, 0.5, 12], [3.5, 0.5, 7]] as const;
    for (const [beat, length, step] of notes) bass(at(beat), at(beat + length) - at(beat) - 0.02, root + step);
    for (const beat of [0.5, 1.5, 2.5, 3.5]) chord(at(beat), 0.24, tones, beat === 1.5 ? 0.17 : 0.12);
  }
  return level(samples, 0.8);
}

/** Pip whistles, with a little slide into each note. */
function voice(): Float32Array {
  const samples = new Float32Array(Math.ceil(SECONDS * RATE));
  const noise = createNoise();
  for (const { beat, length, step } of sung) {
    const start = tempo.timeOf(beat);
    const seconds = Math.min(tempo.timeOf(beat + length) - start - 0.03, 1.4);
    const pitch = pitchOf(step);
    let phase = 0;
    add(samples, start, seconds, (t) => {
      const slide = -1.2 * Math.exp(-t * 45);
      const wobble = 0.22 * Math.sin(TAU * 5.6 * t) * Math.min(Math.max(t - 0.12, 0) * 6, 1);
      phase += (TAU * pitch * 2 ** ((slide + wobble) / 12)) / RATE;
      const tone = Math.sin(phase) + 0.32 * Math.sin(2 * phase + 0.6) + 0.2 * Math.sin(3 * phase) * Math.exp(-t * 5) + 0.03 * noise();
      return tone * (0.75 + 0.25 * Math.exp(-t * 8)) * edges(t, seconds, 0.008, 0.05);
    });
  }
  // A short echo, as between roofs.
  const wait = Math.round(0.19 * RATE);
  for (let at = wait; at < samples.length; at++) samples[at]! += 0.2 * samples[at - wait]!;
  return level(samples, 0.62);
}

const wav = (samples: Float32Array): Bytes => toWav([samples], RATE);

/** The band and the voice are equally long and begin together, as tracks of one song should. */
export const song = (): { readonly band: Bytes; readonly voice: Bytes } => ({ band: wav(band()), voice: wav(voice()) });

/** A dry knock, for counting in. */
export function tick(): Bytes {
  const samples = new Float32Array(Math.round(0.08 * RATE));
  add(samples, 0, 0.08, (t) => Math.sin(TAU * 1320 * t) * Math.exp(-t * 70) * edges(t, 0.08, 0.001, 0.02));
  return wav(level(samples, 0.6));
}

/** One bar of a metronome that begins again without a gap. */
export const METRONOME = { bpm: 100, beatsPerBar: 4 } as const;
export function metronome(): Bytes {
  const beat = 60 / METRONOME.bpm;
  const samples = new Float32Array(Math.round(METRONOME.beatsPerBar * beat * RATE));
  for (let index = 0; index < METRONOME.beatsPerBar; index++) {
    const pitch = index === 0 ? 1568 : 1175;
    add(samples, index * beat, 0.09, (t) => Math.sin(TAU * pitch * t) * Math.exp(-t * 60) * edges(t, 0.09, 0.001, 0.02));
  }
  return wav(level(samples, 0.7));
}
