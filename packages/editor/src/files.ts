/** What can be done with projects and their files. */
import { batch } from '@preact/signals';
import { zip } from '@triangle/export';
import { kindOf, type ProjectFile, readProject } from 'triangle/files';
import { saveProblem, savesItself } from './autosave.ts';
import { importForeign, isForeign } from './import.ts';
import { finishPicture } from './launcher/pictures.ts';
import { convertFiles, type Left, type Update } from './project/convert.ts';
import { formatJson } from './project/format.ts';
import { decode, encode, folderOf, nameOf, OpenProject, PROJECT_FILE } from './project/project.ts';
import { useInstead } from './project/instead.ts';
import { mended } from './project/mend.ts';
import { askForFolder, type Bytes, canOpenFolders, type FileStore, folderStore, isSkipped, openDatabase, pickFolder, type ProjectInfo } from './project/store.ts';
import { timingTest } from './project/rhythm/index.ts';
import { type Language, type NewProject, starterScript, type Template } from './project/templates.ts';
import { unzip } from './project/unzip.ts';
import { toDef } from './project/nodes.ts';
import {
  active, ask, askName, attempt, beforeClose, checkPath, chosenFile, confirm, dockTab, editNodes, openArchive, openScene, openScript, openShader, project,
  scenePath, selection, SolvableError, messageOf, toast, workspace,
} from './state.ts';
import { log } from './play/play.ts';
import { elementOf } from './scene/prefabs.ts';
import { needDart, usesDart } from './scripts/dart-install.ts';
import { goTo } from './scripts/goto.ts';
import { isArchived, shaderOf } from './shader/by-hand.ts';
import { SAMPLES, writeGraph } from './shader/graph.ts';

interface Updated {
  readonly about: readonly Update[];
  /** What someone has to look at. */
  readonly left: readonly Left[];
}

/** Converts a project of an older version, and keeps a copy of how it was. */
async function bringUpToDate(info: ProjectInfo, store: FileStore, files: Map<string, Bytes>): Promise<Updated | null> {
  const { changed, left, about } = convertFiles(files);
  if (changed.size === 0) return left.length > 0 ? { about, left } : null;
  const database = await openDatabase();
  if (!info.isOld) {
    const id = crypto.randomUUID();
    const { folder: _folder, ...rest } = info;
    await database.files(id).writeAll(new Map(files));
    await database.putProject({ ...rest, id, kind: 'browser', name: `${readName(files) ?? info.name} (before the update)`, isOld: true });
  }
  await store.writeAll(changed);
  for (const [path, data] of changed) files.set(path, data);
  return { about, left };
}

function readName(files: ReadonlyMap<string, Bytes>): string | null {
  try {
    return (JSON.parse(decode(files.get(PROJECT_FILE)!)) as ProjectFile).name;
  } catch {
    return null;
  }
}

/** Says what the update has done, and lists in the console what is still to do. */
function tellOfUpdate({ about, left }: Updated, isOld: boolean): void {
  const copy = isOld ? '' : ' The project as it was is in the list of projects, with “(before the update)” after its name.';
  const how = [
    ...(about.includes('elements') ? ['Buttons, labels and the like are nodes of their own now, no longer parts of other nodes. Scenes, prefabs and scripts were changed to fit.'] : []),
    ...(about.includes('grown orders') ? ['Draw orders are whole numbers now. Those of the project were all multiplied by the same number, so it looks as before.'] : []),
    ...(about.includes('rounded orders') ? ['Draw orders are whole numbers now, so those with fractions were rounded.'] : []),
  ].join(' ');
  if (left.length === 0) return toast('good', 'This project was updated', how + copy);
  const [{ path: at, line: from }] = left as readonly [Left];
  for (const { path, line, text } of left) log('warn', `Still to update${line > 0 ? '' : ` in ${path}`}: ${text}`, line > 0 ? { path, line, column: 1 } : null);
  toast('bad', `This project was updated, up to ${left.length === 1 ? 'one place' : `${left.length} places`}`, `${how} The console lists what has to be changed by hand.${copy}`, { label: from > 0 ? `Open ${nameOf(at)}:${from}` : `Open ${nameOf(at)}`, run: () => (from > 0 ? goTo({ path: at, line: from, column: 1 }) : openFile(at)) }, { label: 'Show the console', run: () => { dockTab.value = 'Console'; } });
}

