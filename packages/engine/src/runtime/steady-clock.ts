import type { Clock } from './game-loop.ts';

/** Counts for a page that nobody sees. Browsers slow the timers of such a page down, but not those of a worker. */
const TICKING = 'setInterval(() => postMessage(0), 1000 / 60)';

function startTicking(tick: () => void): () => void {
  try {
    const address = URL.createObjectURL(new Blob([TICKING], { type: 'text/javascript' }));
    const worker = new Worker(address);
    worker.onmessage = tick;
    return () => {
      worker.terminate();
      URL.revokeObjectURL(address);
    };
  } catch {
    // A page can forbid workers. Then the game goes on more slowly.
    const timer = setInterval(tick, 1000 / 60);
    return () => clearInterval(timer);
  }
}

/** Gives frames also while nobody sees the page, when the browser has none. */
export function createSteadyClock(): Clock {
  let waiting: ((time: number) => void) | null = null;
  let request = 0;
  let stopTicking: (() => void) | null = null;

  const frame = (): void => {
    const callback = waiting;
    waiting = null;
    callback?.(performance.now());
  };
  const listen = (): void => {
    stopTicking?.();
    stopTicking = document.hidden ? startTicking(frame) : null;
    // A request from before may still be there, and a second one would make the game twice as fast.
    cancelAnimationFrame(request);
    if (!document.hidden && waiting !== null) request = requestAnimationFrame(frame);
  };
  let listens = false;

  return {
    now: () => performance.now(),
    requestFrame(callback) {
      waiting = callback;
      if (!listens) {
        listens = true;
        document.addEventListener('visibilitychange', listen);
        listen();
      } else if (!document.hidden) request = requestAnimationFrame(frame);
      return 1;
    },
    cancelFrame() {
      waiting = null;
      listens = false;
      document.removeEventListener('visibilitychange', listen);
      cancelAnimationFrame(request);
      stopTicking?.();
      stopTicking = null;
    },
  };
}
