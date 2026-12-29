import type { Page } from './display.ts';
import type { Edges } from './sprite.ts';

/** What `createPage` needs of the browser's `window`. Whatever is missing counts as not there. */
export interface PageWindow extends EventTarget {
  readonly document: EventTarget & { readonly hidden: boolean };
  readonly navigator: object;
}

const NO_EDGES: Edges = Object.freeze({ left: 0, top: 0, right: 0, bottom: 0 });

/** The page that shows the game in `canvas`. */
export function createPage(canvas: HTMLCanvasElement, win: PageWindow): Page {
  const window = win as Partial<Window> & PageWindow;
  const document = win.document as Partial<Document> & PageWindow['document'];
  const navigator = win.navigator as Partial<Navigator>;
  const listeners = new AbortController();
  const { signal } = listeners;
  const matches = (query: string): boolean => window.matchMedia?.(query).matches ?? false;
  const measure = createSafeAreaProbe(canvas, window, document);
  let edges = measure.read();

  const page: Page = {
    onChange: null,
    get visible() {
      return !document.hidden;
    },
    get fullscreen() {
      const element = document.fullscreenElement ?? null;
      return element !== null && (element === canvas || element.contains(canvas));
    },
    async setFullscreen(on) {
      if (on === this.fullscreen) return true;
      try {
        // What lies beside the canvas, such as buttons of the page, comes along with its parent.
        const element = canvas.parentElement ?? canvas;
        await (on ? element.requestFullscreen({ navigationUI: 'hide' }) : document.exitFullscreen?.());
        return true;
      } catch {
        return false;
      }
    },
    get orientation() {
      const { innerWidth = 1, innerHeight = 0 } = window;
      return innerWidth >= innerHeight ? 'landscape' : 'portrait';
    },
    get safeArea() {
      return edges;
    },
    get touch() {
      return (navigator.maxTouchPoints ?? 0) > 0;
    },
    get languages() {
      return navigator.languages ?? [];
    },
    get reducedMotion() {
      return matches('(prefers-reduced-motion: reduce)');
    },
    get online() {
      return navigator.onLine ?? true;
    },
    get cursor() {
      return canvas.style.cursor;
    },
    set cursor(cursor) {
      if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
    },
    vibrate(seconds) {
      navigator.vibrate?.(Math.max(seconds, 0) * 1000);
    },
    openUrl(url) {
      window.open?.(url, '_blank', 'noopener');
    },
    async copyText(text) {
      try {
        if (navigator.clipboard === undefined) return false;
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        return false;
      }
    },
    disconnect() {
      listeners.abort();
      measure.remove();
    },
  };

  const changed = (): void => {
    edges = measure.read();
    page.onChange?.();
  };
  document.addEventListener('visibilitychange', changed, { signal });
  document.addEventListener('fullscreenchange', changed, { signal });
  window.addEventListener('resize', changed, { signal });
  return page;
}

/** Only CSS knows the safe area, so an element that nobody sees takes its size from there. */
function createSafeAreaProbe(
  canvas: HTMLCanvasElement,
  window: Partial<Window>,
  document: Partial<Document>,
): { read(): Edges; remove(): void } {
  const probe = document.createElement?.('div');
  if (probe === undefined || document.body == null || window.getComputedStyle === undefined) {
    return { read: () => NO_EDGES, remove: () => {} };
  }
  const side = (name: string): string => `env(safe-area-inset-${name}, 0px)`;
  probe.style.cssText =
    'position:fixed;visibility:hidden;pointer-events:none;' +
    `padding:${side('top')} ${side('right')} ${side('bottom')} ${side('left')}`;
  document.body.append(probe);
  const { getComputedStyle } = window;
  return {
    read() {
      const box = canvas.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) return NO_EDGES;
      const style = getComputedStyle.call(window as Window, probe);
      const { innerWidth = box.right, innerHeight = box.bottom } = window;
      const covered = (padding: string, outside: number, size: number): number =>
        Math.min(Math.max((Number.parseFloat(padding) || 0) - outside, 0) / size, 1);
      return {
        left: covered(style.paddingLeft, box.left, box.width),
        top: covered(style.paddingTop, box.top, box.height),
        right: covered(style.paddingRight, innerWidth - box.right, box.width),
        bottom: covered(style.paddingBottom, innerHeight - box.bottom, box.height),
      };
    },
    remove: () => probe.remove(),
  };
}
