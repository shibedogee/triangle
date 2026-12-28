/**
 * Box2D works with 32-bit floats, and one NaN in it spreads to every body that it touches. So
 * every number from outside goes through here first.
 */
export function finite(value: number, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(Math.fround(value))) {
    throw new RangeError(`${name} must be a finite number, but is ${describe(value)}.`);
  }
  return value;
}

export function notNegative(value: number, name: string): number {
  if (finite(value, name) < 0) {
    throw new RangeError(`${name} must be 0 or more, but is ${value}.`);
  }
  return value;
}

/** Meters. Box2D treats lengths below this as zero. */
export const minLength = 0.005;
const maxLength = 100_000;

export function length(value: number, name: string): number {
  if (!(typeof value === 'number' && value >= minLength && value <= maxLength)) {
    throw new RangeError(
      `${name} must be between ${minLength} and ${maxLength} meters, but is ${describe(value)}.`,
    );
  }
  return value;
}

function describe(value: unknown): string {
  return typeof value === 'string' ? JSON.stringify(value) : String(value);
}
