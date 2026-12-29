/** What can be done with projects and their files. */
import { batch } from '@preact/signals';
import { zip } from '@triangle/export';
import { kindOf, type ProjectFile } from 'triangle/files';
import { savesItself } from './autosave.ts';
import { importForeign, isForeign } from './import.ts';
import { formatJson } from './project/format.ts';
import { encode, folderOf, nameOf, OpenProject, PROJECT_FILE } from './project/project.ts';
import { type Bytes, canOpenFolders, type FileStore, folderStore, isSkipped, openDatabase, pickFolder, type ProjectInfo } from './project/store.ts';
import { type Language, type NewProject, starterScript, type Template } from './project/templates.ts';
import { unzip } from './project/unzip.ts';
import { toDef } from './project/nodes.ts';
import {
  active, ask, askName, attempt, checkPath, chosenFile, confirm, dockTab, editNodes, openScene, openScript, openShader, project,
  scenePath, selection, toast, workspace,
} from './state.ts';
import { SAMPLES, writeGraph } from './shader/graph.ts';

/** Things to do before a project is closed, such as stopping the game. */
export const beforeClose: (() => void)[] = [];

async function show(info: ProjectInfo, store: FileStore): Promise<void> {
  const opened = await OpenProject.open(info, store);
  const settings = opened.settings.value.peek();
  const database = await openDatabase();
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
}

export async function openProject(info: ProjectInfo): Promise<void> {
  const store = info.folder === undefined ? (await openDatabase()).files(info.id) : await folderStore(info.folder);
  await show(info, store);
}

/** Puts files into this browser as a new project, and opens it. */
export async function importProject(files: ReadonlyMap<string, Bytes>, fallback: string): Promise<void> {
  // Zips and dropped folders often have one folder around everything.
  const file = [...files.keys()].filter((path) => nameOf(path) === PROJECT_FILE).sort((a, b) => a.length - b.length)[0];
  if (file === undefined) throw new Error(`There is no ${PROJECT_FILE} in it, so it is no Triangle project`);
  const root = folderOf(file);
  const id = crypto.randomUUID();
  const store = (await openDatabase()).files(id);
  await store.writeAll(new Map([...files].filter(([path]) => path.startsWith(root) && !isSkipped(path.slice(root.length))).map(([path, data]) => [path.slice(root.length), data])));
  await show({ id, name: fallback, kind: 'browser', opened: Date.now(), renderer: 'auto' }, store);
}

export async function createProject(template: Template, options: NewProject, folder?: FileSystemDirectoryHandle): Promise<void> {
  const files = await template.make(options);
  if (folder === undefined) return importProject(files, options.name);
  const store = await folderStore(folder);
  if ((await store.readAll()).has(PROJECT_FILE)) throw new Error(`The folder ${folder.name} has a project already`);
  files.set('.gitignore', encode('build/\ndist/\n'));
  await store.writeAll(files);
  await show({ id: crypto.randomUUID(), name: options.name, kind: 'folder', folder, opened: Date.now(), renderer: options.renderer }, store);
}

export async function openFolder(): Promise<void> {
  if (canOpenFolders()) {
    const folder = await pickFolder();
    for (const known of await (await openDatabase()).projects()) {
      if (known.folder !== undefined && (await known.folder.isSameEntry(folder))) return openProject(known);
    }
    return show({ id: crypto.randomUUID(), name: folder.name, kind: 'folder', folder, opened: Date.now(), renderer: 'auto' }, await folderStore(folder));
  }
  const files = await chooseFiles({ folder: true });
  if (files.length > 0) await importFiles(files);
}

/** Asks for files with the browser's own dialog. */
export function chooseFiles({ folder = false, accept = '' } = {}): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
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
  for (const run of beforeSave) await run().catch(console.warn);
  const count = await open.save();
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
  beforeClose.forEach((run) => run());
  open.close();
  batch(() => {
    project.value = null;
    scenePath.value = null;
    selection.value = [];
  });
  return true;
}

