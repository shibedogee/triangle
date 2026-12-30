import type { Engine } from '@schmooky/zvuk';
import { LOUDEST, type MasterChannel } from './bus.ts';
import { CEILING, gainOf } from './effects.ts';
import { EffectsInsert, loadEffects } from './effectsInsert.ts';
import { StereoMeter } from './route.ts';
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

/** What leads to the volume of a master and makes it `LOUDEST` times as loud, since zvuk's volume ends at 1. */
const boosts = new WeakMap<Engine, GainNode>();

function boostOf(engine: Engine): GainNode {
  let boost = boosts.get(engine);
  if (boost === undefined) {
    const { context, master: { input } } = engine;
    const volume = volumeOf(engine);
    boost = new GainNode(context, { gain: LOUDEST });
    input.disconnect(volume);
    input.connect(boost).connect(volume);
    boosts.set(engine, boost);
  }
  return boost;
}

/** Puts effects before the volume, where they are on the buses too. */
export function insertOnMaster(engine: Engine, insert: EffectsInsert): void {
  const { input } = engine.master;
  const boost = boostOf(engine);
  input.disconnect(boost);
  input.connect(insert.input);
  insert.output.connect(boost);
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
  boostOf(engine);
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
  /** Before the limiter. */
  const meter = new StereoMeter(volume);
  return {
    get volume() {
      return master.volume * LOUDEST;
    },
    set volume(volume) {
      master.volume = volume / LOUDEST;
    },
    get muted() {
      return master.muted;
    },
    set muted(muted) {
      master.muted = muted;
    },
    get pan() {
      return 0;
    },
    set pan(_pan) {
      throw new Error('The master is always in the middle. Set the pan on the buses');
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
    fadeTo: (volume, seconds) => void master.fadeTo(volume / LOUDEST, seconds),
    meter: () => {
      const [left, right] = meter.read();
      return [Math.min(left, gainOf(ceiling)), Math.min(right, gainOf(ceiling))];
    },
    reduction: () => Math.max(20 * Math.log10(Math.max(...meter.read())) - ceiling, 0),
    setEffects,
  };
}