/** A project whose own file is missing or broken can't be opened, so what helps is offered here. */
function checkSettings(files: ReadonlyMap<string, Bytes>, given: ProjectInfo, store: FileStore): void {
  const data = files.get(PROJECT_FILE);
  if (data === undefined) {
    throw new SolvableError(`${given.name} has no ${PROJECT_FILE}, so it is no Triangle project`,
      { label: 'Choose another folder…', run: openFolder }, ...(given.kind === 'folder' ? [{ label: 'Make a new project in it', run: () => rewriteSettings(given, store, given.name, null) }] : []));
  }
  const text = decode(data);
  try {
    readProject(JSON.parse(text) as ProjectFile, PROJECT_FILE);
  } catch (error) {
    const save = { label: `Download ${PROJECT_FILE}`, run: () => download(PROJECT_FILE, text, 'application/json') };
    // Nobody but a newer version knows what is in it.
    if (Number(/"format"\s*:\s*(\d+)/.exec(text)?.[1]) > 1) throw new SolvableError(messageOf(error), { label: 'Choose another folder…', run: openFolder }, save);
    const scenes = [...files.keys()].filter((path) => kindOf(path) === 'scene').sort();
    const better = mended(text, given.name, scenes[0]);
    throw new SolvableError(messageOf(error),
      { label: better === null ? 'Start with new settings' : 'Repair it and open', run: () => rewriteSettings(given, store, given.name, better, scenes[0], text) },
      save);
  }
}

/** Writes the project file anew, and keeps the old one beside it. */
async function rewriteSettings(info: ProjectInfo, store: FileStore, name: string, next: string | null, scene = 'scenes/main.scene', old?: string): Promise<void> {
  const files = new Map<string, Bytes>([[PROJECT_FILE, encode(next ?? formatJson({ format: 1, name, startScene: scene }))]]);
  if (old !== undefined) files.set(`${PROJECT_FILE}.old`, encode(old));
  else if ((await store.read(scene)) === null) files.set(scene, encode(formatJson({ format: 1, name: 'Main', nodes: [] })));
  await store.writeAll(files);
  await show(info, store);
  if (old !== undefined) toast('good', `Repaired ${PROJECT_FILE}`, `The file as it was is ${PROJECT_FILE}.old in the project.`);
}

/** Asks before Dart is downloaded for a project that has scripts in it. False if someone would rather not open it. */
const agreeOnDart = async (paths: Iterable<string>, name: string): Promise<boolean> => !usesDart(paths) || (await needDart({
  title: `“${name}” needs Dart`, text: 'Some of its scripts are in Dart, which isn’t on this computer yet.', then: 'open',
  without: { label: 'Open without Dart', about: 'Without Dart, the project can be edited but not played, and its scripts in Dart aren’t checked.' },
})) !== null;

/** `isAgreed` says that someone was asked about Dart before. */
async function show(given: ProjectInfo, store: FileStore, isAgreed = false): Promise<void> {
  const database = await openDatabase();
  // The list may be older than what is kept.
  const info = (await database.projects()).find(({ id }) => id === given.id) ?? given;
  const files = await store.readAll();
  checkSettings(files, given, store);
  if (!isAgreed && !(await agreeOnDart(files.keys(), readName(files) ?? info.name))) return;
  const updated = await bringUpToDate(info, store, files);
  const opened = await OpenProject.open(info, store, files);
  const settings = opened.settings.value.peek();
  await database.putProject({ ...info, name: settings.name, opened: Date.now(), renderer: settings.rendering?.renderer ?? 'auto' });
  const scenes = opened.paths.peek().filter((path) => kindOf(path) === 'scene');
  const scripts = opened.paths.peek().filter((path) => kindOf(path) === 'script' && !path.endsWith('.d.ts'));
  opened.history.onJump = ({ path }) => {
    if (['scene', 'prefab'].includes(kindOf(path)) && scenePath.peek() !== path) openScene(path);
  };
  batch(() => {
    selection.value = [];
    chosenFile.value = null;
    openShader.value = null;
    openScript.value = scripts[0] ?? null;
    scenePath.value = opened.has(settings.startScene) ? settings.startScene : (scenes[0] ?? null);
    workspace.value = 'Scene';
    project.value = opened;
  });
  if (updated !== null) tellOfUpdate(updated, info.isOld ?? false);
}

