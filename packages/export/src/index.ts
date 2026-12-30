/** Makes a web page out of a project. Runs in Node and in browsers. */
import type { BuildOptions } from '@triangle/scripts';
import type { RendererPreference } from 'triangle/files';
import { addCopies, type CompressBrotli } from './copies.ts';
import { pageHtml } from './html.ts';
import { isPackable, isRawSound, type Packed, type PackOptions, packPictures, packSounds, type PictureWishes } from './pack.ts';
import { type FileSource, type GameCounts, type Problem, readGame } from './project.ts';
import type { PictureSize } from './picture-size.ts';
import { bundlePage } from './single.ts';
import { type OnSteps, type StepKind, Steps } from './steps.ts';

export type { CompressBrotli } from './copies.ts';
export { type PackOptions, type PackTools, type PictureWishes, planAtlases } from './pack.ts';
export type { PictureSize } from './picture-size.ts';
export type { Pixels } from './png.ts';
export { fileNameOf, FIRST_PRESETS, optionsOf } from './preset.ts';
export type { FileSource, GameCounts, Problem } from './project.ts';
export type { ExportStep, StepKind } from './steps.ts';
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
  /** Path of a picture of the project that is there while the game loads. */
  readonly loadingImage?: string;
  /** Path of an HTML file of the project for browsers that can't show the game. Whatever it shows has to be in it. */
  readonly noSupport?: string;
  /** Default the one of the project. */
  readonly startScene?: string;
  /** Default the one of the project. */
  readonly renderer?: RendererPreference;
  /** `fill` lets the game fill the page. `fixed` shows it in the resolution of the project, or smaller where the page is. Default `fill`. */
  readonly canvas?: 'fill' | 'fixed';
  /** Adds a button to the page that lets the game fill the screen. Default false. */
  readonly fullscreen?: boolean;
  /** Default true. */
  readonly pauseWhenHidden?: boolean;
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
  /** Makes pictures and sounds smaller. Without it, they stay as they are. */
  readonly pack?: PackOptions;
  /** Adds copies in Brotli and gzip to a folder, for web servers that send these. */
  readonly copies?: CompressBrotli;
  /**
   * Throws a `ShaderError` where WebGL2 doesn't take a shader that was written in GLSL by hand. Only a browser can
   * tell that. Without it, such a mistake shows when the game runs.
   */
  readonly checkGlsl?: (path: string, glsl: string) => void;
  /** Told of what is done, what goes on and what comes next, whenever that changes. */
  readonly onSteps?: OnSteps;
  /** Puts the game where it belongs, as the last of the steps. */
  readonly write?: { readonly text: string; readonly run: (game: ExportedGame) => Promise<void> };
  /** Stops the export, which then throws the reason. */
  readonly signal?: AbortSignal;
}

export interface CheckedGame {
  readonly warnings: readonly Problem[];
  /** What is good to know, but nothing to change. */
  readonly notes: readonly string[];
  /** Files of the project that nothing names. */
  readonly unused: readonly string[];
  readonly counts: GameCounts;
  /** Pictures that are part of the game, by path, as they are in the project. */
  readonly pictures: ReadonlyMap<string, PictureSize>;
  readonly wishes: PictureWishes;
}

