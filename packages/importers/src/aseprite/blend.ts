/** The blend modes of Aseprite, as the W3C's "Compositing and Blending" defines those that both have. */
import type { BlendMode } from 'aseprite-io';

/** Mixes one channel of what is behind with the same one of what is in front. All are from 0 to 1. */
type Mix = (behind: number, front: number) => number;
type Color = readonly [red: number, green: number, blue: number];

const multiply: Mix = (b, s) => b * s;
const screen: Mix = (b, s) => b + s - b * s;
const hardLight: Mix = (b, s) => (s <= 0.5 ? multiply(b, 2 * s) : screen(b, 2 * s - 1));

const MIXES: Partial<Record<BlendMode, Mix>> = {
  multiply,
  screen,
  overlay: (b, s) => hardLight(s, b),
  darken: Math.min,
  lighten: Math.max,
  'color-dodge': (b, s) => (b === 0 ? 0 : b >= 1 - s ? 1 : b / (1 - s)),
  'color-burn': (b, s) => (b === 1 ? 1 : 1 - b >= s ? 0 : 1 - (1 - b) / s),
  'hard-light': hardLight,
  'soft-light': (b, s) => {
    if (s <= 0.5) return b - (1 - 2 * s) * b * (1 - b);
    const root = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
    return b + (2 * s - 1) * (root - b);
  },
  difference: (b, s) => Math.abs(b - s),
  exclusion: (b, s) => b + s - 2 * b * s,
  addition: (b, s) => Math.min(b + s, 1),
  subtract: (b, s) => Math.max(b - s, 0),
  divide: (b, s) => (b === 0 ? 0 : b >= s ? 1 : b / s),
};

const lightness = ([r, g, b]: Color): number => 0.3 * r + 0.59 * g + 0.11 * b;
const saturation = (color: Color): number => Math.max(...color) - Math.min(...color);

/** Gives a color this lightness, and takes out as much color as it needs for that. */
function withLightness(color: Color, wanted: number): Color {
  const change = wanted - lightness(color);
  const moved = color.map((channel) => channel + change);
  const [low, high] = [Math.min(...moved), Math.max(...moved)];
  return moved.map((channel) => {
    let value = channel;
    if (low < 0) value = wanted + ((value - wanted) * wanted) / (wanted - low);
    if (high > 1) value = wanted + ((value - wanted) * (1 - wanted)) / (high - wanted);
    return value;
  }) as unknown as Color;
}

function withSaturation(color: Color, wanted: number): Color {
  const low = Math.min(...color);
  const range = saturation(color);
  return color.map((channel) => (range === 0 ? 0 : ((channel - low) * wanted) / range)) as unknown as Color;
}

/** Those that look at all three channels at once. */
const COLOR_MIXES: Partial<Record<BlendMode, (behind: Color, front: Color) => Color>> = {
  hue: (b, s) => withLightness(withSaturation(s, saturation(b)), lightness(b)),
  saturation: (b, s) => withLightness(withSaturation(b, saturation(s)), lightness(b)),
  color: (b, s) => withLightness(s, lightness(b)),
  luminosity: (b, s) => withLightness(b, lightness(s)),
};

/** Puts one pixel over another. Both are four bytes: red, green, blue and alpha. `opacity` is from 0 to 1. */
export function blendPixel(target: Uint8Array, at: number, source: Uint8Array, from: number, opacity: number, mode: BlendMode): void {
  const alpha = byteOf((source[from + 3]! / 255) * opacity);
  if (alpha === 0) return;
  const behind = target[at + 3]!;
  if (behind === 0 || (alpha === 255 && mode === 'normal')) {
    target[at] = source[from]!;
    target[at + 1] = source[from + 1]!;
    target[at + 2] = source[from + 2]!;
    target[at + 3] = alpha;
    return;
  }
  const result = alpha + behind - byteOf((alpha / 255) * (behind / 255));
  const mix = MIXES[mode];
  const mixColor = COLOR_MIXES[mode];
  const colorAt = (data: Uint8Array, index: number): Color => [data[index]! / 255, data[index + 1]! / 255, data[index + 2]! / 255];
  const mixed = mixColor?.(colorAt(target, at), colorAt(source, from));
  // Where nothing is behind it, a color stays as it is. Aseprite mixes a little more than the W3C says.
  const [front, back] = [alpha / 255, behind / 255];
  const share = 1 - (1 - back) * (1 - back * front);
  for (let channel = 0; channel < 3; channel++) {
    const b = target[at + channel]!;
    const s = source[from + channel]!;
    const color = mixed?.[channel] ?? mix?.(b / 255, s / 255);
    const shown = color === undefined ? s : (1 - share) * s + share * color * 255;
    // Rounded towards what is behind, as in Aseprite.
    target[at + channel] = b + Math.trunc(((shown - b) * alpha) / result + (color === undefined ? 0 : Math.sign(shown - b) / 2));
  }
  target[at + 3] = result;
}

const byteOf = (value: number): number => Math.round(value * 255);
