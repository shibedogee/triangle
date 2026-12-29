import { NameError } from '../errors.ts';
import type { EffectDraw, ShaderSource, ShaderValue, Texture } from '../render/types.ts';
import { current } from './running.ts';

/** Changes how something looks after it is drawn. */
export interface Effect {
  /** False turns it off without taking it away. */
  enabled: boolean;
}

/** The effects of a node, a layer or a camera. The first runs first. */
export class EffectList implements Iterable<Effect> {
  #effects: readonly EffectDraw[] = [];

  /** Adds an effect at the end and returns it. */
  add<T extends Effect>(effect: T): T {
    if (typeof (effect as Partial<EffectDraw>)?.kind !== 'string') {
      throw new TypeError('An effect comes from "Effects", such as Effects.glow(), or from "new ShaderEffect"');
    }
    if (!this.#effects.includes(effect as unknown as EffectDraw)) {
      this.#effects = [...this.#effects, effect as unknown as EffectDraw];
    }
    return effect;
  }

  /** Takes an effect away. */
  remove(effect: Effect): void {
    this.#effects = this.#effects.filter((other) => other !== (effect as unknown as EffectDraw));
  }

  clear(): void {
    this.#effects = [];
  }

  /** Those that are turned on. */
  get active(): readonly EffectDraw[] {
    return this.#effects.every(({ enabled }) => enabled) ? this.#effects : this.#effects.filter(({ enabled }) => enabled);
  }

  [Symbol.iterator](): Iterator<Effect> {
    return (this.#effects as unknown as readonly Effect[])[Symbol.iterator]();
  }
}

/** The ready-made effects with the values that they start with. Lengths are in meters. */
const DEFAULTS = {
  blur: { radius: 0.2 },
  glow: { color: 0xffffff, radius: 0.3, strength: 1 },
  outline: { color: 0x000000, width: 0.05 },
  dropShadow: { color: 0x000000, x: 0.1, y: 0.1, alpha: 0.5 },
  color: { brightness: 1, contrast: 1, saturation: 1, hue: 0 },
  flash: { color: 0xffffff, amount: 1 },
  dissolve: { amount: 0, edgeColor: 0xff8800 },
  bloom: { threshold: 0.7, strength: 1 },
  pixelate: { amount: 0.25 },
  wave: { amount: 0.5 },
  sway: { amount: 0.5 },
  vignette: { amount: 0.5 },
  scanlines: { amount: 0.5 },
  chromaticAberration: { amount: 0.5 },
} as const;

type EffectKind = keyof typeof DEFAULTS;
type Settings<K extends EffectKind> = { -readonly [S in keyof (typeof DEFAULTS)[K]]: number };
type EffectOf<K extends EffectKind> = Effect & Settings<K>;

function maker<K extends EffectKind>(kind: K) {
  return (settings: Partial<EffectOf<K>> = {}): EffectOf<K> => {
    const defaults: Readonly<Record<string, number>> = DEFAULTS[kind];
    for (const [name, value] of Object.entries(settings)) {
      if (name === 'enabled') continue;
      if (!(name in defaults)) {
        throw new NameError(`Effects.${kind} has no setting "${name}". It has: ${Object.keys(defaults).join(', ')}`, 'setting', name, Object.keys(defaults));
      }
      if (typeof value !== 'number') throw new TypeError(`"${name}" of Effects.${kind} must be a number`);
    }
    return { kind, enabled: true, ...defaults, ...settings } as unknown as EffectOf<K>;
  };
}

/** Makes the ready-made effects: `this.effects.add(Effects.outline({ color: 0xffffff }))`. */
export const Effects = Object.freeze({
  blur: maker('blur'),
  glow: maker('glow'),
  outline: maker('outline'),
  dropShadow: maker('dropShadow'),
  color: maker('color'),
  flash: maker('flash'),
  dissolve: maker('dissolve'),
  bloom: maker('bloom'),
  pixelate: maker('pixelate'),
  wave: maker('wave'),
  sway: maker('sway'),
  vignette: maker('vignette'),
  scanlines: maker('scanlines'),
  chromaticAberration: maker('chromaticAberration'),
});

const isTexture = (value: ShaderValue): value is Texture => typeof value === 'object' && 'destroy' in value;

/** Your own effect, from a shader file of the project. */
export class ShaderEffect implements Effect, EffectDraw {
  readonly kind = 'shader';
  readonly source: ShaderSource;
  readonly values = new Map<string, ShaderValue>();
  enabled = true;

  /** The file has to be loaded. `values` fills in the settings by name. */
  constructor(shader: string, values: Readonly<Record<string, ShaderValue>> = {}) {
    this.source = current('ShaderEffect').assets.shader(shader);
    for (const { name, first } of this.source.settings) if (first !== undefined) this.values.set(name, first);
    for (const [name, value] of Object.entries(values)) this.set(name, value);
  }

  set(name: string, value: ShaderValue): this {
    const { settings, textures } = this.source;
    const count = settings.find((setting) => setting.name === name)?.count;
    if (count === undefined && !textures.some((texture) => texture.name === name)) this.#unknown(name);
    if (count === undefined) {
      if (!isTexture(value)) throw new TypeError(`"${name}" of ${this.source.name} must be a texture`);
    } else if (typeof value !== 'number' && (isTexture(value) || value.length !== count)) {
      throw new TypeError(`"${name}" of ${this.source.name} must be ${count === 1 ? 'a number' : `${count} numbers`}`);
    }
    // A color fills three numbers.
    const isColor = typeof value === 'number' && count !== undefined && count >= 3;
    const color = value as number;
    this.values.set(
      name,
      isColor
        ? [((color >> 16) & 255) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255, 1].slice(0, count)
        : value,
    );
    return this;
  }

  get(name: string): ShaderValue {
    const value = this.values.get(name);
    if (value !== undefined) return value;
    if (name === 'time') return current('ShaderEffect').time.now;
    const setting = this.source.settings.find((each) => each.name === name) ?? this.#unknown(name);
    return setting.count === 1 ? 0 : Array.from({ length: setting.count }, () => 0);
  }

  #unknown(name: string): never {
    const { name: file, settings, textures } = this.source;
    const known = [...settings.map((setting) => setting.name), ...textures.map((texture) => texture.name)];
    throw new NameError(`${file} has no setting "${name}". Its settings are: ${known.join(', ') || 'none'}`, 'setting', name, known);
  }
}
