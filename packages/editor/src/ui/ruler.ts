const STEPS = [0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60];
/** Pixels from one time to the next, so that each can be read. */
const ROOM = 52;

/** The times that a ruler shows, in seconds up to `last`. `scale` is how many pixels a second has. */
export function rulerTimes(last: number, scale: number): readonly number[] {
  const step = STEPS.find((each) => each * scale >= ROOM) ?? 120;
  return Array.from({ length: Math.floor(last / step + 1e-6) + 1 }, (_, index) => Number((index * step).toFixed(2)));
}
