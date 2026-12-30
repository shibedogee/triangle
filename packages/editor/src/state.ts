/** What the whole editor shares: the open project, what is shown and selected, messages and commands. */
import { batch, computed, effect, type ReadonlySignal, signal, type Signal } from '@preact/signals';
import type { NodeDef } from 'triangle/files';
import type { PartName } from './parts.ts';
import type { IconName } from './ui/icons.ts';
import {
  changeNode, childNames, copyNode, type EditNode, findNode, findParent, freeName, fromDef, insertNodes, keepNames, mapDefs, removeNodes,
  type SceneModel, toDef, topmost, walk, withKey,
} from './project/nodes.ts';
import { type Doc, folderOf, nameOf, type OpenProject } from './project/project.ts';

export type Workspace = 'Scene' | 'Script' | 'Physics' | 'Audio' | 'Assets' | 'Shaders' | 'Settings' | 'Export';
export const TABS: readonly Workspace[] = ['Scene', 'Script', 'Physics', 'Audio', 'Assets', 'Shaders'];
export const SHEET_ICONS: Readonly<Record<Workspace, IconName>> = { Scene: 'scene', Script: 'script', Physics: 'physics', Audio: 'audio', Assets: 'assets', Shaders: 'shaders', Settings: 'settings', Export: 'export' };

export const project: Signal<OpenProject | null> = signal(null);
/** What each sheet has to say in the bar at the bottom, if anything. */
export const sheetStatus: Partial<Record<Workspace, () => string | null>> = {};
/** Things to do before a project is closed, such as stopping the game. */
export const beforeClose: (() => void)[] = [];
/** Asked before that. One that says false keeps the project open. */
export const mayClose: (() => Promise<boolean>)[] = [];
export const workspace: Signal<Workspace> = signal('Scene');
/** The sheet that was shown last, for windows such as the settings that lie over it. */
let lastTab: Workspace = 'Scene';
workspace.subscribe((now) => { if (TABS.includes(now)) lastTab = now; });
export const backToTab = (): void => { workspace.value = lastTab; };
export const scenePath: Signal<string | null> = signal(null);
export const selection: Signal<readonly string[]> = signal([]);
export const dockTab: Signal<string> = signal('Assets');
/** The file that is chosen in the file browser, and the script and shader that are open. */
/** When files came from the disk the last time that another program had changed them. */
export const changedOnDisk = signal<ReadonlyMap<string, Date>>(new Map());
/** The image that was taken in again last, for the bar at the bottom. */
export const reimported = signal<string | null>(null);
export const chosenFile: Signal<string | null> = signal(null);
/** The folder that the file browser is in, as in `sounds/`, and those that nothing is in, which no file tells of. */
export const openedFolder: Signal<string> = signal('');
export const emptyFolders: Signal<readonly string[]> = signal([]);
/** What the file browser looks for in all folders. */
export const fileSearch: Signal<string> = signal('');

/** Chooses a file, and goes to where it is in the file browser. */
export function showFile(path: string): void {
  batch(() => {
    chosenFile.value = path;
    openedFolder.value = folderOf(path);
    fileSearch.value = '';
  });
}
export const openScript: Signal<string | null> = signal(null);
export const openShader: Signal<string | null> = signal(null);
/** GLSL of that shader that was put away, while someone looks at it. */
export const openArchive: Signal<string | null> = signal(null);

/** Something that stays as it was when the editor is opened again. */
export function kept<T>(name: string, first: T): Signal<T> {
  let value = first;
  try {
    const text = localStorage.getItem(`triangle.${name}`);
    if (text !== null) value = JSON.parse(text) as T;
  } catch { /* Then it starts as if it were new. */ }
  const result = signal(value);
  effect(() => {
    const text = JSON.stringify(result.value);
    try {
      localStorage.setItem(`triangle.${name}`, text);
    } catch { /* Some browsers keep nothing. */ }
  });
  return result;
}

