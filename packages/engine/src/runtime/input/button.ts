/** What a button did since it was last looked at. */
interface Changes {
  pressed: boolean;
  released: boolean;
}

const none = (): Changes => ({ pressed: false, released: false });

/**
 * Something that is down while any of its sources (keys, a gamepad, the page) is. Presses and
 * releases are kept until a frame, and also until a physics step, has had the chance to see them.
 */
export class Button {
  readonly #sources = new Set<string>();
  readonly #waiting = none();
  readonly #frame = none();
  readonly #step = none();
  #held = 0;

  /** Returns whether that pressed it or let it go. */
  hold(source: string, on: boolean): boolean {
    if (on === this.#sources.has(source)) return false;
    if (on) {
      this.#sources.add(source);
      if (this.#sources.size > 1) return false;
      this.#waiting.pressed = true;
    } else {
      this.#sources.delete(source);
      if (this.#sources.size > 0) return false;
      this.#waiting.released = true;
    }
    return true;
  }

  /** Returns whether it was held. */
  releaseAll(): boolean {
    const wasHeld = this.#sources.size > 0;
    if (wasHeld) this.#waiting.released = true;
    this.#sources.clear();
    return wasHeld;
  }

  /** `seconds` have passed since the last frame. */
  beginFrame(seconds: number): void {
    const { pressed, released } = this.#waiting;
    if (pressed) this.#held = 0;
    else if (this.#sources.size > 0 || released) this.#held += seconds;
    this.#frame.pressed = pressed;
    this.#frame.released = released;
    this.#step.pressed ||= pressed;
    this.#step.released ||= released;
    this.#waiting.pressed = false;
    this.#waiting.released = false;
  }

  endStep(): void {
    this.#step.pressed = false;
    this.#step.released = false;
  }

  forgetChanges(): void {
    this.beginFrame(0);
    this.#frame.pressed = false;
    this.#frame.released = false;
    this.endStep();
  }

  pressed(inStep: boolean): boolean {
    return inStep ? this.#step.pressed : this.#frame.pressed;
  }

  released(inStep: boolean): boolean {
    return inStep ? this.#step.released : this.#frame.released;
  }

  /** Also true if it was let go before anyone could see it down. */
  down(inStep: boolean): boolean {
    return this.#sources.size > 0 || this.pressed(inStep);
  }

  /** How long it is held, and still when it is let go, for a jump that is charged. */
  heldFor(inStep: boolean): number {
    return this.down(inStep) || this.released(inStep) ? this.#held : 0;
  }
}
