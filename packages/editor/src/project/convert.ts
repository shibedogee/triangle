/**
 * Brings projects from before v1.0 up to date. There, an element of the user interface was a part
 * called `ui` of another node. Now it is a node of its own, and its script extends its class. Draw orders are
 * converted in convert-draw-order.ts.
 */
import { hasSetting, kindOf, type NodeDef, type UiSettings, type UiType } from 'triangle/files';
import { convertDrawOrders } from './convert-draw-order.ts';
import { convertScript, type Found, type Left, type ScriptUse } from './convert-script.ts';
import { formatJson } from './format.ts';
import { decode, encode, PROJECT_FILE } from './project.ts';
import type { Bytes } from './store.ts';

export type { Left } from './convert-script.ts';

type Settings = Readonly<Record<string, unknown>>;
interface OldNode extends Omit<NodeDef, 'children'> {
  readonly ui?: Settings;
  readonly children?: readonly OldNode[];
}
interface OldFile {
  readonly node?: OldNode;
  readonly nodes?: readonly OldNode[];
}

export interface Converted {
  /** What is new in each file that has changed. */
  readonly files: ReadonlyMap<string, string>;
  /** What someone has to look at. */
  readonly left: readonly Left[];
}

const TYPES: Readonly<Record<string, UiType>> = {
  panel: 'Panel', label: 'Label', image: 'Picture', button: 'Button', toggle: 'Toggle', slider: 'Slider', progress: 'ProgressBar', input: 'TextInput',
  row: 'Row', column: 'Column', grid: 'Grid', scroll: 'ScrollArea',
};
/** What a node with an element had for nothing, because only the element was drawn. */
const UNSEEN = ['sprite', 'text', 'drawing', 'animator', 'particles', 'trail', 'tilemap', 'parallax'] as const;
/** What works without being seen. It stays with its node, and the element gets one of its own below. */
const WORKING = ['body', 'mover', 'camera', 'audio', 'light', 'occluder', 'path', 'follower', 'pointer', 'agent'] as const;

const isObject = (value: unknown): value is Settings => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Puts what is said about a node over what its prefab says, as the engine does. */
function merge(prefab: OldNode, def: OldNode): OldNode {
  const result: Record<string, unknown> = { ...prefab };
  for (const [key, value] of Object.entries(def)) {
    if (key === 'children') {
      const children = [...(prefab.children ?? [])];
      for (const child of def.children ?? []) {
        const index = child.prefab === undefined ? children.findIndex(({ name }) => name === child.name) : -1;
        if (index < 0) children.push(child);
        else children[index] = merge(children[index]!, child);
      }
      result.children = children;
    } else {
      const old = result[key];
      result[key] = isObject(old) && isObject(value) ? { ...old, ...value } : value;
    }
  }
  return result as unknown as OldNode;
}

const hasUi = (def: OldNode): boolean => def.ui !== undefined || (def.children ?? []).some(hasUi);

/** What becomes of a node with an element. */
function planOf({ ui, children = [], ...parts }: OldNode, at: string): Found | null {
  if (ui === undefined) return null;
  const type = TYPES[String(ui.kind)];
  if (type === undefined) throw new Error(`${at}: "${parts.name}" has a user interface of the kind ${JSON.stringify(ui.kind)}, which is not known`);
  if (!WORKING.some((part) => parts[part] !== undefined)) return { type, child: null };
  let child: string = type;
  for (let count = 2; children.some(({ name }) => name === child); count += 1) child = `${type} ${count}`;
  return { type, child };
}

/** The settings by their new names. `all` is what the element has, also from its prefab. */
function settingsOf(ui: Settings, all: Settings, type: UiType): UiSettings & { readonly enabled?: boolean } {
  const { kind: _kind, offset, size, background, focused, enabled, fontSize, ...rest } = ui;
  const [x, y] = (offset ?? []) as readonly number[];
  const [width, height] = (size ?? []) as readonly number[];
  const isBar = type === 'Slider' || type === 'ProgressBar';
  const bar = isBar && all.size === undefined && all.height === undefined ? fontSize : undefined;
  const settings: Record<string, unknown> = {
    x: x || undefined, y: y || undefined, width, height: height ?? (typeof bar === 'number' ? (type === 'Slider' ? bar : bar / 2) : undefined),
    fontSize, autofocus: focused, ...rest, [type === 'Picture' && !String(background).startsWith('#') ? 'texture' : 'background']: background,
  };
  // An offset can take back that of the prefab.
  if (offset !== undefined && ui !== all) Object.assign(settings, { x, y });
  const fitting = Object.entries(settings).filter(([key, value]) => value !== undefined && hasSetting(type, key as keyof UiSettings));
  return { ...Object.fromEntries(fitting), ...(enabled !== undefined && { enabled: enabled as boolean }) };
}

class Conversion {
  readonly #old: ReadonlyMap<string, OldFile>;
  /** Everything by its name, for timelines and scripts. */
  readonly names = new Map<string, (Found | null)[]>();
  readonly uses = new Map<string, ScriptUse[]>();
  readonly left: Left[] = [];

