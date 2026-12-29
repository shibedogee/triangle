/** What a project's scripts may name in quotes: its input actions, layers, files, regions of sounds, elements of the user interface and nodes with scripts. */
import { pathOfTexture } from '../project/live-textures.ts';
import { isAsset } from './asset-kinds.ts';
import { isUiType, type NodeDef, type ProjectFile, type SceneFile, type UiType } from 'triangle/files';

/** What a node is. Null is something in the world, or not known. It can have a script, and a camera that draws on a texture with a name. */
export type Named = readonly [name: string, type: UiType | null, prefab: string | undefined, more?: { readonly script?: string; readonly texture?: string }];

/** All nodes of a scene or prefab file, with what they are. The first is the root of a prefab. */
export function namedIn(text: string): readonly Named[] {
  const found: Named[] = [];
  const collect = ({ name, type, prefab, camera, script, children = [] }: NodeDef, isInstance = false): void => {
    // What is said about a node of a prefab doesn't say what it is.
    if (!isInstance || type !== undefined || prefab !== undefined || script !== undefined) {
      const more = { ...(script !== undefined && { script: script.file }), ...(camera?.texture !== undefined && { texture: camera.texture.name }) };
      found.push([name, isUiType(type) ? type : null, prefab, more]);
    }
    for (const child of children) collect(child, isInstance || prefab !== undefined);
  };
  try {
    const file = JSON.parse(text) as Partial<SceneFile> & { readonly node?: NodeDef };
    if (file.node !== undefined) collect(file.node);
    for (const node of file.nodes ?? []) collect(node);
  } catch { /* Then the file is reported where it is opened. */ }
  return found;
}

/** What each name stands for if nothing else has it: the kinds of an element, or the paths of the scripts that such a node can have. */
export function nodesByName(files: ReadonlyMap<string, readonly Named[]>): ReadonlyMap<string, readonly string[]> {
  const typeOf = ([, type, prefab, more]: Named, depth = 0): string | null => {
    const root = prefab === undefined ? undefined : files.get(prefab)?.[0];
    return more?.script ?? (root === undefined || depth > 20 ? type : typeOf(root, depth + 1));
  };
  const found = new Map<string, Set<string | null>>();
  for (const named of [...files.values()].flat()) {
    const [name] = named;
    found.set(name, (found.get(name) ?? new Set()).add(typeOf(named)));
  }
  return new Map([...found].filter(([, types]) => !types.has(null)).map(([name, types]) => [name, [...types] as string[]]));
}

/** A file of types with the names of a project. The types of Incline then know them, and find those that are misspelled. */
export function namesFile({ input, layers = [], audio }: ProjectFile, paths: readonly string[], scenes: ReadonlyMap<string, readonly Named[]>): string {
  const actions = Object.entries(input?.actions ?? {});
  const cameras = new Set([...scenes.values()].flat().flatMap(([, , , more]) => (more?.texture === undefined ? [] : [pathOfTexture(more.texture)])));
  const regions = Object.values(audio?.clips ?? {}).flatMap((clip) => Object.entries(clip.regions ?? {}));
  const kinds: Record<string, readonly string[]> = {
    buttons: actions.filter(([, { kind }]) => kind === 'button').map(([name]) => name), axes: actions.filter(([, { kind }]) => kind === 'axis').map(([name]) => name),
    layers: layers.map(({ name }) => name),
    assets: [...paths.filter(isAsset), ...cameras],
    nodes: [...new Set([...scenes.values()].flat().map(([name]) => name))],
    regions: [...new Set(regions.map(([name]) => name))],
  };
  const lines = Object.entries(kinds).filter(([, names]) => names.length > 0).map(([kind, names]) => `    ${kind}: ${names.map((name) => JSON.stringify(name)).join(' | ')};`);
  // A node with a script is an instance of the script's class.
  const typeOf = (type: string): string => (isUiType(type) ? `import('incline').${type}` : `import(${JSON.stringify(`./${type}`)}).default`);
  const nodes = [...nodesByName(scenes)].filter(([, types]) => types.every((type) => isUiType(type) || paths.includes(type))).map(([name, types]) => `    ${JSON.stringify(name)}: ${types.map(typeOf).join(' | ')};`);
  const events = [...new Set(regions.flatMap(([, { event }]) => event ?? []))].map((name) => `    ${JSON.stringify(name)}: import('incline').RegionEvent;`);
  return `export {};\ndeclare module 'incline' {\n  interface ProjectNames {\n${lines.join('\n')}\n  }\n  interface ProjectNodes {\n${nodes.join('\n')}\n  }\n  interface GameEvents {\n${events.join('\n')}\n  }\n}\n`;
}
