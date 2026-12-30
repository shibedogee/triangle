/** Timers and frames, which the runtime's frames drive. */

interface Timer {
  readonly run: () => void;
  readonly every: number | null;
  due: number;
}

const timers = new Map<number, Timer>();
let frames = new Map<number, (now: number) => void>();
let lastId = 0;

/** `nativeNow` begins somewhere, and scripts expect a time since the start. All times are changed alike. */
export const now = (): number => nativeNow();

export function report(error: unknown): void {
  console.error(error);
}

/** A mistake in what it runs doesn't stop anything else. */
export function attempt(run: () => void): void {
  try {
    run();
  } catch (error) {
    report(error);
  }
}

function addTimer(run: unknown, ms: unknown, values: readonly unknown[], repeats: boolean): number {
  if (typeof run !== 'function') throw new TypeError('A timer needs a function');
  const wait = Math.max(Number(ms) || 0, repeats ? 1 : 0);
  lastId += 1;
  timers.set(lastId, { run: () => run(...values), every: repeats ? wait : null, due: now() + wait });
  return lastId;
}

export const setTimeout = (run: unknown, ms?: unknown, ...values: unknown[]): number => addTimer(run, ms, values, false);
export const setInterval = (run: unknown, ms?: unknown, ...values: unknown[]): number => addTimer(run, ms, values, true);
export const clearTimeout = (id: unknown): void => void timers.delete(id as number);

/** Runs it at the start of the next frame. */
export const nextTurn = (run: () => void): void => void addTimer(run, 0, [], false);

export function requestAnimationFrame(callback: (now: number) => void): number {
  frames.set(++lastId, callback);
  return lastId;
}
export const cancelAnimationFrame = (id: number): void => void frames.delete(id);

export function runTimers(): void {
  const time = now();
  // In the order in which they are due. Those that are added meanwhile wait for the next frame.
  const due = [...timers].filter(([, timer]) => timer.due <= time).sort(([, one], [, other]) => one.due - other.due);
  for (const [id, timer] of due) {
    if (!timers.has(id)) continue;
    if (timer.every === null) timers.delete(id);
    else timer.due = Math.max(timer.due + timer.every, time);
    attempt(timer.run);
  }
}

export function runFrames(time: number): void {
  const now = frames;
  frames = new Map();
  for (const callback of now.values()) attempt(() => callback(time));
}
