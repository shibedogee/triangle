/** Makes a web page out of a project. Runs in Node and in browsers. */
import type { BuildOptions } from '@triangle/scripts';
import { LoadError, type ProjectFile } from 'triangle/files';
import { pageHtml } from './html.ts';
import { type FileSource, type Problem, readGame } from './project.ts';
import { bundlePage } from './single.ts';

export type { FileSource, Problem } from './project.ts';
export { zip } from './zip.ts';

export interface ExportOptions {
  readonly esbuild: BuildOptions['esbuild'];
  /** Dart's compiler, which is only asked for if the game has a script in Dart. */
  readonly dart?: BuildOptions['dart'];
  /** The project folder. */
  readonly source: FileSource;
  /** The built engine: `dist` of this package. */
  readonly engine: FileSource;
  /** Default `project.triangle`. */
  readonly projectFile?: string;
  /**
   * `folder` gives an `index.html` with files beside it, for any web server. `html` gives one HTML
   * file with everything in it, which also runs when it is opened from the disk. Default `folder`.
   */
  readonly shape?: 'folder' | 'html';
  /** Default the name of the project. */
  readonly title?: string;
  /** Path of a picture of the project for the browser's tab. */
  readonly icon?: string;
  /** Default the one of the project. */
  readonly renderer?: NonNullable<ProjectFile['rendering']>['renderer'];
  /** Lets `Debug` work, and leaves the scripts readable. Default false. */
  readonly debug?: boolean;
  /** Default true, and false with `debug`. */
  readonly minify?: boolean;
  /** Adds what lets the browser show the original scripts, which are in it as text. Default as `debug`. */
  readonly sourceMap?: boolean;
  /**
   * Leaves out files that no other file names. A name that a script puts together, such as
   * `level_${number}.scene`, isn't found: list those files under `files` in the project. Default false.
   */
  readonly onlyUsedFiles?: boolean;
  /**
   * Throws a `ShaderError` where WebGL2 doesn't take a shader that was written in GLSL by hand. Only a browser can
   * tell that. Without it, such a mistake shows when the game runs.
   */
  readonly checkGlsl?: (path: string, glsl: string) => void;
}

export interface ExportedGame {
  /** What to put on a web server, by path. */
  readonly files: ReadonlyMap<string, Uint8Array<ArrayBuffer>>;
  /**
   * How many bytes each file takes up, by path. For one HTML file, these are the files in it, by the paths that
   * they have in a folder. They are a third larger there. `engine/` is the engine with the page itself.
   */
  readonly sizes: ReadonlyMap<string, number>;
  readonly warnings: readonly Problem[];
  /** What is good to know, but nothing to change. */
  readonly notes: readonly string[];
  /** Files of the project that nothing names. */
  readonly unused: readonly string[];
}

/** Thrown when a project has errors. The message lists all of them. */
export class ExportError extends Error {
  override readonly name = 'ExportError';
  readonly problems: readonly Problem[];

  constructor(problems: readonly Problem[]) {
    super(problems.map(({ message }) => message).join('\n'));
    this.problems = problems;
  }
}

const encode = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);
const quote = (value: string): string => JSON.stringify(value);

/** Like those of `noticesOf`. */
const dartNotice = (license: string): string => `\n${'-'.repeat(80)}\n\nDart\n\n${license.trim()}\n`;