/** How much room the panels on the left, on the right and below have on each sheet, until someone changes that. */
const ROOM = {
  Scene: [264, 304, 220], Script: [240, 300, 176], Physics: [264, 304, 132], Audio: [264, 304, 290], Assets: [292, 304, 262], Shaders: [240, 300, 236], Settings: [220, 304, 220], Export: [264, 304, 220], Play: [264, 304, 236],
} as const satisfies Record<Workspace | 'Play', readonly number[]>;
export const DOCK_HEIGHT = ROOM.Scene[2];
const rooms = Object.fromEntries(Object.entries(ROOM).map(([sheet, [left, right, bottom]]) => [sheet, { left: kept(`left.${sheet}`, left), right: kept(`right.${sheet}`, right), bottom: kept(`bottom.${sheet}`, bottom) }])) as Readonly<Record<keyof typeof ROOM, Readonly<Record<'left' | 'right' | 'bottom', Signal<number>>>>>;
/** Whether the scene shows the running game. */
export const inGame: Signal<boolean> = signal(false);
/** Beside and below the running game, whatever sheet is shown. */
export const playRoom = rooms.Play;
const room = () => rooms[workspace.value === 'Scene' && inGame.value ? 'Play' : workspace.value];

export const view = {
  snap: kept('snap', true),
  snapSize: kept('snapSize', 0.5),
  grid: kept('grid', true),
  colliders: kept('colliders', true),
  // Beside the shapes, in the Physics sheet.
  contacts: kept('contacts', true),
  bounds: kept('bounds', false),
  joints: kept('joints', true),
  sleeping: kept('sleeping', false),
  bones: kept('bones', true),
  lights: kept('lights', true),
  navigation: kept('navigation', true),
  /** What draws the scene: the graphics API of the project, or always WebGL2. */
  graphics: kept<'project' | 'webgl2'>('graphics', 'project'),
  /** The screen that the game is tried on, one of `SCREENS`, or `project` for one of its own shape. */
  screen: kept('screen', 'project'),
  /** Those of the sheet that is shown. 0 is folded. */
  get left() { return room().left; },
  get right() { return room().right; },
  get bottom() { return room().bottom; },
};

// The scene that is being edited

const opened = computed((): Doc<SceneModel> | Error | null => {
  const [open, path] = [project.value, scenePath.value];
  if (open === null || path === null || !open.paths.value.includes(path)) return null;
  void open.rewritten.value;
  try {
    return open.scene(path);
  } catch (error) {
    return error as Error;
  }
});
export const sceneDoc = computed((): Doc<SceneModel> | null => (opened.value instanceof Error ? null : opened.value));
/** Why the open scene can't be read. */
export const sceneProblem = computed((): Error | null => (opened.value instanceof Error ? opened.value : null));

/** Lets the timeline show the scene as it is at another time, and catch what is changed about it then. */
export interface Poser {
  readonly show: (nodes: readonly EditNode[]) => readonly EditNode[];
  readonly edit: (nodes: readonly EditNode[], change: (nodes: readonly EditNode[]) => readonly EditNode[]) => readonly EditNode[];
}
/** scene/timeline.ts sets `now` when it is loaded. While `resting`, everything is shown and changed as the file says. */
export const poser: { now: ReadonlySignal<Poser | null>; readonly resting: Signal<boolean> } = { now: signal(null), resting: signal(false) };

/** The open scene as its file says. */
export const written = computed((): SceneModel | null => sceneDoc.value?.value.value ?? null);
/** The same as it is shown, which can be at a time of a timeline. */
export const scene = computed((): SceneModel | null => {
  const [model, pose] = [written.value, poser.now.value];
  if (model === null || pose === null) return model;
  const nodes = pose.show(model.nodes);
  return nodes === model.nodes ? model : { ...model, nodes };
});
/** The node that the inspector shows. */
export const active = computed((): EditNode | null => {
  const id = selection.value.at(-1);
  return id === undefined || scene.value === null ? null : findNode(scene.value.nodes, id);
});

export function openScene(path: string): void {
  batch(() => {
    if (scenePath.value !== path) selection.value = [];
    scenePath.value = path;
    if (!['Scene', 'Physics'].includes(workspace.value)) workspace.value = 'Scene';
  });
}

export function select(ids: readonly string[], add = false): void {
  if (!add) selection.value = ids;
  else selection.value = [...selection.value.filter((id) => !ids.includes(id)), ...ids.filter((id) => !selection.value.includes(id))];
}

