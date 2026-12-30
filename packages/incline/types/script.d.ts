/** How the inspector shows a field, and what it allows. */
export interface ExposeOptions {
  /** Shown instead of the field's name. */
  readonly label?: string;
  /** Explains the field when the mouse rests on it. Without it, a comment above the field that begins with `**` does. */
  readonly tooltip?: string;
  /** Fields with the same group are shown together under this heading. */
  readonly group?: string;
  /** Shown after the number, such as `m/s`. */
  readonly unit?: string;
  /** The smallest number that can be entered. */
  readonly min?: number;
  /** The largest number. With `min` it makes the field a slider. */
  readonly max?: number;
  /** How much one click or drag changes the number. */
  readonly step?: number;
  /** Offers only these values, as a list to choose from. */
  readonly choices?: readonly (string | number)[];
  /**
   * What the field holds, where its first value doesn't show it. `node` and the asset kinds start
   * out as null. `angle` is edited in degrees and stored in radians.
   *
   * A field for a node holds the node itself, from `onReady` on. The scene file has its name, or its path such as
   * `House/Door`, and what is near the script's node is found first. A field that starts with a text, such as `''`, gets that name instead.
   *
   * A field for a color can be written as `"#FF8800"` in the scene file, also if it starts with a number such as `0xff8800`.
   */
  readonly type?:
    | 'node' | 'prefab' | 'scene' | 'texture' | 'sound' | 'font' | 'animation' | 'shader'
    | 'color' | 'angle' | 'point' | 'multiline';
}

/** What `@expose` is put on: a field of a script. */
type ExposeField = <This, Value>(
  value: undefined,
  context: ClassFieldDecoratorContext<This, Value>,
) => void;

/**
 * Lets the scene file set a field of a script, and the inspector show it:
 *
 *     @expose speed = 6.9;
 *     @expose({ min: 0, max: 30, unit: 'N s' }) jumpForce = 15;
 *
 * The value in the code is the one used where the scene doesn't set another. It also says what the
 * field holds, or `type` does: types that are written in TypeScript are gone when the game runs.
 *
 * It works in TypeScript and JavaScript. CoffeeScript has no decorators and uses `@exposed`, which
 * is described at `Node2D.exposed`.
 */
export declare const expose: ExposeField & ((options: ExposeOptions) => ExposeField);

/** What to do in one state of a `StateMachine`. All of it can be left out. */
export interface StateDef {
  /** Called when the state begins. `from` is the state before, or null at the start. */
  readonly enter?: (from: string | null) => void;
  /** Called by `machine.update(dt)` while the state lasts. */
  readonly update?: (dt: number) => void;
  /** Called when the state ends. */
  readonly exit?: (to: string) => void;
}

/**
 * Keeps track of what something is doing, such as an enemy that patrols, chases and attacks:
 *
 *     brain = new StateMachine({
 *       patrol: { update: (dt) => this.walk(dt) },
 *       chase: { enter: () => Audio.play('growl.wav') },
 *     }, 'patrol');
 */
export declare class StateMachine<State extends string> {
  /** The first state begins with the first `update` or `go`. */
  constructor(states: Readonly<Record<State, StateDef>>, first: State);
  /** The state it is in. */
  readonly current: State;
  /** Seconds since the state began. */
  readonly time: number;
  /** Goes to another state. Does nothing if it is in that state already. */
  go(state: State): void;
  /** Runs the present state. Call it from `onUpdate` or `onFixedUpdate`. */
  update(dt: number): void;
  /** Called after each change of state. */
  onChange(listener: (state: State, from: State) => void): () => void;
}