export interface ExportedGame extends CheckedGame {
  /** What to put on a web server, by path. */
  readonly files: ReadonlyMap<string, Uint8Array<ArrayBuffer>>;
  /**
   * How many bytes each file takes up, by path, without the copies. For one HTML file, these are the files in it, by the
   * paths that they have in a folder. They are a third larger there. `engine/` is the engine with the page itself.
   */
  readonly sizes: ReadonlyMap<string, number>;
  /** The same game as one HTML file, which is made when it is asked for. */
  readonly asPage: () => Promise<Uint8Array<ArrayBuffer>>;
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

const counted = (count: number, one: string): string => `${count} ${one}${count === 1 ? '' : 's'}`;

const readOptions = (options: ExportOptions): Parameters<typeof readGame>[0] => {
  const { esbuild, source, shape = 'folder', debug = false, renderer } = options;
  const { projectFile = 'project.triangle', minify = !debug, sourceMap = debug } = options;
  return {
    ...{ esbuild, source, projectFile, minify },
    ...(options.dart !== undefined && { dart: options.dart }),
    incline: './engine/incline.js',
    // One file can't have a map beside it.
    sourceMap: sourceMap ? (shape === 'html' ? 'inline' : 'separate') : 'none',
    onlyUsed: options.onlyUsedFiles ?? false,
    needed: { icon: options.icon, loadingImage: options.loadingImage, noSupport: options.noSupport },
    startScene: options.startScene,
    needsGlsl: ({ rendering }) => (renderer ?? rendering.renderer) !== 'webgpu',
    needsWgsl: ({ rendering }) => (renderer ?? rendering.renderer) !== 'webgl2',
    checkGlsl: options.checkGlsl,
  };
};

/** The engine without the part for the graphics API that the game never uses. `isWhole` leaves an empty file in its place. */
function engineFor(engine: FileSource, renderer: RendererPreference, isWhole = false): FileSource {
  const other = renderer === 'webgpu' ? 'webGl2Backend' : renderer === 'webgl2' ? 'webGpuBackend' : null;
  const isLeftOut = (path: string): boolean => other !== null && path.startsWith(other);
  return {
    list: async () => (await engine.list()).filter((path) => isWhole || !isLeftOut(path)),
    read: async (path) => (isLeftOut(path) ? encode('') : engine.read(path)),
  };
}

const checkedOf = ({ problems, scripts, unused, counts, pictures, wishes }: Awaited<ReturnType<typeof readGame>>): CheckedGame => ({
  warnings: problems,
  notes: scripts.ignored.map(({ path, line, message }) => `${path}:${line}: ${message}`),
  ...{ unused, counts, pictures, wishes },
});

/** Everything that an export looks at, without making one. Errors are among the `warnings`. `sizes` are those in a folder. */
export async function checkGame(options: ExportOptions): Promise<CheckedGame & Pick<ExportedGame, 'sizes'>> {
  const game = await readGame(readOptions(options));
  const sizes = new Map<string, number>([...game.files].map(([path, { length }]) => [`game/${path}`, length] as const));
  sizes.set('scripts.js', encode(game.scripts.code).length);
  const engine = engineFor(options.engine, options.renderer ?? game.project.rendering.renderer);
  for (const path of await engine.list()) if (!path.endsWith('.txt')) sizes.set(`engine/${path}`, (await engine.read(path))!.length);
  return { ...checkedOf(game), sizes };
}

export async function exportGame(options: ExportOptions): Promise<ExportedGame> {
  const { esbuild, engine, shape = 'folder', debug = false, renderer, pack, write } = options;
  const { projectFile = 'project.triangle', minify = !debug, copies } = options;
  const steps = new Steps(options.onSteps, options.signal);
  /** What is known before the project is read, and then once more with how much of each there is. */
  const plan = (scripts?: number, pictures?: number, sounds?: number): void => {
    const packs = (pack?.atlases === true || pack?.webp === true) && pictures !== 0;
    const encodes = pack?.vorbis === true && sounds !== 0;
    steps.plan([
      ['check', 'Check project'],
      ['scripts', scripts === undefined ? 'Build the scripts' : `Build ${counted(scripts, 'script')}`],
      ...(packs ? [['textures', pictures === undefined ? 'Pack the textures' : `Pack ${counted(pictures, 'texture')}`] as [StepKind, string]] : []),
      ...(encodes ? [['audio', sounds === undefined ? 'Encode the audio clips' : `Encode ${counted(sounds, 'audio clip')}`] as [StepKind, string]] : []),
      ['licenses', 'Add the licenses of the engine’s parts (always included)'],
      ...(copies !== undefined && shape === 'folder' ? [['copies', 'Make Brotli and gzip copies'] as [StepKind, string]] : []),
      ...(write === undefined ? [] : [['write', write.text] as [StepKind, string]]),
    ]);
  };
  plan();

  /** The check goes on while the scripts are built, so the second step ends the first. */
  let game!: Awaited<ReturnType<typeof readGame>>;
  const failed = (): ExportError | null => {
    const errors = game.problems.filter(({ kind }) => kind === 'error');
    return errors.length === 0 ? null : new ExportError(errors);
  };
  const textOf = (problems: readonly Problem[]): string => {
    const errors = problems.filter(({ kind }) => kind === 'error').length;
    return `${counted(errors, 'error')}, ${counted(problems.length - errors, 'warning')}`;
  };
  let reading!: Promise<Awaited<ReturnType<typeof readGame>>>;
  let build = (): void => {};
  await steps.run('check', async () => {
    const building = new Promise<void>((resolve) => { build = resolve; });
    const text = await new Promise<string>((resolve, reject) => {
      reading = readGame({
        ...readOptions(options),
        onChecked: async ({ files, problems }, scripts) => {
          const paths = [...files.keys()];
          plan(scripts, paths.filter(isPackable).length, paths.filter(isRawSound).length);
          resolve(`Check project · ${textOf(problems)}`);
          await building;
        },
      });
      reading.catch(reject);
    });
    return text;
  });
  await steps.run('scripts', async () => {
    build();
    game = await reading;
    const error = failed();
    if (error !== null) throw error;
    const { files, code } = game.scripts;
    return `Build ${counted(files.length, 'script')} · ${Math.ceil(encode(code).length / 1024)} KB`;
  });

  const { project, scripts } = game;
  const usedRenderer = renderer ?? project.rendering.renderer;
  const title = options.title ?? project.name;
  const background = `#${project.display.background.toString(16).padStart(6, '0')}`;
  // The game finds files by their name alone only if it knows all of them. GLSL beside WGSL is by hand if it is listed.
  const listed = [...game.files.keys()].filter((path) => !game.made.has(path));
  const files = new Map(game.files);
  const noSupport = options.noSupport === undefined ? null : await options.source.read(options.noSupport);

  const packed: Packed = { packed: new Map(), files: new Map() };
  if (pack?.atlases === true || pack?.webp === true) {
    // A picture that the page itself shows has to stay a file of its own.
    const keep = new Set([...game.wishes.keep, ...[options.icon, options.loadingImage].flatMap((path) => path ?? [])]);
    if ([...files.keys()].some(isPackable)) await steps.run('textures', (tell) => packPictures(files, { ...game.wishes, keep }, pack, packed, tell));
  }
  const sounds = new Map([...files].filter(([path]) => isRawSound(path) && project.audio.clips[path]?.encode !== false));
  if (pack?.vorbis === true && sounds.size > 0) await steps.run('audio', (tell) => packSounds(sounds, new Set(files.keys()), pack, packed, tell));
  for (const path of packed.packed.keys()) files.delete(path);
  for (const [path, data] of packed.files) files.set(path, data);

  const changed = { ...game.json, files: listed, ...(packed.packed.size > 0 && { packed: Object.fromEntries(packed.packed) }) };
  const gameFiles = new Map([[projectFile, encode(JSON.stringify(changed))], ...files]);
  let notices!: Uint8Array<ArrayBuffer>;
  await steps.run('licenses', async () => {
    const engineNotices = await engine.read('THIRD-PARTY-NOTICES.txt');
    if (engineNotices === null) throw new Error('The engine is not built. Run "npm run engine" first');
    // Scripts in Dart bring some of Dart's own code along.
    const hasDart = scripts.files.some((path) => path.endsWith('.dart'));
    notices = hasDart ? encode(`${new TextDecoder().decode(engineNotices).trimEnd()}\n${dartNotice((await options.dart!()).license)}`) : engineNotices;
  });
  const settings = [
    ...(renderer === undefined ? [] : [`renderer: ${quote(renderer)}`]),
    ...(debug ? ['debug: true'] : []),
    ...(options.pauseWhenHidden === false ? ['pauseWhenHidden: false'] : []),
  ].map((setting) => `, ${setting}`).join('');
  const pageSettings = `${settings}${options.fullscreen === true ? ', fullscreen: true' : ''}`;
  const page = {
    ...{ title, background },
    size: options.canvas === 'fixed' ? project.display : null,
    noSupport: noSupport && new TextDecoder().decode(noSupport),
  };
  const finish = async (result: Pick<ExportedGame, 'files' | 'sizes' | 'asPage'>): Promise<ExportedGame> => {
    const done = { ...checkedOf(game), ...result };
    if (write !== undefined) await steps.run('write', () => write.run(done));
    return done;
  };

  const onePage = async () => {
    const { code, files: inside, iconUrl, loadingUrl } = await bundlePage({
      ...{ esbuild, engine: engineFor(engine, usedRenderer, true), settings: pageSettings, projectFile, minify, scripts: scripts.code, files: gameFiles },
      icon: options.icon ?? null,
      loadingImage: options.loadingImage ?? null,
    });
    // The one file often goes around alone, so it has the licenses in it too.
    const comment = new TextDecoder().decode(notices).replaceAll('--', '- -');
    // The page has the picture for the loading screen already, and the game takes it from there.
    const { [options.loadingImage ?? '']: _, ...others } = inside;
    const whole = encode(`${pageHtml({ ...page, icon: iconUrl, loadingImage: loadingUrl, start: { code, files: others } }).trimEnd()}\n<!--\n${comment}\n-->\n`);
    return { whole, code, inside, comment };
  };
  if (shape === 'html') {
    const { whole, code, inside, comment } = await onePage();
    // The scripts bring a map of their own along, which becomes a part of the one of the page.
    const withoutMap = (text: string): string => /^[\s\S]*(?=\/\/# sourceMappingURL=)/.exec(text)?.[0] ?? text;
    const map = code.length - withoutMap(code).length;
    const sizes = new Map([
      ...Object.entries(inside).map(([path, url]) => [`game/${path}`, url.length] as const),
      ['scripts.js', encode(withoutMap(scripts.code)).length],
      ...(map === 0 ? [] : [['scripts.js.map', map] as const]),
      ['THIRD-PARTY-NOTICES.txt', encode(comment).length],
    ]);
    sizes.set('engine/', whole.length - [...sizes.values()].reduce((sum, size) => sum + size, 0));
    return finish({ sizes, files: new Map([['index.html', whole], ['THIRD-PARTY-NOTICES.txt', notices]]), asPage: async () => whole });
  }

  const result = new Map<string, Uint8Array<ArrayBuffer>>();
  const address = (path: string): string => path.split('/').map(encodeURIComponent).join('/');
  const start = `import { runPage } from './engine/page.js';
import { loadScript } from './scripts.js';

await runPage({ project: ${quote(`game/${address(projectFile)}`)}, loadScript${pageSettings} });
`;
  // For a page that wants the game as a part of it.
  const embed = `import { embedGame } from './engine/embed.js';
import { loadScript } from './scripts.js';

/** Starts the game in an element of the page. docs/embedding.md of Triangle has all options. */
export const loadGame = (container, options) =>
  embedGame(container, { project: new URL(${quote(`game/${address(projectFile)}`)}, import.meta.url), loadScript${settings}, ...options });
`;
  const addressOf = (path: string | undefined): string | null => (path === undefined ? null : `game/${address(path)}`);
  result.set('index.html', encode(pageHtml({ ...page, icon: addressOf(options.icon), loadingImage: addressOf(options.loadingImage), start: { src: 'start.js' } })));
  result.set('start.js', encode(start));
  result.set('embed.js', encode(embed));
  result.set('scripts.js', encode(scripts.code));
  if (scripts.map !== null) result.set('scripts.js.map', encode(scripts.map));
  result.set('THIRD-PARTY-NOTICES.txt', notices);
  const needed = engineFor(engine, usedRenderer);
  for (const path of await needed.list()) if (!path.endsWith('.txt')) result.set(`engine/${path}`, (await needed.read(path))!);
  for (const [path, data] of gameFiles) result.set(`game/${path}`, data);
  const sizes = new Map([...result].map(([path, { length }]) => [path, length] as const));
  if (copies !== undefined) await steps.run('copies', async (tell) => `Make ${counted(await addCopies(result, copies, tell), 'copy').replace('copys', 'copies')} in Brotli and gzip`);
  return finish({ sizes, files: result, asPage: async () => (await onePage()).whole });
}
