import type { Rect } from '../math.ts';
import { type FittedPicture, placeInBox } from './aspect.ts';
import { openFile, saveFile } from './browser-files.ts';
import type { Page, TextField } from './display.ts';
import type { Edges } from './sprite.ts';

/** What `createPage` needs of the browser's `window`. Whatever is missing counts as not there. */
export interface PageWindow extends EventTarget {
  readonly document: EventTarget & { readonly hidden: boolean };
  readonly navigator: object;
}

const NO_EDGES: Edges = Object.freeze({ left: 0, top: 0, right: 0, bottom: 0 });

/** The page that shows the game in `canvas`. `size` is that of the picture, and can change. */
export function createPage(
  canvas: HTMLCanvasElement,
  win: PageWindow,
  size: FittedPicture,
): Page {
  const window = win as Partial<Window> & PageWindow;
  const document = win.document as Partial<Document> & PageWindow['document'];
  const navigator = win.navigator as Partial<Navigator>;
  const listeners = new AbortController();
  const { signal } = listeners;
  const matches = (query: string): boolean => window.matchMedia?.(query).matches ?? false;
  const measure = createSafeAreaProbe(canvas, size, window, document);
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
    measure() {
      edges = measure.read();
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
    openFile,
    saveFile,
    openField: (options) => openField(canvas, document, size, options),
    disconnect() {
      listeners.abort();
      measure.remove();
    },
  };

  const changed = (): void => {
    page.measure();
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
  size: FittedPicture,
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
      const { left, top, scale } = placeInBox(box, size);
      const width = size.width * scale;
      const height = size.height * scale;
      const covered = (padding: string, outside: number, length: number): number =>
        Math.min(Math.max((Number.parseFloat(padding) || 0) - outside, 0) / length, 1);
      return {
        left: covered(style.paddingLeft, left, width),
        top: covered(style.paddingTop, top, height),
        right: covered(style.paddingRight, innerWidth - left - width, width),
        bottom: covered(style.paddingBottom, innerHeight - top - height, height),
      };
    },
    remove: () => probe.remove(),
  };
}

/** The keys that leave a text field or say that it is done. The others are for typing. */
const FIELD_KEYS = ['Enter', 'Escape', 'Tab', 'ArrowUp', 'ArrowDown'];

/** An input of the page that nobody sees. The game draws what is in it. */
function openField(
  canvas: HTMLCanvasElement,
  document: Partial<Document>,
  size: FittedPicture,
  { text, maxLength }: { readonly text: string; readonly maxLength: number },
): TextField {
  const field = document.createElement?.('input');
  if (field === undefined) return { text, selection: [text.length, text.length], takeKeys: () => [], place() {}, close() {} };
  const listeners = new AbortController();
  const { signal } = listeners;
  let keys: string[] = [];
  field.type = 'text';
  field.autocomplete = 'off';
  field.spellcheck = false;
  field.setAttribute('aria-label', 'Text');
  if (maxLength !== Infinity) field.maxLength = maxLength;
  field.value = text;
  // Safari zooms in on fields with smaller letters.
  field.style.cssText = 'position:fixed;opacity:0;pointer-events:none;border:0;padding:0;font-size:16px;z-index:-1';
  field.addEventListener(
    'keydown',
    (event) => {
      // While a letter is put together, as in Japanese, these keys belong to that.
      if (!FIELD_KEYS.includes(event.key) || event.isComposing) return;
      event.preventDefault();
      keys.push(event.key === 'Tab' && event.shiftKey ? 'BackTab' : event.key);
    },
    { signal },
  );
  field.addEventListener('blur', () => keys.push('Escape'), { signal });
  // A click on the picture would take the keyboard away.
  canvas.addEventListener('mousedown', (event) => event.preventDefault(), { signal });
  (canvas.parentElement ?? document.body!).append(field);
  field.focus({ preventScroll: true });
  field.setSelectionRange(text.length, text.length);
  return {
    get text() {
      return field.value;
    },
    set text(text) {
      field.value = text;
    },
    get selection(): readonly [number, number] {
      return [field.selectionStart ?? 0, field.selectionEnd ?? 0];
    },
    set selection([from, to]: readonly [number, number]) {
      field.setSelectionRange(from, to);
    },
    takeKeys() {
      const taken = keys;
      if (taken.length > 0) keys = [];
      return taken;
    },
    place({ x, y, width, height }: Rect) {
      const { left, top, scale } = placeInBox(canvas.getBoundingClientRect(), size);
      const places = { left: left + x * scale, top: top + y * scale, width: width * scale, height: height * scale };
      for (const [side, value] of Object.entries(places)) field.style.setProperty(side, `${Math.round(value)}px`);
    },
    close() {
      listeners.abort();
      // Otherwise the page has the focus, and the game may not get keys any more.
      if (document.activeElement === field) canvas.focus({ preventScroll: true });
      field.remove();
    },
  };
}
