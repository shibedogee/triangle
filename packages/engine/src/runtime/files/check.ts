/** Small checks for parsed JSON. Each one either passes or throws an error that says where. */
import type { Rect } from '../../math.ts';
import type { Unknown } from '../../errors.ts';

interface FileErrorOptions extends ErrorOptions {
  readonly place?: Place;
  readonly unknown?: Unknown | undefined;
}

/** A problem in a file of the game. The message starts with the file and the place in it. */
export class FileError extends Error {
  override readonly name = 'FileError';
  /** Where it is, if that is known. */
  readonly place: Place | null;
  readonly unknown: Unknown | null;

  constructor(message: string, { place, unknown, ...options }: FileErrorOptions = {}) {
    super(message, options);
    this.place = place ?? null;
    this.unknown = unknown ?? null;
  }
}

/** A place in a file, such as `nodes[3].body` in `scenes/level_01.scene`. */
export class Place {
  readonly file: string;
  readonly path: string;

  constructor(file: string, path = '') {
    this.file = file;
    this.path = path;
  }

  /** Reads a place that `toString` wrote. No path has a colon in it. */
  static parse(text: string): Place {
    const [file = '', path = ''] = text.split(': ', 2);
    return new Place(file, path);
  }

  key(name: string): Place {
    return new Place(this.file, this.path === '' ? name : `${this.path}.${name}`);
  }

  index(index: number): Place {
    return new Place(this.file, `${this.path}[${index}]`);
  }

  toString(): string {
    return this.path === '' ? this.file : `${this.file}: ${this.path}`;
  }

  /** `problem` reads on from the place, as in "must be a number". */
  fail(problem: string, cause?: unknown, unknown?: Unknown): never {
    const message = this.path === '' ? `${this.file}: ${problem}` : `${this} ${problem}`;
    throw new FileError(message, { place: this, unknown, ...(cause !== undefined && { cause }) });
  }
}

export type Check = (value: unknown, at: Place) => void;

export interface OptionalCheck {
  readonly optional: Check;
}

/** A check for each key of T. The compiler sees to it that none is left out. */
export type Checks<T> = {
  readonly [K in keyof T]-?: Record<never, never> extends Pick<T, K> ? OptionalCheck : Check;
};

export function optional(check: Check): OptionalCheck {
  return { optional: check };
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** An object with these keys and no others. */
export function object<T>(checks: Checks<T>): Check {
  const entries = Object.entries<Check | OptionalCheck>(checks);
  const known = new Set(entries.map(([key]) => key));
  return (value, at) => {
    if (!isObject(value)) return at.fail('must be an object');
    for (const key of Object.keys(value)) {
      if (!known.has(key)) {
        at.fail(`has an unknown key "${key}". The known keys are: ${[...known].join(', ')}`, undefined, { kind: 'key', name: key, known: [...known] });
      }
    }
    for (const [key, check] of entries) {
      const present = value[key] !== undefined;
      if (typeof check === 'function') {
        if (!present) at.key(key).fail('is missing');
        check(value[key], at.key(key));
      } else if (present) {
        check.optional(value[key], at.key(key));
      }
    }
  };
}

/** An object with any keys, whose values all pass the same check. */
export function record(check: Check): Check {
  return (value, at) => {
    if (!isObject(value)) return at.fail('must be an object');
    for (const [key, item] of Object.entries(value)) check(item, at.key(key));
  };
}

/** Picks the check for an object by its `kind`. */
export function byKind(checks: Readonly<Record<string, Check>>): Check {
  const kinds = Object.keys(checks);
  return (value, at) => {
    if (!isObject(value)) return at.fail('must be an object');
    const { kind } = value;
    oneOf(...kinds)(kind, at.key('kind'));
    checks[kind as string]?.(value, at);
  };
}

export function arrayOf(check: Check, min = 0, max = Infinity): Check {
  return (value, at) => {
    if (!Array.isArray(value)) return at.fail('must be a list');
    if (value.length < min) at.fail(`must have at least ${min} item${min === 1 ? '' : 's'}`);
    if (value.length > max) at.fail(`must have at most ${max} items`);
    value.forEach((item, index) => {
      check(item, at.index(index));
    });
  };
}

/** Two values, such as [x, y]. */
export function pair(check: Check): Check {
  return (value, at) => {
    if (!Array.isArray(value) || value.length !== 2) return at.fail('must be a list of 2 numbers');
    check(value[0], at.index(0));
    check(value[1], at.index(1));
  };
}

export function oneOf(...values: readonly (string | number)[]): Check {
  const list = values.map((value) => JSON.stringify(value)).join(', ');
  return (value, at) => {
    if (!values.includes(value as string)) {
      const unknown = typeof value === 'string' ? { kind: 'value' as const, name: value, known: values.map(String) } : undefined;
      at.fail(`must be ${values.length === 1 ? list : `one of ${list}`}`, undefined, unknown);
    }
  };
}

function numberCheck(problem: string, test: (value: number) => boolean): Check {
  return (value, at) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || !test(value)) at.fail(problem);
  };
}

export const number = numberCheck('must be a number', () => true);
export const positive = numberCheck('must be a positive number', (value) => value > 0);
export const notNegative = numberCheck('must be 0 or more', (value) => value >= 0);
export const fraction = between(0, 1);

export function between(min: number, max: number): Check {
  return numberCheck(`must be a number from ${min} to ${max}`, (value) => value >= min && value <= max);
}

export function integer(min: number, max: number): Check {
  return numberCheck(
    max === Infinity ? `must be a whole number of at least ${min}` : `must be a whole number from ${min} to ${max}`,
    (value) => Number.isInteger(value) && value >= min && value <= max,
  );
}

export const boolean: Check = (value, at) => {
  if (typeof value !== 'boolean') at.fail('must be true or false');
};

/** `x` and `y` are the top left corner. */
export const rect: Check = object<Rect>({ x: number, y: number, width: positive, height: positive });

export const text: Check = (value, at) => {
  if (typeof value !== 'string' || value === '') at.fail('must be a text that is not empty');
};

/** Text can also be empty, for a script to fill in. */
export const words: Check = (value, at) => {
  if (typeof value !== 'string') at.fail('must be a text');
};

export const color: Check = (value, at) => {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) {
    at.fail('must be a color such as "#FF8800"');
  }
};

/** Turns a color that passed the check into 0xRRGGBB. */
export function parseColor(value: string): number {
  return Number.parseInt(value.slice(1), 16);
}

export function parseJson(source: string, file: string): unknown {
  try {
    return JSON.parse(source);
  } catch (error) {
    return new Place(file).fail(`is not valid JSON: ${(error as Error).message}`, error);
  }
}