export const storeOf = async ({ id, folder }: ProjectInfo): Promise<FileStore> => (folder === undefined ? (await openDatabase()).files(id) : folderStore(folder));

export const openProject = async (info: ProjectInfo): Promise<void> => show(info, await storeOf(info));

/** Puts files into this browser as a new project, and opens it. */
export async function importProject(files: ReadonlyMap<string, Bytes>, fallback: string, isAgreed = false): Promise<void> {
  // Zips and dropped folders often have one folder around everything.
  const file = [...files.keys()].filter((path) => nameOf(path) === PROJECT_FILE).sort((a, b) => a.length - b.length)[0];
  if (file === undefined) {
    throw new SolvableError(`There is no ${PROJECT_FILE} in it, so it is no Triangle project`,
      { label: 'Choose another zip…', run: async () => importFiles(await chooseFiles({ accept: '.zip' })) }, { label: 'Choose a folder…', run: openFolder });
  }
  const root = folderOf(file);
  // Before anything is kept.
  if (!isAgreed && !(await agreeOnDart(files.keys(), readName(new Map([[PROJECT_FILE, files.get(file)!]])) ?? fallback))) return;
  const id = crypto.randomUUID();
  const store = (await openDatabase()).files(id);
  await store.writeAll(new Map([...files].filter(([path]) => path.startsWith(root) && !isSkipped(path.slice(root.length))).map(([path, data]) => [path.slice(root.length), data])));
  await show({ id, name: fallback, kind: 'browser', opened: Date.now(), renderer: 'auto' }, store, true);
}

export async function createProject(template: Template, options: NewProject, folder?: FileSystemDirectoryHandle): Promise<void> {
  const files = await template.make(options);
  const isAgreed = async (): Promise<boolean> => !template.usesDart || (await needDart({ title: `“${template.name}” needs Dart`, text: 'One of its scripts is in Dart, which isn’t on this computer yet.', then: 'create project' })) !== null;
  if (folder === undefined) return void ((await isAgreed()) && (await importProject(files, options.name, true)));
  const store = await folderStore(folder);
  if ((await store.readAll()).has(PROJECT_FILE)) {
    throw new SolvableError(`The folder ${folder.name} has a project already`,
      { label: 'Open it', run: () => openIn(folder) }, { label: 'Choose another folder…', run: async () => createProject(template, options, await pickFolder()) });
  }
  if (!(await isAgreed())) return;
  files.set('.gitignore', encode('build/\ndist/\n'));
  await store.writeAll(files);
  await show({ id: crypto.randomUUID(), name: options.name, kind: 'folder', folder, opened: Date.now(), renderer: options.renderer }, store, true);
}

async function openIn(folder: FileSystemDirectoryHandle): Promise<void> {
  for (const known of await (await openDatabase()).projects()) {
    if (known.folder !== undefined && (await known.folder.isSameEntry(folder))) return openProject(known);
  }
  await show({ id: crypto.randomUUID(), name: folder.name, kind: 'folder', folder, opened: Date.now(), renderer: 'auto' }, await folderStore(folder));
}

export async function openFolder(): Promise<void> {
  if (canOpenFolders()) return openIn(await pickFolder());
  const files = await chooseFiles({ folder: true });
  if (files.length > 0) await importFiles(files);
}