type Nodes = readonly EditNode[];

/** Changes the nodes of the open scene as one step of undo. */
export function editNodes(label: string, change: (nodes: Nodes) => Nodes, key: string | null = null): void {
  const doc = sceneDoc.peek();
  if (doc === null) return;
  const model = doc.value.peek();
  const nodes = poser.now.peek()?.edit(model.nodes, change) ?? change(model.nodes);
  if (nodes !== model.nodes) project.peek()!.history.change(doc, label, { ...model, nodes }, key);
}

/** Changes the nodes of all scenes and prefabs, and what `also` does, as one step of undo. Returns the files that changed. */
export function editEverywhere(label: string, change: (def: NodeDef) => NodeDef, also: () => void = () => {}): string[] {
  const open = project.peek()!;
  const changed: string[] = [];
  open.history.together(() => {
    also();
    for (const path of open.filesOfKind('scene', 'prefab')) {
      let doc: Doc<SceneModel>;
      // One that can't be read says so where it is opened.
      try { doc = open.scene(path); } catch { continue; }
      const model = doc.value.peek();
      const nodes = mapDefs(model.nodes, change);
      if (nodes === model.nodes) continue;
      open.history.change(doc, label, { ...model, nodes });
      changed.push(path);
    }
  });
  return changed;
}

export function editDef(id: string, label: string, change: (def: NodeDef) => NodeDef, key: string | null = null): void {
  editNodes(label, (nodes) => changeNode(nodes, id, (node) => ({ ...node, def: change(node.def) })), key);
}

/** `undefined` takes the setting out, so that the engine's own value holds. */
export function setKey(id: string, name: string, value: unknown, key: string | null = null): void {
  editDef(id, `Change ${name}`, (def) => withKey(def, name, value), key);
}

export function setPartKey(id: string, part: PartName, name: string, value: unknown, key: string | null = null): void {
  editDef(id, `Change ${name}`, (def) => withKey(def, part, withKey((def[part] ?? {}) as object, name, value)), key);
}

export function addNode(def: NodeDef, parent: string | null = null, key: string | null = null): string {
  const model = scene.peek();
  if (model === null) return '';
  // A prefab has one node at the top.
  const target = parent ?? (model.kind === 'prefab' ? model.nodes[0]!.id : null);
  const node = fromDef({ ...def, name: freeName(def.name, childNames(model.nodes, target)) });
  editNodes(`Add ${node.def.name}`, (nodes) => insertNodes(nodes, target, Infinity, [node]), key);
  select([node.id]);
  return node.id;
}

export function deleteSelected(): void {
  const model = scene.peek();
  if (model === null) return;
  const gone = new Set(selection.peek());
  if (model.kind === 'prefab') gone.delete(model.nodes[0]!.id);
  if (gone.size === 0) return;
  editNodes(gone.size === 1 ? 'Delete node' : `Delete ${gone.size} nodes`, (nodes) => removeNodes(nodes, gone));
  select([]);
}

export function duplicateSelected(): void {
  const model = scene.peek();
  if (model === null) return;
  const added: string[] = [];
  editNodes('Duplicate', (nodes) => {
    let result = nodes;
    for (const node of topmost(nodes, selection.peek())) {
      const parent = findParent(result, node.id);
      if (parent === null && model.kind === 'prefab') continue;
      const siblings = parent?.children ?? result;
      const copy = copyNode(node);
      const named = { ...copy, def: { ...copy.def, name: freeName(node.def.name, siblings.map(({ def }) => def.name)) } };
      added.push(named.id);
      result = insertNodes(result, parent?.id ?? null, siblings.findIndex(({ id }) => id === node.id) + 1, [named]);
    }
    return result;
  });
  if (added.length > 0) select(added);
}

const CLIP = 'triangle-nodes:';
let clipboard = '';
/** The nodes that were copied last, and their copies. */
let copied: readonly string[] | null = null;

export function copySelected(): void {
  const model = scene.peek();
  if (model === null || selection.peek().length === 0) return;
  clipboard = CLIP + JSON.stringify(topmost(model.nodes, selection.peek()).map(toDef));
  copied = selection.peek();
  // So that it can be pasted in another window too. The editor's own copy is enough if this fails.
  navigator.clipboard?.writeText(clipboard).catch(() => {});
}

