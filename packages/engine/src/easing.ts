/** How changes speed up and slow down. Each curve goes from 0 at 0 to 1 at 1. */

import { NameError } from './errors.ts';

type Curve = (t: number) => number;

const FAMILIES = ['sine', 'quad', 'cubic', 'quart', 'expo', 'circ', 'back', 'elastic', 'bounce'] as const;

/** The names of the built-in easing curves. `In` starts slowly, `Out` ends slowly. */
export type EaseName = 'linear' | `${(typeof FAMILIES)[number]}${'In' | 'Out' | 'InOut'}`;

/** How a change speeds up and slows down: a name, or a function that takes and returns 0 to 1. */
export type Ease = EaseName | Curve;

const OVERSHOOT = 1.70158;

function bounceOut(t: number): number {
  const first = 7.5625;
  if (t < 1 / 2.75) return first * t * t;
  if (t < 2 / 2.75) return first * (t - 1.5 / 2.75) ** 2 + 0.75;
  if (t < 2.5 / 2.75) return first * (t - 2.25 / 2.75) ** 2 + 0.9375;
  return first * (t - 2.625 / 2.75) ** 2 + 0.984375;
}

/** The curves that start slowly. The other two forms are made from them. */
const IN: Readonly<Record<(typeof FAMILIES)[number], Curve>> = {
  sine: (t) => 1 - Math.cos((t * Math.PI) / 2),
  quad: (t) => t * t,
  cubic: (t) => t ** 3,
  quart: (t) => t ** 4,
  expo: (t) => (t <= 0 ? 0 : 2 ** (10 * t - 10)),
  circ: (t) => 1 - Math.sqrt(1 - Math.min(t * t, 1)),
  back: (t) => (OVERSHOOT + 1) * t ** 3 - OVERSHOOT * t * t,
  elastic: (t) =>
    t <= 0 ? 0 : t >= 1 ? 1 : -(2 ** (10 * t - 10)) * Math.sin(((t * 10 - 10.75) * 2 * Math.PI) / 3),
  bounce: (t) => 1 - bounceOut(1 - t),
};

function makeCurves(): Record<EaseName, Curve> {
  const curves: Record<string, Curve> = { linear: (t) => t };
  for (const family of FAMILIES) {
    const start = IN[family];
    curves[`${family}In`] = start;
    curves[`${family}Out`] = (t) => 1 - start(1 - t);
    curves[`${family}InOut`] = (t) => (t < 0.5 ? start(2 * t) / 2 : 1 - start(2 - 2 * t) / 2);
  }
  return curves as Record<EaseName, Curve>;
}

/** The easing curves as functions. */
export const Easing: Readonly<Record<EaseName, Curve>> = Object.freeze(makeCurves());

export function easeOf(ease: Ease): Curve {
  if (typeof ease === 'function') return ease;
  const curve = Object.hasOwn(Easing, ease) ? Easing[ease] : undefined;
  if (curve === undefined) {
    throw new NameError(`There is no easing curve "${ease}". The names are: ${Object.keys(Easing).join(', ')}`, 'easing', ease, Object.keys(Easing));
  }
  return curve;
}