/** Asks for files with the browser's own dialog. */
export function chooseFiles({ folder = false, accept = '', multiple = true } = {}): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = multiple;
    input.accept = accept;
    input.webkitdirectory = folder;
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}

export const bytesOf = async (file: Blob): Promise<Bytes> => new Uint8Array(await file.arrayBuffer());

/** A project as a zip or as all files of a folder. */
export async function importFiles(files: readonly File[]): Promise<void> {
  const [first] = files;
  if (first === undefined) return;
  if (files.length === 1 && first.name.endsWith('.zip')) return importProject(await unzip(await bytesOf(first)), first.name.replace(/\.zip$/, ''));
  const all = new Map<string, Bytes>();
  for (const file of files) {
    const path = pathOfFile(file);
    if (!isSkipped(path)) all.set(path, await bytesOf(file));
  }
  await importProject(all, 'Project');
}

const pathsOfDropped = new WeakMap<File, string>();
/** With the folders that were dropped or chosen with it. */
export const pathOfFile = (file: File): string => file.webkitRelativePath || pathsOfDropped.get(file) || file.name;

/** All files that were dropped, also those in folders. */
export async function filesOfDrop(data: DataTransfer): Promise<File[]> {
  const entries = [...data.items].map((item) => item.webkitGetAsEntry?.()).filter((entry) => entry != null);
  if (entries.length === 0) return [...data.files];
  const files: File[] = [];
  const visit = async (entry: FileSystemEntry, before: string): Promise<void> => {
    if (isSkipped(before + entry.name)) return;
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
      pathsOfDropped.set(file, before + entry.name);
      files.push(file);
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    for (;;) {
      const some = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
      if (some.length === 0) return;
      for (const each of some) await visit(each, `${before}${entry.name}/`);
    }
  };
  for (const entry of entries) await visit(entry, '');
  return files;
}

export function download(name: string, data: Bytes | string, type = 'application/octet-stream'): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const fileName = (name: string): string => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'project';

export async function downloadProject(): Promise<void> {
  const open = project.peek()!;
  const name = fileName(open.settings.value.peek().name);
  download(`${name}.zip`, await zip(open.snapshot()), 'application/zip');
}

/** Things to do before the project is saved, such as formatting. */
export const beforeSave: (() => Promise<void>)[] = [];

export async function save(): Promise<void> {
  const open = project.peek();
  if (open === null) return;
  // Right after the key or the click, since browsers only ask then.
  if (open.info.folder !== undefined) await askForFolder(open.info.folder);
  for (const run of beforeSave) await run().catch(console.warn);
  const count = await open.save();
  saveProblem.value = null;
  open.asked.value += 1;
  if (count > 0) toast('good', count === 1 ? 'Saved' : `Saved ${count} files`);
}

export async function closeProject(): Promise<boolean> {
  const open = project.peek();
  if (open === null) return true;
  // If that fails, it asks what to do.
  if (savesItself.peek()) await open.save().catch(console.warn);
  const { length } = open.dirty.peek();
  if (length > 0) {
    const answer = await ask({
      title: `Save changes to ${open.settings.value.peek().name}?`, text: `${length === 1 ? 'One file has' : `${length} files have`} unsaved changes. They are lost if you close without saving.`,
      buttons: [{ label: 'Don’t save', value: 'drop' }, { label: 'Save', value: 'save', kind: 'primary' }],
    });
    if (answer === null) return false;
    if (answer.button === 'save') await open.save();
  }
  await finishPicture(open);
  // Someone may have asked for it twice.
  if (project.peek() !== open) return true;
  beforeClose.forEach((run) => run());
  open.close();
  batch(() => {
    project.value = null;
    scenePath.value = null;
    selection.value = [];
  });
  return true;
}

// Files of the open project

export const FOLDERS: Readonly<Record<string, string>> = {
  texture: 'sprites/', sound: 'sounds/', font: 'fonts/', bitmapFont: 'fonts/', script: 'scripts/', shader: 'shaders/', scene: 'scenes/', prefab: 'prefabs/', json: 'tiles/', sheet: 'sprites/',
};

