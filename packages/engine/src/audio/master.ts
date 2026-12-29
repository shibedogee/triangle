import type { Engine } from '@schmooky/zvuk';
import type { MasterChannel } from './bus.ts';
import { CEILING, gainOf } from './effects.ts';
import { EffectsInsert, loadEffects } from './effectsInsert.ts';
import type { EffectState } from './effects.worklet.ts';
import type { MasterDef } from './types.ts';

/**
 * zvuk has no place for effects on its master, so Triangle's go in before and after its volume. This
 * is the one part of zvuk used here that its types keep to themselves.
 */
const volumeOf = ({ master }: Engine): GainNode => (master as unknown as { readonly fader: GainNode }).fader;

const limiterAt = (ceiling: number): readonly EffectState[] => [
  { id: 0, kind: 'limiter', enabled: true, settings: { ceiling } },
];

/** Puts effects before the volume, where they are on the buses too. */
export function insertOnMaster(engine: Engine, insert: EffectsInsert): void {
  const { input } = engine.master;
  const volume = volumeOf(engine);
  input.disconnect(volume);
  input.connect(insert.input);
  insert.output.connect(volume);
}

/**
 * Makes Triangle's own limiter the last thing before the speakers. zvuk's is the browser's
 * compressor, which lets several loud sounds at once through at more than speakers can play. What is
 * above that is cut off, and crackles. It only stays where Triangle's can't run.
 */
export async function openMaster(
  engine: Engine,
  def: MasterDef,
  setEffects: MasterChannel['setEffects'],
  onError: (error: unknown) => void,
): Promise<MasterChannel> {
  const { context, master } = engine;
  const volume = volumeOf(engine);
  let { ceiling = CEILING } = def;
  let limiter: EffectsInsert | null = null;
  try {
    await loadEffects(context);
    limiter = new EffectsInsert(context, { effects: limiterAt(ceiling), duck: null }, null);
    master.setLimiter(null);
    volume.disconnect();
    volume.connect(limiter.input);
    limiter.output.connect(context.destination);
  } catch (error) {
    onError(error);
  }
  const meter = new AnalyserNode(context, { fftSize: 1024 });
  const samples = new Float32Array(meter.fftSize);
  volume.connect(meter);
  /** The highest sample of the last 20 ms, before the limiter. */
  const peak = (): number => {
    meter.getFloatTimeDomainData(samples);
    return samples.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);
  };
  return {
    get volume() {
      return master.volume;
    },
    set volume(volume) {
      master.volume = volume;
    },
    get muted() {
      return master.muted;
    },
    set muted(muted) {
      master.muted = muted;
    },
    get maxVoices() {
      return Infinity;
    },
    set maxVoices(_count) {
      throw new Error('The master has no limit for sounds. Set it on the buses');
    },
    get ceiling() {
      return ceiling;
    },
    set ceiling(decibels) {
      ceiling = decibels;
      limiter?.setEffects(limiterAt(decibels));
    },
    fadeTo: (volume, seconds) => void master.fadeTo(volume, seconds),
    meter: () => Math.min(peak(), gainOf(ceiling)),
    reduction: () => Math.max(20 * Math.log10(peak()) - ceiling, 0),
    setEffects,
  };
}
