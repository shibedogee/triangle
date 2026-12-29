import type { AssetPath } from './names.js';
import type { Color } from './math.js';
import type { Texture } from './graphics.js';

/** Changes how something looks after it is drawn. All settings can be changed at any time. */
export interface Effect {
  /** False turns it off without taking it away. */
  enabled: boolean;
}

/** The effects of a node, a layer or a camera. The first runs first. */
export interface EffectList extends Iterable<Effect> {
  /** Adds an effect at the end and returns it. */
  add<T extends Effect>(effect: T): T;
  /** Takes an effect away. */
  remove(effect: Effect): void;
  /** Takes all effects away. */
  clear(): void;
}

/** Makes the edges soft. */
export interface BlurEffect extends Effect {
  /** Meters. */
  radius: number;
}

/** Shines around the edges. */
export interface GlowEffect extends Effect {
  /** The color of the glow. */
  color: Color;
  /** Meters. */
  radius: number;
  /** 1 is normal. */
  strength: number;
}

/** A line around the picture. */
export interface OutlineEffect extends Effect {
  /** The color of the line. */
  color: Color;
  /** Meters. */
  width: number;
}

/** A shadow behind the picture. */
export interface DropShadowEffect extends Effect {
  /** The color of the shadow. */
  color: Color;
  /** To the right, in meters. */
  x: number;
  /** Down, in meters. */
  y: number;
  /** 0 to 1. */
  alpha: number;
}

/** Changes all colors. 1 leaves each setting as it is, except `hue`. */
export interface ColorEffect extends Effect {
  /** 0 is black. */
  brightness: number;
  /** 0 is gray. */
  contrast: number;
  /** 0 is black and white. */
  saturation: number;
  /** Turns the colors around the color wheel, in radians. */
  hue: number;
}

/** Covers the picture with one color, such as a white flash when something is hit. */
export interface FlashEffect extends Effect {
  /** The color. */
  color: Color;
  /** 0 to 1. */
  amount: number;
}

/** Makes the picture vanish or appear in pieces. */
export interface DissolveEffect extends Effect {
  /** 0 shows all of it, 1 none. */
  amount: number;
  /** The color of the edge that is vanishing. */
  edgeColor: Color;
}

/** Lets the brightest parts shine over the rest. */
export interface BloomEffect extends Effect {
  /** How bright something must be, 0 to 1. */
  threshold: number;
  /** 1 is normal. */
  strength: number;
}

/** An effect with a single setting. */
export interface AmountEffect extends Effect {
  /** How strong it is. 0 has no effect. */
  amount: number;
}

/** Makes the ready-made effects: `this.effects.add(Effects.outline({ color: 0xffffff }))`. */
export declare const Effects: {
  /** Makes the edges soft. */
  blur(settings?: Partial<BlurEffect>): BlurEffect;
  /** Shines around the edges. */
  glow(settings?: Partial<GlowEffect>): GlowEffect;
  /** Draws a line around the picture. */
  outline(settings?: Partial<OutlineEffect>): OutlineEffect;
  /** Draws a shadow behind the picture. */
  dropShadow(settings?: Partial<DropShadowEffect>): DropShadowEffect;
  /** Changes brightness, contrast, saturation and hue. */
  color(settings?: Partial<ColorEffect>): ColorEffect;
  /** Covers the picture with one color. */
  flash(settings?: Partial<FlashEffect>): FlashEffect;
  /** Makes the picture vanish in pieces. */
  dissolve(settings?: Partial<DissolveEffect>): DissolveEffect;
  /** Lets bright parts shine. Mostly for a camera. */
  bloom(settings?: Partial<BloomEffect>): BloomEffect;
  /** Makes large pixels. `amount` is their size in meters. */
  pixelate(settings?: Partial<AmountEffect>): AmountEffect;
  /** Bends the picture in moving waves, such as under water. */
  wave(settings?: Partial<AmountEffect>): AmountEffect;
  /** Bends the top to and fro, such as grass in the wind. */
  sway(settings?: Partial<AmountEffect>): AmountEffect;
  /** Darkens the corners. Mostly for a camera. */
  vignette(settings?: Partial<AmountEffect>): AmountEffect;
  /** Draws the lines of an old screen. Mostly for a camera. */
  scanlines(settings?: Partial<AmountEffect>): AmountEffect;
  /** Moves red and blue apart at the edges. Mostly for a camera. */
  chromaticAberration(settings?: Partial<AmountEffect>): AmountEffect;
};

/** A value for a shader: a number, a color, up to four numbers, or an image. */
export type ShaderValue = number | readonly number[] | Texture;

/**
 * Your own effect, from a shader file of the project. Shaders are written once, in WGSL or in the
 * visual shader editor. The editor makes the GLSL for WebGL2 from it when the game is built, so a
 * shader has to be a file and can't be put together while the game runs.
 *
 * `apply` gets the color of a pixel and returns its new one. Colors are plain ones: alpha isn't
 * multiplied into them. `uv` goes from (0, 0) at the top left of the picture to (1, 1). In the
 * shader, `picture(uv)` gives the color at any other place, and `pictureSize()` the width and height
 * of the picture in meters. The settings are a struct at `@group(1) @binding(0)`. An image takes
 * two bindings, one for the texture and the next one for its sampler.
 *
 * A setting is 0 until a script sets it, unless the shader gives another value in a comment right
 * after it: `// = 0.5`, `// = 1, 0.5` or, for colors, `// = #FFD24A`. The comment can also say how
 * far the slider goes in the editor: `// = 0.5 [0, 1]`.
 *
 *     // shaders/fade.wgsl
 *     struct Settings {
 *       strength: f32, // = 0.5 [0, 1]
 *     }
 *     @group(1) @binding(0) var<uniform> settings: Settings;
 *     fn apply(color: vec4f, uv: vec2f) -> vec4f {
 *       return vec4f(color.rgb * settings.strength, color.a);
 *     }
 *
 *     // in a script
 *     const fade = this.effects.add(new ShaderEffect('shaders/fade.wgsl', { strength: 0.5 }));
 *     fade.set('strength', 1);
 *
 * A project for WebGL2 only can also have shaders in GLSL, whose files end in `.glsl`. Their settings
 * are uniforms, with the same comments:
 *
 *     // shaders/fade.glsl
 *     uniform float strength; // = 0.5 [0, 1]
 *     vec4 apply(vec4 color, vec2 uv) {
 *       return vec4(color.rgb * strength, color.a);
 *     }
 */
export declare class ShaderEffect implements Effect {
  /**
   * The file has to be loaded. An exposed field with `type: 'shader'` or `Assets.load` does that.
   * `values` fills in the settings by name.
   */
  constructor(shader: AssetPath, values?: Readonly<Record<string, ShaderValue>>);
  /** False turns it off without taking it away. */
  enabled: boolean;
  /** Changes a setting. Throws if the shader has none with this name. */
  set(name: string, value: ShaderValue): this;
  /** The present value of a setting. A setting called `time` counts the seconds by itself. */
  get(name: string): ShaderValue;
}