/**
 * Adds files to the project, each to the folder of its kind unless another is given. Those of
 * other programs are turned into files that games can read. Returns what can be put into a scene.
 */
export async function addFiles(files: readonly File[], folder?: string): Promise<string[]> {
  const open = project.peek()!;
  if (files.some(({ name }) => isForeign(name))) return importForeign(files, folder);
  const added: string[] = [];
  for (const file of files) {
    const name = file.name.replace(/[\\:*?"<>|#%]/g, '_');
    const path = (folder ?? FOLDERS[kindOf(name)] ?? '') + name;
    if (open.has(path) && !(await confirm(`Replace ${path}?`, 'The project has a file with this name already.', 'Replace'))) continue;
    await open.write(path, await bytesOf(file));
    if (kindOf(path) === 'sound') listClip(path);
    added.push(path);
  }
  if (added.length > 0) {
    chosenFile.value = added.at(-1)!;
    toast('good', added.length === 1 ? `Added ${nameOf(added[0]!)}` : `Added ${added.length} files`);
  }
  return added;
}

/** Games play only sounds that the project file lists. */
export function listClip(path: string): void {
  const { settings, history } = project.peek()!;
  const file = settings.value.peek();
  if (file.audio?.clips?.[path] !== undefined) return;
  history.change(settings, `Add ${nameOf(path)}`, { ...file, audio: { ...file.audio, clips: { ...file.audio?.clips, [path]: /music|theme|song/i.test(path) ? { bus: 'Music' } : {} } } });
}

function unlistClip(path: string): void {
  const { settings, history } = project.peek()!;
  const file = settings.value.peek();
  if (file.audio?.clips?.[path] === undefined) return;
  const { [path]: _old, ...clips } = file.audio.clips;
  history.change(settings, `Remove ${nameOf(path)}`, { ...file, audio: { ...file.audio, clips } });
}

/** Shows a file in the part of the editor that is made for it. */
export function openFile(path: string): void {
  // GLSL that someone wrote for a shader is shown with it, also if it was put away.
  const shader = project.peek()?.has(shaderOf(path)) ? shaderOf(path) : path;
  batch(() => {
    chosenFile.value = path;
    switch (kindOf(shader)) {
      case 'scene':
      case 'prefab':
        openScene(path);
        break;
      case 'script':
        openScript.value = path;
        workspace.value = 'Script';
        break;
      case 'shader':
        openShader.value = shader;
        openArchive.value = isArchived(path) ? path : null;
        workspace.value = 'Shaders';
        break;
      case 'sound':
        workspace.value = 'Audio';
        break;
      default:
        if (path === PROJECT_FILE) workspace.value = 'Settings';
        else workspace.value = 'Assets';
    }
  });
}

/** `path` is a suggestion, whose ending has to stay. */
async function createFile(title: string, path: string, text: string): Promise<string | null> {
  const ending = path.slice(path.lastIndexOf('.'));
  const name = await askName(title, 'Path in the project', path, 'Create', (typed) => checkPath(typed) ?? (typed.trim().endsWith(ending) && kindOf(typed.trim()) === kindOf(path) ? null : `It has to end in ${ending}`));
  if (name === null) return null;
  await project.peek()!.write(name, text);
  return name;
}

const freePath = (folder: string, name: string, ending: string): string => {
  const open = project.peek()!;
  let path = `${folder}${name}.${ending}`;
  for (let number = 2; open.has(path); number++) path = `${folder}${name}_${number}.${ending}`;
  return path;
};

export async function newScene(): Promise<void> {
  const path = await createFile('New scene', freePath('scenes/', 'level', 'scene'), formatJson({ format: 1, name: 'Level', nodes: [{ name: 'MainCamera', camera: {} }] }));
  if (path !== null) openScene(path);
}

/** Adds the scene in which players set the timing of their sound, and what it needs. */
export async function newTimingTest(): Promise<void> {
  const open = project.peek()!;
  const scene = 'scenes/timing.scene';
  if (!open.has(scene)) {
    const { display: { height = 720 } = {}, world: { pixelsPerMeter = 32 } = {}, startScene } = open.settings.value.peek();
    const { files, clips, actions } = await timingTest(height, pixelsPerMeter, startScene);
    for (const [path, data] of Object.entries(files)) {
      if (!open.has(path)) await open.write(path, data instanceof Uint8Array || typeof data === 'string' ? data : formatJson(data));
    }
    const file = open.settings.value.peek();
    open.history.change(open.settings, 'Add the timing test', {
      ...file,
      input: { ...file.input, actions: { ...actions, ...file.input?.actions } },
      audio: { ...file.audio, clips: { ...clips, ...file.audio?.clips } },
    });
    toast('good', 'The timing test is a scene now', `A button in your menu can open it with Scenes.load('${scene}'). Songs of Audio.playSynced count with what it finds out.`);
  }
  openScene(scene);
}

/** Makes a script and gives it to the node that is selected, if `attach` is set. */
export async function newScript(attach = false, language?: Language): Promise<string | null> {
  const open = project.peek()!;
  const used = open.filesOfKind('script')[0]?.split('.').at(-1) as Language | undefined;
  const ending = language ?? (used && ['ts', 'js', 'coffee', 'dart'].includes(used) ? used : 'ts');
  const node = attach ? active.peek() : null;
  const base = node === null ? 'script' : node.def.name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const path = await askName('New script', 'The ending .ts, .js, .coffee or .dart chooses the language', freePath('scripts/', base, ending), 'Create', (text) => checkPath(text) ?? (/\.(ts|js|coffee|dart)$/.test(text.trim()) ? null : 'It has to end in .ts, .js, .coffee or .dart'));
  if (path === null) return null;
  if (usesDart([path]) && (await needDart({ title: `${nameOf(path)} needs Dart`, text: 'Dart isn’t on this computer yet.', then: 'create script' })) === null) return null;
  await open.write(path, starterScript(path.split('.').at(-1) as Language, nameOf(path).replace(/\.\w+$/, ''), (node && elementOf(node)) ?? undefined));
  if (node !== null) editNodesScript(node.id, path);
  openFile(path);
  return path;
}

function editNodesScript(id: string, file: string): void {
  editNodes('Attach script', (nodes) => nodes.map(function change(node): typeof node {
    if (node.id === id) return { ...node, def: { ...node.def, script: { file } } };
    const children = node.children.map(change);
    return children.every((child, index) => child === node.children[index]) ? node : { ...node, children };
  }));
}

const PLAIN_SHADER = `struct Settings {\n  strength: f32, // = 1 [0, 1]\n}\n@group(1) @binding(0) var<uniform> settings: Settings;\n\nfn apply(color: vec4f, uv: vec2f) -> vec4f {\n  let gray = dot(color.rgb, vec3f(0.299, 0.587, 0.114));\n  return vec4f(mix(color.rgb, vec3f(gray), settings.strength), color.a);\n}\n`;

const PLAIN_GLSL = `uniform float strength; // = 1 [0, 1]\n\nvec4 apply(vec4 color, vec2 uv) {\n  float gray = dot(color.rgb, vec3(0.299, 0.587, 0.114));\n  return vec4(mix(color.rgb, vec3(gray), strength), color.a);\n}\n`;

export async function createShader(name = 'effect', text = PLAIN_SHADER, ending: 'wgsl' | 'glsl' = 'wgsl'): Promise<string | null> {
  const path = await createFile('New shader', freePath('shaders/', name, ending), text);
  if (path !== null) openFile(path);
  return path;
}

/** A new shader begins as a graph, which can be turned into text. */
export const newShader = (): Promise<string | null> => createShader('effect', writeGraph(SAMPLES['Plain']!.graph));

export const newGlsl = (): Promise<string | null> => createShader('effect', PLAIN_GLSL, 'glsl');

/** Puts the selected node into a file of its own, and the file in its place. */
export async function saveAsPrefab(): Promise<void> {
  const node = active.peek();
  if (node === null) return;
  const { position, rotation, ...def } = toDef(node);
  const path = await createFile('Save as prefab', freePath('prefabs/', def.name.toLowerCase().replace(/[^a-z0-9]+/g, '_'), 'prefab'), formatJson({ format: 1, name: def.name, node: def }));
  if (path === null) return;
  const { id } = node;
  const place = { name: def.name, prefab: path, ...(position && { position }), ...(rotation !== undefined && { rotation }) };
  editNodes('Save as prefab', (nodes) => nodes.map(function change(each): typeof each {
    return each.id === id ? { id, def: place, children: [] } : { ...each, children: each.children.map(change) };
  }));
}

export async function renameFile(path: string): Promise<void> {
  const open = project.peek()!;
  const ending = /\.[^./]+$/.exec(path)?.[0];
  const to = await askName(`Rename ${nameOf(path)}`, 'Path in the project', path, 'Rename', (text) => {
    if (text.trim() === path) return null;
    return checkPath(text) ?? (kindOf(text.trim()) === kindOf(path) && (kindOf(path) !== 'shader' || text.trim().endsWith(ending!)) ? null : ending === undefined ? 'This ending is for another kind of file' : `It has to end in ${ending}, or it is no longer the same kind of file`);
  });
  if (to === null || to === path) return;
  await attempt('Could not rename the file', async () => {
    let done: ReturnType<typeof open.rename> | null = null;
    batch(() => {
      // Its first part is done at once, so nothing shows a file that is gone.
      done = open.rename(path, to);
      if (!open.has(path)) for (const each of [chosenFile, openScript, openShader, scenePath]) if (each.peek() === path) each.value = to;
    });
    const { changed, named } = await done!;
    const text = [changed.length > 0 && `Changed in ${changed.map(nameOf).join(', ')}.`, named.length > 0 && `The code of ${named.map(nameOf).join(', ')} still has the old name.`].filter(Boolean).join(' ');
    if (named.length === 0) toast('good', `Renamed to ${nameOf(to)}`, text || undefined);
    else toast('warn', `Renamed to ${nameOf(to)}`, text, { label: 'Change it there too', run: () => useInstead(open, path, to, ['script']) }, { label: `Open ${nameOf(named[0]!)}`, run: () => openFile(named[0]!) });
  });
}

export async function deleteFile(path: string): Promise<void> {
  const open = project.peek()!;
  if (path === PROJECT_FILE) return toast('info', 'A project can’t be without its project file', undefined, { label: 'Open the settings', run: () => { workspace.value = 'Settings'; } });
  const users = open.usersOf(path);
  const beside = open.besideShader(path);
  const text = `${users.length === 0 ? 'Nothing in the project names it.' : `It is used by ${users.map(nameOf).join(', ')}. What uses it will not work until you change that.`}${beside.length === 0 ? '' : `\nWhat you wrote for it in GLSL goes with it: ${beside.map(nameOf).join(', ')}.`}`;
  if (!(await confirm(`Delete ${nameOf(path)}?`, `${text}\nThis can’t be undone.`, 'Delete file', true))) return;
  batch(() => {
    for (const each of [chosenFile, openScript, openShader, scenePath]) if (each.peek() === path) each.value = null;
    if (kindOf(path) === 'scene' || kindOf(path) === 'prefab') selection.value = [];
  });
  await attempt('Could not delete the file', async () => {
    unlistClip(path);
    for (const each of [...beside, path]) await open.remove(each);
  });
}

/** Makes `name.sheet` for an image, which says what its parts are. */
export async function sheetFor(image: string): Promise<string> {
  const open = project.peek()!;
  const path = image.replace(/\.[^.]+$/, '.sheet');
  if (!open.has(path)) await open.write(path, formatJson({ format: 1 }));
  return path;
}

export const showInDock = (path: string): void => {
  chosenFile.value = path;
  dockTab.value = 'Assets';
};

export type { ProjectFile };
