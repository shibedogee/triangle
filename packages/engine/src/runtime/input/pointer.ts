import type { Vec2 } from '../../math.ts';
import { Button } from './button.ts';

export type PointerKind = 'mouse' | 'touch' | 'pen';

/** What the pointers of a game share. */
export interface PointerSurface {
  /** True while a physics step runs. */
  readonly inStep: boolean;
  /** Where a pixel of the picture is in the world. */
  readonly toWorld: (x: number, y: number) => Vec2;
}

/** The mouse, a finger or a pen. */
export class Pointer {
  /** Stays the same from touching the screen to letting go. */
  readonly id: number;
  readonly kind: PointerKind;
  readonly #surface: PointerSurface;
  readonly #button = new Button();
  readonly #next: Vec2;
  /** Where a button went down or was let go first since the last frame. */
  #changedAt: Readonly<Vec2> | null = null;
  #x: number;
  #y: number;
  #moved: Readonly<Vec2> = { x: 0, y: 0 };
  /** Which buttons are held, one bit each as in `PointerEvent.buttons`. */
  #buttons = 0;
  #last = 0;
  #inside = true;
  #time = 0;

  constructor(id: number, kind: PointerKind, x: number, y: number, surface: PointerSurface) {
    this.id = id;
    this.kind = kind;
    this.#surface = surface;
    this.#next = { x, y };
    this.#x = x;
    this.#y = y;
  }

  /**
   * Pixels of the game's resolution, from the left. In the frame in which a button went down or was let go, `x` and `y`
   * are where that happened, even if the pointer has moved on since. The next frame has the rest of the way.
   */
  get x(): number {
    return this.#x;
  }

  /** Pixels of the game's resolution, from the top. */
  get y(): number {
    return this.#y;
  }

  /** Where it is in the world, for the current camera. */
  get world(): Readonly<Vec2> {
    return this.#surface.toWorld(this.#x, this.#y);
  }

  /** How far it has moved since the last frame, in pixels. */
  get moved(): Readonly<Vec2> {
    return this.#moved;
  }

  /** Whether a button is held or the screen is touched. */
  get down(): boolean {
    return this.#button.down(this.#surface.inStep);
  }

  /** True in the frame in which it went down. */
  get pressed(): boolean {
    return this.#button.pressed(this.#surface.inStep);
  }

  /** True in the frame in which it was let go. */
  get released(): boolean {
    return this.#button.released(this.#surface.inStep);
  }

  /** Which button went down last: 0 is left, 1 middle, 2 right. */
  get button(): number {
    return this.#last;
  }

  /** When a button or finger went down or was let go last, in seconds on the clock of `Time.clock`. */
  get time(): number {
    return this.#time;
  }

  /** False for a mouse that has left the picture, for the engine. */
  get inside(): boolean {
    return this.#inside || this.#buttons !== 0;
  }

  /**
   * Takes what an event of the browser says. Returns the buttons that have changed, or null if
   * nothing has changed that anybody would call using it. `seconds` is when it happened.
   */
  set(x: number, y: number, buttons: number, seconds: number): readonly { button: number; down: boolean }[] | null {
    const isStill = this.#next.x === x && this.#next.y === y;
    this.#next.x = x;
    this.#next.y = y;
    this.#inside = true;
    const changes = BUTTONS.flatMap((button, bit) => {
      const down = (buttons & (1 << bit)) !== 0;
      if (down === ((this.#buttons & (1 << bit)) !== 0)) return [];
      if (down) this.#last = button;
      this.#button.hold(String(button), down);
      return [{ button, down }];
    });
    this.#buttons = buttons;
    if (changes.length > 0) {
      this.#time = seconds;
      this.#changedAt ??= { x, y };
    }
    return isStill && changes.length === 0 ? null : changes;
  }

  /** The mouse has left the picture. */
  exit(): void {
    this.#inside = false;
  }

  releaseAll(): void {
    this.#buttons = 0;
    this.#button.releaseAll();
  }

  beginFrame(seconds: number): void {
    const { x, y } = this.#changedAt ?? this.#next;
    this.#changedAt = null;
    this.#moved = { x: x - this.#x, y: y - this.#y };
    this.#x = x;
    this.#y = y;
    this.#button.beginFrame(seconds);
  }

  endStep(): void {
    this.#button.endStep();
  }

  forgetChanges(): void {
    this.#changedAt = null;
    this.beginFrame(0);
    this.#moved = { x: 0, y: 0 };
    this.#button.forgetChanges();
  }
}

/** The number of the button for each bit of `PointerEvent.buttons`. */
const BUTTONS = [0, 2, 1, 3, 4] as const;
