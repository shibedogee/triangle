/** The nearest size that a canvas can have, in whole pixels from 1 to `max`. */
export function clampSize(size: number, max: number): number {
  return Math.min(Math.max(Math.round(size) || 1, 1), max);
}
