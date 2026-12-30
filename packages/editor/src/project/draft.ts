/**
 * Changes in the project settings that nobody has saved yet. They lie over what the project has, so
 * whatever else changes there in the meantime stays.
 */
import { computed, type ReadonlySignal } from '@preact/signals';
import { CROP_LIMIT, type LayerDef, type ProjectFile, SPRITES_PER_BATCH } from 'triangle/files';
import { isEqual, withKey } from './nodes.ts';
import { Doc, History } from './project.ts';

/** What the settings show that isn't in the project, but kept in this browser. */
export interface EditorWishes {
  readonly formats: boolean;
  readonly builds: boolean;
  readonly reloads: boolean;
  readonly opensGame: boolean;
  readonly showsFolder: boolean;
}

export interface Settings {
  readonly project: ProjectFile;
  readonly editor: EditorWishes;
}

/** The sections in the order of the list beside them. */
export const SECTIONS = ['General', 'Display', 'Rendering', 'Physics', 'Audio', 'Input actions', 'Scripting', 'Layers and tags', 'Export defaults', 'Version control'] as const;
export type Section = (typeof SECTIONS)[number];

export interface Setting {
  readonly section: Section;
  /** As the page calls it. Two with the same name count as one. */
  readonly label: string;
  /** Other words that lead to it. */
  readonly words: string;
  /** Where it is in `Settings`, if it is there. */
  readonly path: string | null;
  /** What holds if it says nothing. */
  readonly first?: unknown;
  /** Such as the name of the game, which has nothing to go back to. */
  readonly isOwn?: boolean;
}

const setting = (section: Section, label: string, path: string | null, first?: unknown, words = '', isOwn = false): Setting => ({ section, label, path, words, first, isOwn });

/** All settings. The page finds them here for its search, its dots, and what it says about changes. */
export const SETTINGS: readonly Setting[] = [
  setting('General', 'Name', 'project.name', undefined, 'title', true),
  setting('General', 'Version', 'project.version', '1.0', 'number'),
  setting('General', 'Id for saved games', 'project.id', undefined, 'save slots storage', true),
  setting('General', 'Font of texts', 'project.text.font', undefined, 'typeface letters'),
  setting('Rendering', 'Renderer target', 'project.rendering.renderer', 'auto', 'graphics API WebGPU WebGL2 automatic fallback'),
  setting('Rendering', 'Default texture filter', 'project.rendering.textureFilter', 'nearest', 'linear smooth pixels'),
  setting('Rendering', 'Anti-aliasing', 'project.rendering.antialias', false, 'MSAA smooth edges'),
  setting('Rendering', 'Pixel snapping', 'project.rendering.snapToPixels', undefined, 'whole pixels'),
  setting('Rendering', 'VSync', null, undefined, 'match display tearing'),
  setting('Rendering', 'Max sprites per batch', 'project.rendering.spritesPerBatch', SPRITES_PER_BATCH, 'draw calls'),
  setting('Rendering', 'Background color', 'project.display.background', '#000000', 'clear'),
  setting('Rendering', 'Pixel art', 'project.rendering.pixelArt', false, 'retro'),
  setting('Display', 'Aspect ratio', 'project.display.aspect', 'forced', 'forced adaptive black edges shape'),
  setting('Display', 'Game resolution', 'project.display.width', 1280, 'size width height shape custom pixels'),
  setting('Display', 'Game resolution', 'project.display.height', 720),
  setting('Display', 'Crop limit', 'project.display.cropLimit', CROP_LIMIT, 'adaptive edge'),
  setting('Display', 'Past the limit', 'project.display.beyondLimit', 'black', 'adaptive extend'),
  setting('Display', 'Start scene', 'project.startScene', undefined, 'first', true),
  setting('Display', 'World units', 'project.world.pixelsPerMeter', 32, 'pixels per meter scale'),
  setting('Display', 'Game view size', null, undefined, 'camera meters'),
  setting('Display', 'Frame rate cap', 'project.display.frameRate', undefined, 'fps limit 60 30'),
  setting('Display', 'Scaling', 'project.display.wholeScale', undefined, 'whole numbers pixel art integer'),
  setting('Display', 'On other screens', null, undefined, 'phone tablet monitor ultrawide laptop'),
  setting('Input actions', 'Input actions', 'project.input.actions', undefined, 'keys bindings gamepad mouse touch buttons axis controls', true),
  setting('Layers and tags', 'Layers', 'project.layers', undefined, 'draw order z sorting', true),
  setting('Layers and tags', 'Tags', null, undefined, 'names groups nodes find'),
  setting('Scripting', 'Default language', 'project.scripting.language', undefined, 'TypeScript JavaScript CoffeeScript Dart'),
  setting('Scripting', 'On save', 'editor.formats', true, 'format build hot reload'),
  setting('Scripting', 'On save', 'editor.builds', true),
  setting('Scripting', 'On save', 'editor.reloads', true),
  setting('Scripting', 'Languages in use', 'project.scripting.languages', undefined, 'TypeScript JavaScript CoffeeScript Dart'),
  setting('Scripting', 'TypeScript checks', 'project.scripting.strict', true, 'strict relaxed types'),
  setting('Physics', 'Gravity', 'project.world.gravity', [0, 9.81], 'fall'),
  setting('Physics', 'Sub-steps', 'project.world.subSteps', 4, 'accuracy simulation'),
  setting('Audio', 'Master volume', 'project.audio.buses.Master.volume', 1, 'loud sound'),
  setting('Audio', 'Ceiling', 'project.audio.buses.Master.ceiling', undefined, 'limiter loud decibel'),
  setting('Audio', 'Mixer', null, undefined, 'buses music sfx effects'),
  setting('Export defaults', 'Presets', null, undefined, 'release debug kiosk html zip folder'),
  setting('Export defaults', 'After export', 'editor.opensGame', true, 'open game browser folder'),
  setting('Export defaults', 'After export', 'editor.showsFolder', false),
  setting('Version control', 'Local git', null, undefined, 'branch commit changes repository'),
];