export async function exportGame(options: ExportOptions): Promise<ExportedGame> {
  const { esbuild, source, engine, shape = 'folder', debug = false, renderer } = options;
  const { projectFile = 'project.triangle', minify = !debug, sourceMap = debug } = options;
  const game = await readGame({
    ...{ esbuild, source, projectFile, minify },
    ...(options.dart !== undefined && { dart: options.dart }),
    incline: './engine/incline.js',
    // One file can't have a map beside it.
    sourceMap: sourceMap ? (shape === 'html' ? 'inline' : 'separate') : 'none',
    onlyUsed: options.onlyUsedFiles ?? false,
    needsGlsl: ({ rendering }) => (renderer ?? rendering.renderer) !== 'webgpu',
    needsWgsl: ({ rendering }) => (renderer ?? rendering.renderer) !== 'webgl2',
    checkGlsl: options.checkGlsl,
  });
  const errors = game.problems.filter(({ kind }) => kind === 'error');
  if (errors.length > 0) throw new ExportError(errors);

  const { project, scripts } = game;
  const title = options.title ?? project.name;
  const background = `#${project.display.background.toString(16).padStart(6, '0')}`;
  // The game finds files by their name alone only if it knows all of them. GLSL beside WGSL is by hand if it is listed.
  const changed = { ...game.json, files: [...game.files.keys()].filter((path) => !game.made.has(path)) };
  const gameFiles = new Map([[projectFile, encode(JSON.stringify(changed))], ...game.files]);
  const icon = options.icon === undefined ? undefined : gameFiles.get(options.icon);
  if (options.icon !== undefined && icon === undefined) {
    throw new LoadError(options.icon, `The icon ${options.icon} is not in the project`, { isMissing: true });
  }
  const engineNotices = await engine.read('THIRD-PARTY-NOTICES.txt');
  if (engineNotices === null) throw new Error('The engine is not built. Run "npm run engine" first');
  // Scripts in Dart bring some of Dart's own code along.
  const hasDart = scripts.files.some((path) => path.endsWith('.dart'));
  const notices = hasDart ? encode(`${new TextDecoder().decode(engineNotices).trimEnd()}\n${dartNotice((await options.dart!()).license)}`) : engineNotices;
  const settings = [
    ...(renderer === undefined ? [] : [`renderer: ${quote(renderer)}`]),
    ...(debug ? ['debug: true'] : []),
  ].map((setting) => `, ${setting}`).join('');
  const done = {
    warnings: game.problems,
    notes: scripts.ignored.map(({ path, line, message }) => `${path}:${line}: ${message}`),
    unused: game.unused,
  };

  if (shape === 'html') {
    const { code, files: inside, iconUrl } = await bundlePage({
      ...{ esbuild, engine, settings, projectFile, minify, scripts: scripts.code, files: gameFiles },
      icon: options.icon ?? null,
    });
    // The one file often goes around alone, so it has the licenses in it too.
    const comment = new TextDecoder().decode(notices).replaceAll('--', '- -');
    const html = `${pageHtml({ title, background, icon: iconUrl, start: { code, files: inside } }).trimEnd()}\n<!--\n${comment}\n-->\n`;
    const page = encode(html);
    // The scripts bring a map of their own along, which becomes a part of the one of the page.
    const withoutMap = (text: string): string => /^[\s\S]*(?=\/\/# sourceMappingURL=)/.exec(text)?.[0] ?? text;
    const map = code.length - withoutMap(code).length;
    const sizes = new Map([
      ...Object.entries(inside).map(([path, url]) => [`game/${path}`, url.length] as const),
      ['scripts.js', encode(withoutMap(scripts.code)).length],
      ...(map === 0 ? [] : [['scripts.js.map', map] as const]),
      ['THIRD-PARTY-NOTICES.txt', encode(comment).length],
    ]);
    sizes.set('engine/', page.length - [...sizes.values()].reduce((sum, size) => sum + size, 0));
    return { ...done, sizes, files: new Map([['index.html', page], ['THIRD-PARTY-NOTICES.txt', notices]]) };
  }

  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  const address = (path: string): string => path.split('/').map(encodeURIComponent).join('/');
  const start = `import { runPage } from './engine/page.js';
import { loadScript } from './scripts.js';

await runPage({ project: ${quote(`game/${address(projectFile)}`)}, loadScript${settings} });
`;
  // For a page that wants the game as a part of it.
  const embed = `import { embedGame } from './engine/embed.js';
import { loadScript } from './scripts.js';

/** Starts the game in an element of the page. docs/embedding.md of Triangle has all options. */
export const loadGame = (container, options) =>
  embedGame(container, { project: new URL(${quote(`game/${address(projectFile)}`)}, import.meta.url), loadScript${settings}, ...options });
`;
  const iconAddress = options.icon === undefined ? null : `game/${address(options.icon)}`;
  files.set('index.html', encode(pageHtml({ title, background, icon: iconAddress, start: { src: 'start.js' } })));
  files.set('start.js', encode(start));
  files.set('embed.js', encode(embed));
  files.set('scripts.js', encode(scripts.code));
  if (scripts.map !== null) files.set('scripts.js.map', encode(scripts.map));
  files.set('THIRD-PARTY-NOTICES.txt', notices);
  for (const path of await engine.list()) {
    if (path.endsWith('.txt')) continue;
    files.set(`engine/${path}`, (await engine.read(path))!);
  }
  for (const [path, data] of gameFiles) files.set(`game/${path}`, data);
  return { ...done, sizes: new Map([...files].map(([path, { length }]) => [path, length])), files };
}
