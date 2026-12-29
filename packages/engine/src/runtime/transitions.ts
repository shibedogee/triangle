import type { Ease } from '../easing.ts';
import { easeOf } from '../easing.ts';
import type { EffectDraw, Texture } from '../render/types.ts';

/** How one scene turns into the next. */
export interface Transition {
  /** Default `fade`. */
  readonly kind?: 'none' | 'fade' | 'shape' | 'pixelate';
  /** The picture for `shape`. The black parts change first and the white ones last. */
  readonly mask?: string;
  /** Seconds for all of it. Default 0.5. */
  readonly duration?: number;
  /** The color in the middle of a fade. Default black. */
  readonly color?: number;
  /** Default `linear`. */
  readonly ease?: Ease;
}

/** Covers the picture, and uncovers it when the next scene is there. */
export class Curtain {
  #effect: (EffectDraw & { amount: number }) | null = null;
  #ease: (t: number) => number = easeOf('linear');
  #half = 0.25;
  #largest = 1;
  /** From 0, open, to 1, closed. */
  #position = 0;
  #direction: -1 | 0 | 1 = 0;
  #arrived: (() => void) | null = null;

  /** The effects for the whole picture. */
  get effects(): readonly EffectDraw[] {
    return this.#effect === null || this.#position === 0 ? [] : [this.#effect];
  }

  /** Done when nothing of the old scene can be seen. */
  close(transition: Transition, mask: Texture | null): Promise<void> {
    const { kind = 'fade', duration = 0.5, color = 0x000000, ease = 'linear' } = transition;
    this.#finish();
    if (kind === 'none' || duration <= 0) {
      this.#position = 0;
      this.#effect = null;
      return Promise.resolve();
    }
    this.#ease = easeOf(ease);
    this.#half = duration / 2;
    this.#largest = kind === 'pixelate' ? 4 : 1;
    this.#effect =
      kind === 'fade'
        ? ({ kind: 'flash', enabled: true, color, amount: 0 } as EffectDraw & { amount: number })
        : kind === 'pixelate'
          ? { kind: 'pixelate', enabled: true, amount: 0 }
          : ({ kind: 'curtain', enabled: true, color, amount: 0, mask } as EffectDraw & { amount: number });
    return this.#go(1);
  }

  open(): Promise<void> {
    this.#finish();
    return this.#effect === null ? Promise.resolve() : this.#go(0);
  }

  #go(to: 0 | 1): Promise<void> {
    this.#direction = to === 1 ? 1 : -1;
    return new Promise((resolve) => {
      this.#arrived = resolve;
      this.advance(0);
    });
  }

  /** `dt` is in real seconds. */
  advance(dt: number): void {
    if (this.#direction === 0 || this.#effect === null) return;
    this.#position = Math.min(Math.max(this.#position + (this.#direction * dt) / this.#half, 0), 1);
    this.#effect.amount = this.#ease(this.#position) * this.#largest;
    if (this.#position === (this.#direction === 1 ? 1 : 0)) this.#finish();
  }

  #finish(): void {
    this.#direction = 0;
    const arrived = this.#arrived;
    this.#arrived = null;
    arrived?.();
  }
}
