import { arrayOf, type Check, integer, object, oneOf, optional } from '../files/check.ts';

/** What makes an action happen. */
export type Binding =
  /** A key by its place on the keyboard, as `KeyboardEvent.code` names it. */
  | { readonly key: string }
  /** 0 is the left button, 1 the middle and 2 the right one. */
  | { readonly mouse: number }
  /** Of the standard gamepad: 0 to 3 are the bottom, right, left and top button. */
  | { readonly gamepadButton: number }
  /** 0 and 1 are x and y of the left stick, 2 and 3 of the right one. Only for `analog`. */
  | { readonly gamepadAxis: number }
  /** A finger on half of the screen. */
  | { readonly touch: 'left' | 'right' };

/** A binding as it is written down. A text is a key, so `"Space"` is short for `{ key: "Space" }`. */
export type BindingDef = string | Binding;

/** The bindings of an axis: to -1, to 1, and those that give any value between. */
export interface AxisBindings<T extends BindingDef = Binding> {
  /** Lead to -1, which is left or up. */
  readonly negative?: readonly T[];
  /** Lead to 1, which is right or down. */
  readonly positive?: readonly T[];
  /** Give any value between: the sticks of a gamepad. */
  readonly analog?: readonly T[];
}

export const checkKey: Check = (value, at) => {
  // The full list of codes is long and grows, but none of them is a single character like "a".
  if (typeof value !== 'string' || !/^[A-Z][A-Za-z0-9]+$/.test(value)) {
    at.fail('must be a KeyboardEvent.code such as "KeyA", "ArrowLeft" or "Space"');
  }
};

const KINDS: Readonly<Record<string, Check>> = {
  key: object<{ key: string }>({ key: checkKey }),
  mouse: object<{ mouse: number }>({ mouse: integer(0, 4) }),
  gamepadButton: object<{ gamepadButton: number }>({ gamepadButton: integer(0, 16) }),
  touch: object<{ touch: string }>({ touch: oneOf('left', 'right') }),
};
const STICK = object<{ gamepadAxis: number }>({ gamepadAxis: integer(0, 3) });

const kindOf = (value: unknown): string =>
  typeof value === 'object' && value !== null ? (Object.keys(value)[0] ?? '') : '';

/** Something that is on or off. */
const checkSwitch: Check = (value, at) => {
  if (typeof value === 'string') return checkKey(value, at);
  const kind = kindOf(value);
  if (kind === 'gamepadAxis') at.fail('is a stick, which only an axis can have, in its "analog"');
  const check = KINDS[kind];
  if (check === undefined) {
    return at.fail(`must be a key such as "KeyA", or an object with one of: ${Object.keys(KINDS).join(', ')}`);
  }
  check(value, at);
};

const checkStick: Check = (value, at) => {
  if (kindOf(value) !== 'gamepadAxis') at.fail('must be a stick, such as { "gamepadAxis": 0 }');
  STICK(value, at);
};

export const checkBindings = arrayOf(checkSwitch);

const AXIS = {
  negative: optional(checkBindings),
  positive: optional(checkBindings),
  analog: optional(arrayOf(checkStick)),
};
export const axisChecks: Readonly<typeof AXIS> = AXIS;
export const checkAxisBindings = object<AxisBindings>(AXIS);

export function readBindings(defs: readonly BindingDef[] = []): Binding[] {
  return defs.map((def) => (typeof def === 'string' ? { key: def } : { ...def }));
}

export function readAxisBindings({ negative, positive, analog }: AxisBindings<BindingDef>): Required<AxisBindings> {
  return { negative: readBindings(negative), positive: readBindings(positive), analog: readBindings(analog) };
}

/** The name of what a binding listens to. Each key, button and side of the screen has its own. */
export function sourceOf(binding: Binding): string {
  if ('key' in binding) return binding.key;
  if ('mouse' in binding) return `mouse ${binding.mouse}`;
  if ('gamepadButton' in binding) return `gamepad ${binding.gamepadButton}`;
  if ('touch' in binding) return `touch ${binding.touch}`;
  return `stick ${binding.gamepadAxis}`;
}

const MOUSE = ['Left mouse button', 'Middle mouse button', 'Right mouse button', 'Mouse back', 'Mouse forward'];
const GAMEPAD = [
  ...['Bottom button', 'Right button', 'Left button', 'Top button'],
  ...['Left bumper', 'Right bumper', 'Left trigger', 'Right trigger'],
  ...['Select', 'Start', 'Left stick', 'Right stick'],
  ...['D-pad up', 'D-pad down', 'D-pad left', 'D-pad right', 'Home'],
];
const STICKS = ['Left stick sideways', 'Left stick up and down', 'Right stick sideways', 'Right stick up and down'];

/** What to call a binding in a menu, in English. `keyNames` are those of the player's keyboard. */
export function nameOf(binding: Binding, keyNames: ReadonlyMap<string, string> | null): string {
  if ('mouse' in binding) return MOUSE[binding.mouse] ?? `Mouse button ${binding.mouse}`;
  if ('gamepadButton' in binding) return GAMEPAD[binding.gamepadButton] ?? `Button ${binding.gamepadButton}`;
  if ('gamepadAxis' in binding) return STICKS[binding.gamepadAxis] ?? `Stick ${binding.gamepadAxis}`;
  if ('touch' in binding) return `Tap on the ${binding.touch}`;
  const { key } = binding;
  const own = keyNames?.get(key);
  if (own !== undefined) return own.toUpperCase();
  const plain = key.replace(/^(Key|Digit)(?=.$)/, '').replace(/^Arrow(.+)/, '$1 arrow');
  const [, name = plain, side] = /^(Control|Shift|Alt|Meta)(Left|Right)$/.exec(plain) ?? [];
  // `PageUp` is written as "Page Up".
  return `${side === undefined ? '' : `${side} `}${name.replace(/(?<=[a-z])(?=[A-Z0-9])/g, ' ')}`;
}
