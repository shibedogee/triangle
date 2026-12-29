/** From `at` on, seconds on the clock of the sound, a song moves with `speed` from the place `from`. */
interface Stretch {
  readonly at: number;
  readonly from: number;
  readonly speed: number;
}

/**
 * Where a song is at each moment of the clock of the sound. What is changed counts from a moment that
 * is still to come, so the places before it stay right. That is needed because the player hears a
 * moment later than it is mixed.
 */
export class Playhead {
  #length: number | null = null;
  /** In the order of `at`. Before the first one, the song stands at its place. */
  #stretches: readonly Stretch[] = [{ at: 0, from: 0, speed: 0 }];

  /** After `length` seconds it begins again from now on, or null for not any more. `at` is what is heard now. */
  repeat(length: number | null, at: number): void {
    if (this.#length !== null) {
      const over = Math.max(Math.floor(this.#far(at) / this.#length), 0) * this.#length;
      this.#stretches = this.#stretches.map((stretch) => ({ ...stretch, from: stretch.from - over }));
    }
    this.#length = length;
  }

  /** How many changes are kept. */
  get size(): number {
    return this.#stretches.length;
  }

  #stretchAt(at: number): Stretch {
    return this.#stretches.findLast((stretch) => stretch.at <= at) ?? this.#stretches[0]!;
  }

  /** The place without the rounds that are over. */
  #far(at: number): number {
    const { at: start, from, speed } = this.#stretchAt(at);
    return from + Math.max(at - start, 0) * speed;
  }

  /** Seconds since the start of the song. Negative before it. */
  at(at: number): number {
    return this.#wrap(this.#far(at));
  }

  #wrap(place: number): number {
    return this.#length !== null && place >= this.#length ? place % this.#length : place;
  }

  /** From `at` on it moves on from `place`, and stands there until then. */
  jump(at: number, place: number, speed: number): void {
    this.#stretches = [{ at, from: place, speed }];
  }

  stand(place: number): void {
    this.jump(0, place, 0);
  }

  setSpeed(at: number, speed: number): void {
    const next = { at, from: this.#far(at), speed };
    const [first] = this.#stretches;
    this.#stretches =
      at <= first!.at ? [{ ...first!, speed }] : [...this.#stretches.filter((stretch) => stretch.at < at), next];
  }

  /** Drops what only says something about the time before `at`. */
  forget(at: number): void {
    const now = this.#stretches.findLastIndex((stretch) => stretch.at <= at);
    if (now > 0) this.#stretches = this.#stretches.slice(now);
  }

  /** The first moment after `after` in which it comes to a place, or null if it doesn't. */
  whenAt(place: number, after: number): number | null {
    if (this.#length !== null && place >= this.#length) return null;
    for (const [index, { at, from, speed }] of this.#stretches.entries()) {
      const until = this.#stretches[index + 1]?.at ?? Infinity;
      if (until <= after || speed <= 0) continue;
      const begin = from + Math.max(after - at, 0) * speed;
      const rounds = this.#length === null ? 0 : Math.max(Math.ceil((begin - place) / this.#length - 1e-9), 0);
      const far = place + rounds * (this.#length ?? 0);
      if (far < begin - 1e-9) continue;
      const when = at + (far - from) / speed;
      if (when < until) return when;
    }
    return null;
  }
}
