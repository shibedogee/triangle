/** Takes in files of other programs: they become files of the project, which games can read. */
import type { Imported, LdtkOptions, Solidity } from '@triangle/importers';
import type { SceneFile } from 'triangle/files';
import { addFiles, bytesOf, chooseFiles, cleaned, FOLDERS, openFile, pathOfFile } from './files.ts';
import { formatJson } from './project/format.ts';
import { folderOf, nameOf } from './project/project.ts';
import type { Bytes } from './project/store.ts';
import { ask, attempt, confirm, openScene, project, showFile, toast } from './state.ts';

/** They are only needed by those who import something. */
const importers = () => import('@triangle/importers');

const isAseprite = (path: string): boolean => /\.(aseprite|ase)$/i.test(path);
const isLdtk = (path: string): boolean => /\.ldtk$/i.test(path);
/** Whether a file has to be imported, because games can't read it. */
export const isForeign = (path: string): boolean => isAseprite(path) || /\.ldtkl?$/i.test(path);

/** Imports files of other programs, and adds the others as they are. Returns what can be put into a scene. */
export async function importForeign(files: readonly File[], folder?: string): Promise<string[]> {
  const added: string[] = [];
  // One that fails doesn't stop the others.
  const each = async (file: File, run: () => Promise<string | null>): Promise<void> => {
    const path = await attempt(`Could not import ${file.name}`, run, { label: 'Choose another file…', run: async () => { await addFiles(await chooseFiles(), folder); } });
    if (path != null) added.push(path);
  };
  /** What the LDtk files needed. */
  const used = new Set<File>();
  const projects = files.filter(({ name }) => isLdtk(name));
  for (const file of projects) await each(file, () => addLdtk(file, files, used));
  // A folder with an LDtk file mostly has more in it than belongs into the game.
  const rest = projects.length === 0 ? files : files.filter((file) => !used.has(file) && !pathOfFile(file).includes('/') && !/\.ldtkl?$/i.test(file.name));
  for (const file of rest.filter(({ name }) => isAseprite(name))) await each(file, () => addAseprite(file, folder));
  if (rest.some(({ name }) => /\.ldtkl$/i.test(name))) {
    toast('warn', 'Import the .ldtk file too', 'Files that end in .ldtkl are levels of an LDtk project. Import them together with it.', {
      label: 'Choose the .ldtk file…', run: async () => { const chosen = await chooseFiles({ accept: '.ldtk' }); if (chosen.length > 0) await importForeign([...files, ...chosen], folder); },
    });
  }
  const plain = rest.filter(({ name }) => !isForeign(name));
  if (plain.length > 0) added.push(...(await addFiles(plain, folder)));
  return added;
}

/** A new project starts with a scene that has nothing in it but a camera. The imported one takes its place. */
function startWith(scene: string): boolean {
  const open = project.peek()!;
  const file = open.settings.value.peek();
  const { nodes } = JSON.parse(open.text(file.startScene) ?? '{ "nodes": [] }') as SceneFile;
  const isEmpty = nodes.every((node) => Object.keys(node).every((key) => ['name', 'position', 'camera'].includes(key)));
  if (isEmpty) open.history.change(open.settings, 'Change the first scene', { ...file, startScene: scene });
  return isEmpty;
}

/** Writes what an importer made. */
async function take({ files, main, notes, tips = [] }: Imported, from: string): Promise<void> {
  await project.peek()!.writeAll(new Map([...files].map(([path, data]) => [path, data instanceof Uint8Array ? data : formatJson(data)])));
  showFile(main);
  const names = [...files.keys()].map(nameOf);
  const made = names.length > 6 ? `Made ${names.length} files.` : `Made ${names.join(', ')}.`;
  toast(notes.length > 0 ? 'warn' : 'good', `Imported ${from}`, [made, ...notes, ...tips].join('\n'), { label: 'Show it', run: () => openFile(main) });
}

async function addAseprite(file: File, folder: string | undefined): Promise<string | null> {
  const open = project.peek()!;
  const { importAseprite, safeName } = await importers();
  const inside = folder === undefined ? undefined : folder + cleaned(folderOf(pathOfFile(file)));
  const path = `${inside ?? FOLDERS.texture}${safeName(file.name.replace(/\.[^.]+$/, ''))}`;
  if (open.has(`${path}.png`) && !(await confirm(`Import ${file.name} again?`, `Its picture, its parts and its animations replace those in ${path}.png and ${nameOf(path)}.sheet. Events, and animations that you made here, stay.`, 'Import'))) return null;
  const imported = await importAseprite(await bytesOf(file), { path, tiles: inside ?? FOLDERS.json!, read: (each) => open.bytes(each) });
  await take(imported, file.name);
  return imported.main;
}