export async function deleteProject(info: ProjectInfo): Promise<boolean> {
  const inFolder = info.folder !== undefined;
  const text = inFolder ? 'Its files stay in the folder.' : 'It is only in this browser, so all its files are gone afterwards. Download it first if you may need it again.';
  if (!(await confirm(inFolder ? `Take ${info.name} off the list?` : `Delete ${info.name}?`, text, inFolder ? 'Take off' : 'Delete project', !inFolder))) return false;
  await (await openDatabase()).removeProject(info.id);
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
  batch(() => {
    chosenFile.value = path;
    switch (kindOf(path)) {
      case 'scene':
      case 'prefab':
        openScene(path);
        break;
      case 'script':
        openScript.value = path;
        workspace.value = 'Script';
        break;
      case 'shader':
        openShader.value = path;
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

async function createFile(title: string, path: string, text: string): Promise<string | null> {
  const name = await askName(title, 'Path in the project', path, 'Create', checkPath);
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

/** Makes a script and gives it to the node that is selected, if `attach` is set. */
export async function newScript(attach = false, language?: Language): Promise<string | null> {
  const open = project.peek()!;
  const used = open.filesOfKind('script')[0]?.split('.').at(-1) as Language | undefined;
  const ending = language ?? (used && ['ts', 'js', 'coffee'].includes(used) ? used : 'ts');
  const node = attach ? active.peek() : null;
  const base = node === null ? 'script' : node.def.name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const path = await askName('New script', 'The ending .ts, .js or .coffee chooses the language', freePath('scripts/', base, ending), 'Create', (text) => checkPath(text) ?? (/\.(ts|js|coffee)$/.test(text.trim()) ? null : 'It has to end in .ts, .js or .coffee'));
  if (path === null) return null;
  await open.write(path, starterScript(path.split('.').at(-1) as Language, nameOf(path).replace(/\.\w+$/, '')));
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

export async function createShader(name = 'effect', wgsl = PLAIN_SHADER): Promise<string | null> {
  const path = await createFile('New shader', freePath('shaders/', name, 'wgsl'), wgsl);
  if (path !== null) openFile(path);
  return path;
}

/** A new shader begins as a graph, which can be turned into text. */
export const newShader = (): Promise<string | null> => createShader('effect', writeGraph(SAMPLES['Plain']!.graph));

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
  const to = await askName(`Rename ${nameOf(path)}`, 'Path in the project', path, 'Rename', (text) => (text.trim() === path ? null : checkPath(text)));
  if (to === null || to === path) return;
  await attempt('Could not rename the file', async () => {
    const changed = await open.rename(path, to);
    batch(() => {
      for (const each of [chosenFile, openScript, openShader, scenePath]) if (each.peek() === path) each.value = to;
    });
    const scripts = open.usersOf(path).filter((each) => kindOf(each) === 'script');
    toast(scripts.length > 0 ? 'warn' : 'good', `Renamed to ${nameOf(to)}`, scripts.length > 0 ? `The scripts ${scripts.map(nameOf).join(', ')} still name the old path.` : changed.length > 0 ? `Changed in ${changed.map(nameOf).join(', ')}` : undefined);
  });
}

export async function deleteFile(path: string): Promise<void> {
  const open = project.peek()!;
  if (path === PROJECT_FILE) return toast('warn', 'A project can’t be without its project file');
  const users = open.usersOf(path);
  const text = users.length === 0 ? 'Nothing in the project names it.' : `It is used by ${users.map(nameOf).join(', ')}. What uses it will not work until you change that.`;
  if (!(await confirm(`Delete ${nameOf(path)}?`, `${text}\nThis can’t be undone.`, 'Delete file', true))) return;
  batch(() => {
    for (const each of [chosenFile, openScript, openShader, scenePath]) if (each.peek() === path) each.value = null;
    if (kindOf(path) === 'scene' || kindOf(path) === 'prefab') selection.value = [];
  });
  await attempt('Could not delete the file', async () => {
    unlistClip(path);
    await open.remove(path);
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