  constructor(old: ReadonlyMap<string, OldFile>) {
    this.#old = old;
  }

  #prefab(path: string, inside: readonly string[]): OldNode | null {
    const node = this.#old.get(path)?.node;
    return node === undefined || inside.includes(path) ? null : this.expand(node, [...inside, path]);
  }

  /** The node with everything from its prefab. */
  expand(def: OldNode, inside: readonly string[] = []): OldNode {
    const base = def.prefab === undefined ? null : this.#prefab(def.prefab, inside);
    const all = base === null ? def : merge(base, def);
    return all.children === undefined ? all : { ...all, children: all.children.map((child) => (child.prefab === undefined || base === null || def.children?.includes(child) ? this.expand(child, inside) : child)) };
  }

  /** Remembers what every node becomes. */
  look(all: OldNode, at: string): void {
    const plan = planOf(all, at);
    this.names.set(all.name, [...(this.names.get(all.name) ?? []), plan]);
    if (all.script?.file !== undefined) this.uses.set(all.script.file, [...(this.uses.get(all.script.file) ?? []), { node: all.name, found: plan }]);
    for (const child of all.children ?? []) this.look(child, at);
  }

  /** `base` is what the prefab says about the node, if there is one that does. */
  convert(def: OldNode, base: OldNode | null, at: string): NodeDef {
    const own = def.prefab === undefined ? null : this.#prefab(def.prefab, []);
    const under = own ?? base;
    const all = under === null ? def : merge(under, def);
    const { ui, children = [], ...rest } = def;
    const below = children.map((child) => {
      const known = child.prefab === undefined ? under?.children?.find(({ name }) => name === child.name) : undefined;
      return { child, all: this.expand(known === undefined ? child : merge(known, child)), made: this.convert(child, known ?? null, at) };
    });
    // A name that the prefab has made for the element is also the one here.
    const plan = under?.ui === undefined ? planOf(all, at) : planOf(under, at);
    const timeline = def.timeline === undefined ? {} : { timeline: this.#timeline(def.timeline, plan) };
    if (plan === null) return { ...rest, ...timeline, ...(children.length > 0 && { children: below.map(({ made }) => made) }) } as NodeDef;

    const { type, child } = plan;
    const isNew = under?.ui === undefined || TYPES[String(all.ui!.kind)] !== TYPES[String(under.ui.kind)];
    const settings = ui === undefined ? {} : settingsOf(ui, all.ui!, type);
    const said = { ...rest, ...timeline } as Record<string, unknown>;
    for (const part of UNSEEN) delete said[part];
    if (child === null) {
      const { name, prefab, tags, script, enabled, visible, position: _position, layer: _layer, drawsAsOne: _drawsAsOne, ...others } = said as unknown as NodeDef;
      for (const part of WORKING) if (part in others) this.left.push({ path: at, line: 0, text: `“${name}” is a ${type}, which can’t have a ${part}` });
      for (const part of WORKING) delete (others as Record<string, unknown>)[part];
      return {
        name, ...(prefab !== undefined && { prefab }), ...(isNew && { type }), ...(tags && { tags }),
        // Whoever turned the node off has hidden the element.
        ...((enabled !== undefined || visible !== undefined) && { visible: (visible ?? true) && (enabled ?? true) }),
        ...settings, ...others, ...(script && { script }), ...(below.length > 0 && { children: below.map(({ made }) => made) }),
      };
    }
    const { rotation, scale, skew, ...node } = said as unknown as NodeDef;
    const inside = below.filter((each) => hasUi(each.all)).map(({ made }) => made);
    const outside = below.filter((each) => !hasUi(each.all)).map(({ made }) => made);
    const turned = { ...(rotation !== undefined && { rotation }), ...(scale && { scale }), ...(skew !== undefined && { skew }) };
    const element = { name: child, ...(isNew && { type }), ...settings, ...turned, ...(inside.length > 0 && { children: inside }) };
    const isSaid = Object.keys(element).length > 1;
    return { ...node, ...((isSaid || outside.length > 0) && { children: [...outside, ...(isSaid ? [element] : [])] }) };
  }

  #timeline(timeline: NonNullable<NodeDef['timeline']>, own: Found | null): NonNullable<NodeDef['timeline']> {
    const { animations } = timeline;
    if (animations === undefined) return timeline;
    return {
      ...timeline,
      animations: Object.fromEntries(Object.entries(animations).map(([name, animation]) => [name, {
        ...animation,
        tracks: animation.tracks.map((track) => {
          const found = track.node === undefined ? own : this.foundAs(track.node.split('/').at(-1)!);
          if (!track.property.startsWith('ui.')) return found?.child === null && track.property === 'enabled' ? { ...track, property: 'visible' } : track;
          const property = track.property === 'ui.background' && found?.type === 'Picture' ? 'texture' : track.property.slice(3);
          if (found == null || found.child === null) return { ...track, property };
          return { ...track, node: track.node === undefined ? found.child : `${track.node}/${found.child}`, property };
        }),
      }])),
    };
  }

  /** What all nodes with this name become, or null if that isn't the same for all. */
  foundAs(name: string): Found | null {
    const [first = null, ...others] = this.names.get(name) ?? [];
    return others.every((each) => each?.type === first?.type && each?.child === first?.child) ? first : null;
  }
}

