/** Listens to where a region of a clip begins again, and finds a better place for that. */

/** Samples of all channels, the same number of each. */
export interface Sound {
  readonly channels: readonly Float32Array[];
  readonly rate: number;
}

/** What is heard where a region begins again. */
export interface Seam {
  /** `click`: the wave jumps. `level`: one side is much louder. `pause`: both sides are silent. */
  readonly kind: 'click' | 'level' | 'pause';
  /** How far beyond what is still fine, as a factor. */
  readonly over: number;
  /** For `level`: decibels, negative if the start is quieter than the end. For `pause`: seconds. For `click`: how many times the usual step. */
  readonly amount: number;
}

/** What is quieter than this is silence. -60 dB. */
const SILENCE = 0.001;
/** A side has to be this loud for a change of its level to be heard. -50 dB. */
const AUDIBLE = 0.00316;
/** The smallest jump that is heard, however quiet it is beside it. -40 dB. */
const JUMP = 0.01;
/** A jump that is so many times as large as the usual steps from sample to sample is heard as a click. */
const USUAL = 8;
const LEVEL_DB = 12;
const PAUSE = 0.15;
/** Seconds beside the seam that say what is usual there, and how loud it is. */
const [NEAR, WIDE] = [0.02, 0.1];
/** No longer pause is measured, in seconds. */
const LONGEST = 5;

const peakAt = (channels: Sound['channels'], at: number): number => channels.reduce((most, data) => Math.max(most, Math.abs(data[at] ?? 0)), 0);

const rms = (channels: Sound['channels'], from: number, to: number): number => {
  let sum = 0;
  for (const data of channels) for (let at = from; at < to; at++) sum += data[at]! ** 2;
  return Math.sqrt(sum / Math.max((to - from) * channels.length, 1));
};

const samplesOf = ({ channels, rate }: Sound, from: number, to: number): readonly [number, number] => {
  const length = channels[0]?.length ?? 0;
  const at = (seconds: number): number => Math.min(Math.max(Math.round(seconds * rate), 0), length);
  return [at(from), at(to)];
};

function clickAt({ channels, rate }: Sound, from: number, to: number): Seam | null {
  const near = Math.min(Math.round(NEAR * rate), to - from);
  let worst: Seam | null = null;
  for (const data of channels) {
    const jump = Math.abs(data[from]! - data[to - 1]!);
    let usual = 0;
    for (let at = from + 1; at < from + near; at++) usual += Math.abs(data[at]! - data[at - 1]!);
    for (let at = to - near + 1; at < to; at++) usual += Math.abs(data[at]! - data[at - 1]!);
    usual /= Math.max(2 * (near - 1), 1);
    const over = Math.min(jump / (usual * USUAL), jump / JUMP);
    if (over > 1 && over > (worst?.over ?? 0)) worst = { kind: 'click', over, amount: jump / Math.max(usual, 1e-6) };
  }
  return worst;
}

function pauseAt({ channels, rate }: Sound, from: number, to: number): Seam | null {
  const most = Math.min(Math.round(LONGEST * rate), to - from);
  let [after, before] = [0, 0];
  while (after < most && peakAt(channels, from + after) < SILENCE) after++;
  // All of it is silent.
  if (after === to - from) return null;
  while (before < most && peakAt(channels, to - 1 - before) < SILENCE) before++;
  const seconds = (after + before) / rate;
  return seconds >= PAUSE ? { kind: 'pause', over: seconds / PAUSE, amount: seconds } : null;
}

function levelAt({ channels, rate }: Sound, from: number, to: number): Seam | null {
  const wide = Math.min(Math.round(WIDE * rate), to - from);
  const [start, end] = [rms(channels, from, from + wide), rms(channels, to - wide, to)];
  if (Math.max(start, end) < AUDIBLE || Math.min(start, end) < SILENCE) return null;
  const db = 20 * Math.log10(start / end);
  return Math.abs(db) >= LEVEL_DB ? { kind: 'level', over: Math.abs(db) / LEVEL_DB, amount: db } : null;
}

/** What is heard when a region begins again, in seconds of the clip. Null if nothing is. The worst if there are several. */
export function seamOf(sound: Sound, fromSeconds: number, toSeconds: number): Seam | null {
  const [from, to] = samplesOf(sound, fromSeconds, toSeconds);
  if (to - from < 2) return null;
  return [clickAt, pauseAt, levelAt].map((listen) => listen(sound, from, to)).filter((each) => each !== null).sort((a, b) => b.over - a.over)[0] ?? null;
}

/** How far the end is moved at most, in seconds. That is too little to be heard as another rhythm. */
const REACH = 0.025;
/** How long the sound before the end and before the start is compared, in seconds. */
const ALIKE = 0.004;

/**
 * Another end near this one after which the start sounds as if it belonged there: what comes before it is like what comes
 * before the start, or what would come after it is like the start. Null if there is none.
 */
export function betterEnd(sound: Sound, fromSeconds: number, toSeconds: number): number | null {
  const { channels, rate } = sound;
  const [from, to] = samplesOf(sound, fromSeconds, toSeconds);
  const length = channels[0]?.length ?? 0;
  const [reach, alike] = [Math.round(REACH * rate), Math.round(ALIKE * rate)];
  const places: { readonly at: number; readonly unlike: number }[] = [];
  for (let at = Math.max(to - reach, from + 2 * alike); at <= Math.min(to + reach, length); at++) {
    let [sum, count] = [0, 0];
    for (const data of channels) {
      // The step over the seam counts the most.
      sum += (data[at - 1]! - data[from]!) ** 2 * alike;
      count += alike;
      for (let far = 1; far <= alike; far += 2) {
        if (from - far >= 0) { sum += (data[at - far]! - data[from - far]!) ** 2; count += 1; }
        if (at + far < length) { sum += (data[at + far]! - data[from + far]!) ** 2; count += 1; }
      }
    }
    // Of places that are about the same, the nearer one.
    places.push({ at, unlike: (sum / count) * (1 + Math.abs(at - to) / reach) });
  }
  places.sort((a, b) => a.unlike - b.unlike);
  const found = places.slice(0, 50).find(({ at }) => at !== to && clickAt(sound, from, at) === null);
  return found === undefined ? null : found.at / rate;
}

/** The region without the silence at both of its ends, but for the hundredths of a second in which a sound comes and goes. Null if there is only silence. */
export function withoutPause(sound: Sound, fromSeconds: number, toSeconds: number): { readonly from: number; readonly to: number } | null {
  const { channels, rate } = sound;
  let [from, to] = samplesOf(sound, fromSeconds, toSeconds);
  const [first, last] = [from, to];
  while (from < to && peakAt(channels, from) < SILENCE) from++;
  if (from === to) return null;
  while (to > from && peakAt(channels, to - 1) < SILENCE) to--;
  const spare = Math.round(0.01 * rate);
  return { from: Math.max(from - spare, first) / rate, to: Math.min(to + spare, last) / rate };
}