/** `below` puts the copies below the chosen node, and else beside it. Without it, they go below, except right after copying that same node. */
export function paste(text = clipboard, below?: boolean): boolean {
  const model = scene.peek();
  if (model === null || !text.startsWith(CLIP)) return false;
  const defs = JSON.parse(text.slice(CLIP.length)) as NodeDef[];
  const chosen = selection.peek().at(-1);
  const top = model.kind === 'prefab' ? model.nodes[0]!.id : null;
  const isBelow = below ?? !(text === clipboard && copied !== null && chosen !== undefined && copied.includes(chosen));
  const place = chosen === undefined ? null : isBelow ? chosen : (findParent(model.nodes, chosen)?.id ?? null);
  const target = defs.reduce((parent, def) => placing.holder(model.nodes, parent, { def }), place) ?? top;
  const taken = childNames(model.nodes, target);
  const nodes = defs.map((def) => {
    const name = freeName(def.name, taken);
    taken.push(name);
    return fromDef({ ...def, name });
  });
  // So that the same again goes beside these, not below them.
  copied = [...(copied ?? []), ...nodes.map(({ id }) => id)];
  editNodes(`Paste ${nodes.length === 1 ? nodes[0]!.def.name : `${nodes.length} nodes`}`, (all) => insertNodes(all, target, Infinity, nodes));
  select(nodes.map(({ id }) => id));
  return true;
}

/** Puts nodes below another one, at a place in its list, and leaves them where they are in the world. */
export function moveNodes(ids: readonly string[], parent: string | null, index: number): void {
  const model = scene.peek();
  if (model === null || (parent === null && model.kind === 'prefab')) return;
  const moved = topmost(model.nodes, ids);
  const stray = moved.find((node) => placing.holder(model.nodes, parent, node) !== parent);
  if (stray !== undefined) {
    const place = placing.holder(model.nodes, parent, stray);
    return toast('info', `${stray.def.name} can’t go there`, 'Elements of the user interface are on the screen. Below them, only other elements can be seen, and nothing that is in the world.',
      { label: place === null ? 'Put it at the top' : `Put it below ${findNode(model.nodes, place)?.def.name}`, run: () => moveNodes([stray.id], place, Infinity) });
  }
  for (const node of moved) for (const { node: below } of walk([node])) if (below.id === parent) return;
  editNodes('Move in tree', (nodes) => relocated(nodes, moved, parent, index));
}

/** The nodes with some of them below another one, still where they are in the world. */
export function relocated(nodes: Nodes, moved: Nodes, parent: string | null, index: number): Nodes {
  const siblings = parent === null ? nodes : findNode(nodes, parent)!.children;
  const before = siblings.slice(0, index).filter(({ id }) => moved.some((node) => node.id === id)).length;
  const rest = removeNodes(nodes, new Set(moved.map(({ id }) => id)));
  const taken = childNames(rest, parent);
  const placed = moved.map((node) => {
    const name = freeName(node.def.name, taken);
    taken.push(name);
    const def = keepPlace(node, parent);
    return name === node.def.name && def === node.def ? node : { ...node, def: { ...def, name } };
  });
  return keepNames(nodes, insertNodes(rest, parent, index - before, placed));
}

/** The viewport knows where nodes are and what is shown below what, and sets this. */
export const placing = {
  keep: (node: EditNode, _parent: string | null): NodeDef => node.def,
  holder: (_nodes: Nodes, parent: string | null, _node: Pick<EditNode, 'def'>): string | null => parent,
};
const keepPlace = (node: EditNode, parent: string | null): NodeDef => placing.keep(node, parent);

// Messages. One about a failure always has a way out: something that solves it with one click, or else goes to where it is.

export interface Action {
  readonly label: string;
  /** For a large button. Without one it says whether the button solves the problem or leads to it. */
  readonly icon?: IconName;
  readonly run: () => unknown;
}

/** What helps against a failure. Without `fixes`, it only goes to where the reason is. */
export interface Remedy extends Action {
  readonly fixes?: boolean;
}