export function valueAt(settings: Settings, path: string): unknown {
  let value: unknown = settings;
  for (const key of path.split('.')) value = (value as Record<string, unknown> | undefined)?.[key];
  return value;
}

/** `undefined` takes it out, with whatever then holds nothing any more. */
export function withValue<T extends object>(from: T, path: string, value: unknown): T {
  const [key, ...rest] = path.split('.') as [string, ...string[]];
  if (rest.length === 0) return withKey(from, key, value);
  const inside = (from as Record<string, object | undefined>)[key];
  if (inside === undefined && value === undefined) return from;
  const next = withValue(inside ?? {}, rest.join('.'), value);
  return withKey(from, key, Object.keys(next).length === 0 ? undefined : next);
}

const same = ({ first }: Setting, a: unknown, b: unknown): boolean => isEqual(a ?? first, b ?? first);

interface Changes {
  readonly values: ReadonlyMap<string, unknown>;
  /** What layers are called that had another name before. */
  readonly before: ReadonlyMap<string, string>;
}
const NONE: Changes = { values: new Map(), before: new Map() };

export class Draft {
  readonly #saved: ReadonlySignal<Settings>;
  readonly #doc = new Doc<Changes>('settings', '', () => NONE, () => '');
  readonly history = new History();
  /** The settings with the changes. */
  readonly now: ReadonlySignal<Settings>;
  /** The settings that are different, each once. */
  readonly changed: ReadonlySignal<readonly Setting[]>;

  constructor(saved: ReadonlySignal<Settings>) {
    this.#saved = saved;
    this.now = computed(() => [...this.#doc.value.value.values].reduce((all, [path, value]) => withValue(all, path, value), saved.value));
    this.changed = computed(() => {
      const [before, now] = [saved.value, this.now.value];
      const found = SETTINGS.filter((each) => each.path !== null && !same(each, valueAt(before, each.path), valueAt(now, each.path)));
      return found.filter(({ section, label }, index) => found.findIndex((each) => each.section === section && each.label === label) === index);
    });
  }

  /** Changes with the same `key` soon after each other are one step for undo. */
  change(label: string, next: Settings, key: string | null = null, before = this.#doc.value.peek().before): void {
    const saved = this.#saved.peek();
    const values = new Map<string, unknown>();
    for (const each of SETTINGS) {
      if (each.path === null) continue;
      const value = valueAt(next, each.path);
      if (!same(each, valueAt(saved, each.path), value)) values.set(each.path, value);
    }
    this.history.change(this.#doc, label, { values, before }, key);
  }

  set(path: string, value: unknown, key: string | null = null): void {
    this.change(`Change ${path.split('.').at(-1)}`, withValue(this.now.peek(), path, value), key);
  }

  /** Whether something in a section isn't as it is by itself. */
  canReset(section: Section): boolean {
    return SETTINGS.some((each) => each.section === section && each.path !== null && !each.isOwn && !same(each, valueAt(this.now.value, each.path), undefined));
  }

  reset(section: Section): void {
    const all = SETTINGS.filter((each) => each.section === section && each.path !== null && !each.isOwn);
    this.change(`Reset ${section}`, all.reduce((next, { path, first }) => withValue(next, path!, path!.startsWith('editor.') ? first : undefined), this.now.peek()));
  }

  // Layers have names that nodes use

  #originOf(name: string): string | null {
    const { before } = this.#doc.value.peek();
    const isSaved = (this.#saved.peek().project.layers ?? []).some((each) => each.name === name);
    return before.get(name) ?? (isSaved && ![...before.values()].includes(name) ? name : null);
  }

  setLayers(label: string, layers: readonly LayerDef[], key: string | null = null): void {
    this.change(label, withValue(this.now.peek(), 'project.layers', layers), key);
  }

  renameLayer(index: number, name: string): void {
    const layers = this.now.peek().project.layers!;
    const { name: old } = layers[index]!;
    const origin = this.#originOf(old);
    const before = new Map(this.#doc.value.peek().before);
    before.delete(old);
    if (origin !== null && origin !== name) before.set(name, origin);
    this.change('Rename layer', withValue(this.now.peek(), 'project.layers', layers.with(index, { ...layers[index]!, name })), null, before);
  }

  /** What becomes of the names of layers that are different now. Undefined is for one that is gone. */
  layerNames(): ReadonlyMap<string, string | undefined> {
    const now = new Map((this.now.peek().project.layers ?? []).flatMap(({ name }) => { const origin = this.#originOf(name); return origin === null ? [] : [[origin, name] as const]; }));
    return new Map((this.#saved.peek().project.layers ?? []).flatMap(({ name }) => (now.get(name) === name ? [] : [[name, now.get(name)] as const])));
  }

  /** Forgets all changes. */
  drop(): void {
    this.#doc.value.value = NONE;
    this.history.forget(this.#doc as Doc<unknown>);
  }
}
