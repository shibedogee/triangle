/** Finds what scripts use of a browser and native games don't have. The script editor offers all of it, since games on the web do. */
import type { Esbuild } from './index.ts';

const NAMES: readonly (readonly [names: string, instead?: string])[] = [
  ['document', 'For files, Device.openFile and Device.saveFile work'],
  ['history getComputedStyle requestIdleCallback DOMParser XMLSerializer MutationObserver ResizeObserver IntersectionObserver'],
  ['HTMLElement HTMLCanvasElement HTMLImageElement HTMLInputElement HTMLAudioElement HTMLVideoElement'],
  ['addEventListener removeEventListener dispatchEvent', 'Input, Display and Events work'],
  ['Event CustomEvent EventTarget', 'Events works'],
  ['innerWidth innerHeight outerWidth outerHeight devicePixelRatio screen visualViewport', 'Display works'],
  ['navigator', 'Device and Input work'],
  ['localStorage sessionStorage indexedDB caches cookieStore', 'Settings and Save work'],
  ['open', 'Device.openUrl works'],
  ['alert confirm prompt print', 'Panel, Label and Button work'],
  ['Image createImageBitmap', 'Assets works'],
  ['ImageData ImageBitmap OffscreenCanvas Path2D VideoFrame'],
  ['crypto', 'Random works'],
  ['XMLHttpRequest', 'Assets works'],
  ['WebSocket EventSource WebTransport RTCPeerConnection BroadcastChannel MessageChannel Worker SharedWorker'],
  ['File FileReader', 'Device.openFile works'],
  ['FormData Headers Request Response AbortController AbortSignal DOMException'],
  ['ReadableStream WritableStream TransformStream CompressionStream DecompressionStream'],
  ['OfflineAudioContext OscillatorNode BiquadFilterNode ConvolverNode DelayNode PannerNode WaveShaperNode PeriodicWave MediaRecorder MediaStream'],
  ['speechSynthesis SpeechSynthesisUtterance Notification'],
];

/** Names of the browser that native games don't have, with what works in both, or an empty text. */
export const ONLY_IN_BROWSERS: Readonly<Record<string, string>> = Object.fromEntries(NAMES.flatMap(([names, instead = '']) => names.split(' ').map((name) => [name, instead])));

const ANY = new RegExp(`\\b(?:${Object.keys(ONLY_IN_BROWSERS).join('|')})\\b`);
/** The name in the result, in place of the browser's. */
const mark = (name: string): string => `triangle_only_in_browsers_${name}`;
/** esbuild only puts them where the script has no such name itself. */
const define = Object.fromEntries(Object.keys(ONLY_IN_BROWSERS).flatMap((name) => ['', 'window.', 'globalThis.', 'self.'].map((before) => [before + name, mark(name)])));

/** Whether a script looks if it has the name, as with `typeof document`. It most likely knows what to do without it then. */
const asksFor = (code: string, name: string): boolean => new RegExp(`typeof ${name}\\b|!${name}\\b|\\(${name}\\)|\\b${name}(?:\\?\\.| (?:\\?\\?|\\|\\||&&) )`).test(code);

/** What can have a name in it that isn't one: comments and texts, also those of CoffeeScript. */
const beside = (isCoffee: boolean): string => `${isCoffee ? '###[\\s\\S]*?###|#(?!\\{).*' : '\\/\\*[\\s\\S]*?\\*\\/|\\/\\/.*'}|"(?:\\\\[\\s\\S]|[^"\\\\\\n])*"|'(?:\\\\[\\s\\S]|[^'\\\\\\n])*'`;

function placeOf(name: string, source: string, isCoffee: boolean): number {
  const pattern = new RegExp(`${beside(isCoffee)}|(?<![\\w$@#]|(?<!\\b(?:window|globalThis|self))\\.)${name}(?![\\w$])`, 'g');
  for (const { 0: piece, index } of source.matchAll(pattern)) if (piece === name) return index;
  return Math.max(source.indexOf(name), 0);
}

/** `code` is what became of `source`, if that is in CoffeeScript. Gives where each name is for the first time. */
export async function browserNamesIn(esbuild: Esbuild, source: string, code: string, loader: 'js' | 'ts'): Promise<readonly { readonly at: number; readonly message: string }[]> {
  if (!ANY.test(code)) return [];
  let text: string;
  try {
    const { outputFiles } = await esbuild.build({ stdin: { contents: code, loader }, define, write: false, target: 'es2022', charset: 'utf8', logLevel: 'silent' });
    text = outputFiles![0]!.text;
  } catch {
    // The build says what is wrong with it.
    return [];
  }
  return Object.entries(ONLY_IN_BROWSERS)
    .filter(([name]) => text.includes(mark(name)) && !asksFor(text, mark(name)))
    .map(([name, instead]) => ({
      at: placeOf(name, source, source !== code),
      message: `“${name}” is only there in browsers, and native games run without one${instead === '' ? '' : `. ${instead} in both`}`,
    }))
    .sort((a, b) => a.at - b.at);
}