/** What was brought up to date. Draw orders have either all grown by one factor, or were rounded. */
export type Update = 'elements' | 'grown orders' | 'rounded orders';

/** Converts all that is old, in the files as they are kept. `changed` are those that are new, and `about` says why. */
export function convertFiles(files: ReadonlyMap<string, Bytes>): { readonly changed: ReadonlyMap<string, Bytes>; readonly left: readonly Left[]; readonly about: readonly Update[] } {
  const texts = new Map([...files].filter(([path]) => path === PROJECT_FILE || ['scene', 'prefab', 'script'].includes(kindOf(path))).map(([path, data]) => [path, decode(data)]));
  const elements = convertProject(texts);
  const orders = convertDrawOrders(new Map([...texts, ...elements.files]));
  const about: Update[] = [];
  if (elements.files.size + elements.left.length > 0) about.push('elements');
  if (orders.files.size > 0) about.push(orders.left.length > 0 ? 'rounded orders' : 'grown orders');
  return { changed: new Map([...elements.files, ...orders.files].map(([path, text]) => [path, encode(text)])), left: [...elements.left, ...orders.left], about };
}

/** `files` are the texts of all scenes, prefabs and scripts. What needs no change isn't in the result. */
export function convertProject(files: ReadonlyMap<string, string>): Converted {
  const none = { files: new Map(), left: [] };
  const scenes = [...files].filter(([path]) => ['scene', 'prefab'].includes(kindOf(path)));
  if (!scenes.some(([, text]) => text.includes('"ui"'))) return none;
  const old = new Map<string, OldFile>();
  for (const [path, text] of scenes) {
    try {
      old.set(path, JSON.parse(text) as OldFile);
    } catch { /* It is reported when it is opened. */ }
  }
  const topOf = ({ node, nodes = [] }: OldFile): readonly OldNode[] => (node === undefined ? nodes : [node]);
  if (![...old.values()].some((file) => topOf(file).some(hasUi))) return none;

  const work = new Conversion(old);
  const changed = new Map<string, string>();
  const failed = (path: string, error: unknown): void => void work.left.push({ path, line: 0, text: error instanceof Error ? error.message : String(error) });
  const broken = new Set<string>();
  for (const [path, file] of old) {
    try {
      for (const node of topOf(file)) work.look(work.expand(node), path);
    } catch (error) {
      broken.add(path);
      failed(path, error);
    }
  }
  for (const [path, file] of old) {
    if (broken.has(path)) continue;
    try {
      const nodes = topOf(file).map((node) => work.convert(node, null, path));
      const next = formatJson(file.node === undefined ? { ...file, nodes } : { ...file, node: nodes[0] });
      if (next !== formatJson(file)) changed.set(path, next);
    } catch (error) {
      failed(path, error);
    }
  }

  const scripts = new Map([...files].filter(([path]) => kindOf(path) === 'script' && !path.endsWith('.d.ts')));
  // A script that others extend is for what they are for.
  for (let round = 0; round < 4; round += 1) {
    for (const [path, text] of scripts) {
      const parent = parentOf(path, text, scripts);
      if (parent === null) continue;
      const known = work.uses.get(parent) ?? [];
      const more = (work.uses.get(path) ?? []).filter((use) => !known.includes(use));
      if (more.length > 0) work.uses.set(parent, [...known, ...more]);
    }
  }
  for (const [path, text] of scripts) {
    const { text: next, left } = convertScript(path, text, work.uses.get(path) ?? [], (name) => work.foundAs(name));
    if (next !== text) changed.set(path, next);
    work.left.push(...left);
  }
  return { files: changed, left: work.left };
}

/** The script that the class of this one extends, if it is one of the project. */
function parentOf(path: string, text: string, scripts: ReadonlyMap<string, string>): string | null {
  const name = /\bclass\s+[\w$]+\s+extends\s+([\w$]+)/.exec(text)?.[1];
  const from = name === undefined ? undefined : new RegExp(`import\\s+(?:\\{[^}]*\\b)?${name.replaceAll('$', '\\$')}\\b[^'"\\n]*from\\s+['"](\\.[^'"]+)['"]`).exec(text)?.[1];
  if (from === undefined) return null;
  const parts = path.split('/').slice(0, -1);
  for (const part of from.split('/')) part === '..' ? parts.pop() : part !== '.' && parts.push(part);
  const base = parts.join('/');
  return ['', '.ts', '.js', '.mjs', '.coffee'].map((ending) => base + ending).find((each) => scripts.has(each)) ?? null;
}
