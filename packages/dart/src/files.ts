/** Gets the files that Dart publishes for web pages. Only for Node. */
import { readFile } from 'node:fs/promises';
import { Download, type OnProgress, type Place } from '@triangle/downloads';

export const VERSION = '3.14.5';
/** The compiler for playing and the language server, Dart's libraries for these two, and the same for the game, each with its SHA-256. */
const SUMS = {
  'worker.js': '84d633a69e12f96cb61a46aac4f95e664cd9d779875665795ab701e80892dd21',
  'worker.wasm': 'cb4e1b7821a00bdc48eeda8d96bf2f560e7dbfcc7b51ec35e7f63a48902ccf85',
  'sdk.tar': '5d4570cd699e54c666c886f25d75ded2780f0f6811dec5e1e15cb3758418aca6',
  'dart_sdk.js': 'db9fcf308cd19852a44c1a40daf3978ff28c396088934c35b70bb7a57965ee7c',
} as const;
export const PUBLISHED = Object.keys(SUMS) as readonly (keyof typeof SUMS)[];
/** The compiler for exported games, which is a part of this repository. Some servers don't know the ending `.mjs`. */
export const OWN = { 'dart2js.js': 'dart2js.mjs', 'dart2js.wasm': 'dart2js.wasm', 'dart2js_platform.dill': 'dart2js_platform.dill' } as const;

/** 40 MB, once for each version. */
const dart = new Download({
  ...{ name: 'Dart', folder: 'dart', version: VERSION, inZip: 'dartpad/', files: SUMS },
  address: `https://storage.googleapis.com/dart-archive/channels/stable/release/${VERSION}/dartpad/dartpad.zip`,
  size: 40_359_367,
  sha256: 'e82b1461daf9e130fce97c0f07b52a9ba98f355289dfa651b69b7bbc24b58a41',
});

/**
 * Where Dart is for a page with the editor, as `dart/state.json` says it: on this computer, on the web server with the
 * editor, to be downloaded first, there in another version than this Triangle needs, or nowhere, since this copy of the editor was built without it.
 */
export type DartPlace = 'here' | 'online' | 'missing' | 'old' | 'none';

/** Whether it is there, or only another version, or none. */
export const dartPlace = (): Place => dart.place();

/** Downloads the files if the right ones aren't there yet. */
export const install = (onProgress?: OnProgress, signal?: AbortSignal): Promise<void> => dart.install(onProgress, signal);

/** One of the files that a page needs for Dart, or null if there is no such file. It never downloads any: people are asked before that. */
export async function dartFile(name: string): Promise<Buffer | null> {
  if (Object.hasOwn(OWN, name)) return readFile(new URL(`../dart2js/${OWN[name as keyof typeof OWN]}`, import.meta.url));
  if (!(PUBLISHED as readonly string[]).includes(name)) return null;
  return dart.read(name);
}

/** Incline for Dart, and Dart's license, for the page. */
export async function inclineFiles(): Promise<{ readonly files: Readonly<Record<string, string>>; readonly license: string }> {
  const text = (path: string): Promise<string> => readFile(new URL(path, import.meta.url), 'utf8');
  const [incline, bridge, license] = await Promise.all([text('../../incline/dart/lib/incline.dart'), text('../../incline/dart/lib/src/bridge.dart'), text('../LICENSE-DART.txt')]);
  return { license, files: { 'incline.dart': incline, 'src/bridge.dart': bridge } };
}