/** Gives the files that an LDtk file names, by their place beside it, or else by their name alone. */
async function finder(from: File, files: readonly File[], used: Set<File>): Promise<LdtkOptions['find']> {
  const known = new Map<string, { readonly file: File; readonly bytes: Bytes }>();
  for (const file of files) {
    if (!/\.(ldtkl|png|jpe?g|gif|webp|bmp|aseprite|ase)$/i.test(file.name)) continue;
    const entry = { file, bytes: await bytesOf(file) };
    known.set(pathOfFile(file), entry);
    if (!known.has(file.name)) known.set(file.name, entry);
  }
  const parts = pathOfFile(from).split('/').slice(0, -1);
  return (path) => {
    const at = [...parts];
    for (const part of path.split('/')) part === '..' ? at.pop() : part !== '.' && at.push(part);
    const found = known.get(at.join('/')) ?? known.get(nameOf(path));
    if (found === undefined) return null;
    used.add(found.file);
    return found.bytes;
  };
}

const SOLIDITIES: readonly (readonly [Solidity, string])[] = [['open', 'Not solid'], ['solid', 'Solid'], ['oneWay', 'One-way platform']];

/** Opens the first scene that it makes, and returns nothing to put into another. */
async function addLdtk(file: File, files: readonly File[], used: Set<File>): Promise<null> {
  const open = project.peek()!;
  const { gridValues, importLdtk, missingFiles, safeName } = await importers();
  const data = await bytesOf(file);
  const name = safeName(file.name.replace(/\.[^.]+$/, ''));
  const paths = open.paths.peek();
  const read = (path: string): Bytes | null => open.bytes(path);
  let all = files;
  let find = await finder(file, all, used);
  for (;;) {
    const missing = missingFiles(data, { find, paths });
    if (missing.length === 0) break;
    const names = missing.length > 8 ? [...missing.slice(0, 7), `and ${missing.length - 7} more`] : missing;
    const answer = await ask({
      title: `${file.name} uses other files`,
      text: `A browser can't look for them by itself. You can also drop the whole folder.\n\n${names.join('\n')}`,
      buttons: [{ label: 'Import without them', value: 'skip' }, { label: 'Choose files…', value: 'choose', kind: 'primary' }],
    });
    if (answer === null) return null;
    if (answer.button === 'skip') break;
    all = [...all, ...(await chooseFiles())];
    find = await finder(file, all, used);
  }
  const values = gridValues(data, { name, read });
  const isAgain = paths.some((path) => path.startsWith(`prefabs/${name}/`));
  let picked: readonly string[] = [];
  if (isAgain || values.length > 0) {
    const answer = await ask({
      title: isAgain ? `Import ${file.name} again?` : `Import ${file.name}`,
      ...(isAgain && { text: `Its levels replace the tile maps and prefabs in the folders called ${name}. Scenes keep what you added to them, and tilesets keep their settings.` }),
      ...(values.length > 0 && { picks: { title: 'What do things collide with?', options: SOLIDITIES, items: values.map(({ layer, name: label, value, color, solidity }) => ({ label: `${layer}: ${label || value}`, color, value: solidity })) } }),
      buttons: [{ label: 'Import', value: 'yes', kind: 'primary' }],
    });
    if (answer === null) return null;
    ({ picked } = answer);
  }
  const { world, display } = open.settings.value.peek();
  const imported = await importLdtk(data, {
    name, find, paths, read,
    pixelsPerMeter: world?.pixelsPerMeter ?? 32,
    display: { width: display?.width ?? 1280, height: display?.height ?? 720 },
    solidityOf: ({ layer, value }) => (picked[values.findIndex((each) => each.layer === layer && each.value === value)] ?? 'open') as Solidity,
  });
  const isFirst = startWith(imported.main);
  await take(isFirst ? { ...imported, tips: ['The game starts with it now.', ...(imported.tips ?? [])] } : imported, file.name);
  openScene(imported.main);
  return null;
}