/** An error that knows what helps against it. */
export class SolvableError extends Error {
  readonly remedies: readonly Remedy[];

  constructor(message: string, ...remedies: readonly [Remedy, ...Remedy[]]) {
    super(message);
    this.remedies = remedies;
  }
}

/** remedies.ts knows what helps against the errors of the engine, and sets this. */
export const helping = { remediesOf: (_error: unknown, _about?: { readonly place?: { readonly path: string; readonly line: number; readonly column: number } | null }): readonly Remedy[] => [] };

/** Where the user interface should go to, until it has: a part of a node, of the settings, and a line of a file that is shown as text. */
export const revealed: Signal<{ readonly id: string; readonly part: string } | null> = signal(null);
export const revealedSetting: Signal<string | null> = signal(null);

/** Opens the settings at one of their headings. */
export function showSetting(part: string): void {
  batch(() => {
    workspace.value = 'Settings';
    revealedSetting.value = part;
  });
}
export const revealedText: Signal<{ readonly path: string; readonly line: number; readonly column: number } | null> = signal(null);

export interface Toast {
  readonly id: number;
  readonly kind: 'good' | 'info' | 'warn' | 'bad';
  readonly title: string;
  readonly text?: string;
  readonly actions: readonly Action[];
  /** After how many milliseconds it goes away by itself. */
  readonly stays?: number;
  /** How much of something is done, from 0 to 1. */
  readonly done?: number;
}

export const toasts: Signal<readonly Toast[]> = signal([]);
let toastCount = 0;

export function toast(kind: 'good' | 'info', title: string, text?: string, ...actions: readonly Action[]): void;
export function toast(kind: Toast['kind'], title: string, text: string | undefined, ...actions: readonly [Action, ...Action[]]): void;
export function toast(kind: Toast['kind'], title: string, text?: string, ...actions: readonly Action[]): void {
  const id = (toastCount += 1);
  // What still has to be done stays until it is closed.
  const stays = kind === 'good' || kind === 'info' ? Math.max(5000, (text?.length ?? 0) * 60) : undefined;
  const entry: Toast = { id, kind, title, actions, ...(text !== undefined && { text }), ...(stays !== undefined && { stays }) };
  // The same again takes the place of the first one, which may be for how things were before.
  toasts.value = [entry, ...toasts.value.filter((each) => each.kind !== kind || each.title !== title || each.text !== text)].slice(0, 6);
}

export const dropToast = (id: number): void => void (toasts.value = toasts.value.filter((each) => each.id !== id));

/** Shows how far something is that goes through many things, one after the other. It is gone at the end, also if that is an error. */
export async function counting<T, R>(title: string, all: readonly T[], nameOfOne: (each: T) => string, run: (each: T, index: number) => Promise<R>): Promise<R[]> {
  const id = (toastCount += 1);
  const results: R[] = [];
  const began = performance.now();
  try {
    for (const [index, each] of all.entries()) {
      // What is done at once needs no words.
      if (all.length > 1 && performance.now() - began > 150) {
        const entry: Toast = { id, kind: 'info', title, text: `${index + 1} of ${all.length} · ${nameOfOne(each)}`, actions: [], done: index / all.length };
        toasts.value = toasts.value.some((other) => other.id === id) ? toasts.value.map((other) => (other.id === id ? entry : other)) : [entry, ...toasts.value];
      }
      results.push(await run(each, index));
    }
  } finally {
    dropToast(id);
  }
  return results;
}

export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Runs something that can fail, and says so. `others` help where the error doesn't tell what does. */
export async function attempt<T>(what: string, run: () => T | Promise<T>, ...others: readonly Action[]): Promise<T | undefined> {
  try {
    return await run();
  } catch (error) {
    if ((error as Error).name === 'AbortError') return undefined;
    console.error(error);
    const [first = { label: 'Try again', run: () => attempt(what, run, ...others) }, ...more] = [...helping.remediesOf(error), ...others];
    toast('bad', what, messageOf(error), first, ...more);
    return undefined;
  }
}

export interface DialogOptions {
  readonly title: string;
  readonly text?: string;
  /** Asks for a line of text, which starts with this. */
  readonly input?: { readonly label: string; readonly value: string; readonly check?: (value: string) => string | null; /** Says what comes of it, while it is typed. */ readonly about?: (value: string) => string };
  readonly choices?: readonly { readonly value: string; readonly label: string; readonly about?: string }[];
  /** Asks for one of some options for each of several things. */
  readonly picks?: { readonly title: string; readonly options: readonly (readonly [value: string, label: string])[]; readonly items: readonly { readonly label: string; readonly color: string; readonly value: string }[] };
  /** Things that it is about, each kind under a title. One of them can lead away from the dialog. */
  readonly lists?: readonly { readonly title: string; readonly icon: IconName; readonly items: readonly { readonly label: string; readonly about: string; readonly action?: Action }[] }[];
  /** Those that do it come after Cancel, and others before it. */
  readonly buttons: readonly { readonly label: string; readonly value: string; readonly kind?: 'primary' | 'danger'; readonly icon?: IconName }[];
}

export interface OpenDialog extends DialogOptions {
  readonly answer: (button: string | null, value: string, picked: readonly string[]) => void;
}

export const dialog: Signal<OpenDialog | null> = signal(null);

/** Browsers' own dialogs stop the page and look foreign. Returns null for Cancel. */
/** `picked` has the values of `picks`, in their order. */
export function ask(options: DialogOptions): Promise<{ readonly button: string; readonly value: string; readonly picked: readonly string[] } | null> {
  return new Promise((resolve) => {
    dialog.value = {
      ...options,
      answer: (button, value, picked) => {
        dialog.value = null;
        resolve(button === null ? null : { button, value, picked });
      },
    };
  });
}

export async function confirm(title: string, text: string, button: string, danger = false): Promise<boolean> {
  return (await ask({ title, text, buttons: [{ label: button, value: 'yes', ...(danger ? { kind: 'danger', icon: 'delete' } : { kind: 'primary' }) }] })) !== null;
}

export async function askName(title: string, label: string, value: string, button: string, check?: (value: string) => string | null): Promise<string | null> {
  const answer = await ask({ title, input: { label, value, ...(check && { check }) }, buttons: [{ label: button, value: 'yes', kind: 'primary' }] });
  return answer?.value.trim() || null;
}

/** For names of new files. */
export function checkPath(path: string): string | null {
  const trimmed = path.trim();
  if (trimmed === '') return 'It needs a name';
  if (/^\/|\/$|\/\/|(^|\/)\.|[\\:*?"<>|]/.test(trimmed)) return 'This is no path that every computer can use';
  if (project.peek()!.has(trimmed)) return `There is a file ${nameOf(trimmed)} already`;
  return null;
}

// Commands

export interface Command {
  readonly id: string;
  readonly title: string;
  readonly icon?: IconName;
  /** As in `Ctrl+Shift+P`. On a Mac, Cmd works like Ctrl. */
  readonly key?: string;
  readonly run: () => unknown;
  readonly enabled?: () => boolean;
  /** Works while text is being typed too. */
  readonly always?: boolean;
}

export const commands = new Map<string, Command>();
export const addCommands = (...list: readonly Command[]): void => list.forEach((each) => void commands.set(each.id, each));
export const runCommand = (id: string): void => {
  const command = commands.get(id);
  if (command !== undefined && (command.enabled?.() ?? true)) void attempt(command.title, async () => { await command.run(); });
};

const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) && !['checkbox', 'radio', 'range'].includes((target as HTMLInputElement).type)));

export function handleKey(event: KeyboardEvent): void {
  if (event.defaultPrevented) return;
  const name = event.key.length === 1 ? event.key.toUpperCase() : event.key;
  // Keyboards differ in which signs, such as "?", need Shift.
  const isSign = name.length === 1 && name === name.toLowerCase();
  const key = [(event.ctrlKey || event.metaKey) && 'Ctrl', event.altKey && 'Alt', event.shiftKey && !isSign && 'Shift', name].filter(Boolean).join('+');
  const typing = isTyping(event.target);
  for (const command of commands.values()) {
    if (command.key !== key || (typing && !command.always) || !(command.enabled?.() ?? true)) continue;
    event.preventDefault();
    runCommand(command.id);
    return;
  }
}
