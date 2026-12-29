/** What a project's scripts may name in quotes: its input actions, layers, files and elements of the user interface. */
import { pathOfTexture } from '../project/live-textures.ts';
import { isUiType, kindOf, type NodeDef, type ProjectFile, type SceneFile, type UiType } from 'triangle/files';

/** What a node is. Null is something in the world, or not known. The last is the name of the texture that its camera draws on. */
export type Named = readonly [name: string, type: UiType | null, prefab: string | undefined, texture?: string];

/** All nodes of a scene or prefab file, with what they are. The first is the root of a prefab. */
export function namedIn(text: string): readonly Named[] {
  const found: Named[] = [];
  const collect = ({ name, type, prefab, camera, children = [] }: NodeDef, isInstance = false): void => {
    // What is said about a node of a prefab doesn't say what it is.
    if (!isInstance || type !== undefined || prefab !== undefined) {
      const named = [name, isUiType(type) ? type : null, prefab] as const;
      found.push(camera?.texture === undefined ? named : [...named, camera.texture.name]);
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

/** The kinds of element for each name that only elements have. */
export function elementsByName(files: ReadonlyMap<string, readonly Named[]>): ReadonlyMap<string, readonly UiType[]> {
  const typeOf = ([, type, prefab]: Named, depth = 0): UiType | null => {
    const root = prefab === undefined ? undefined : files.get(prefab)?.[0];
    return root === undefined || depth > 20 ? type : typeOf(root, depth + 1);
  };
  const found = new Map<string, Set<UiType | null>>();
  for (const named of [...files.values()].flat()) {
    const [name] = named;
    found.set(name, (found.get(name) ?? new Set()).add(typeOf(named)));
  }
  return new Map([...found].filter(([, types]) => !types.has(null)).map(([name, types]) => [name, [...types] as UiType[]]));
}

/** A file of types with the names of a project. The types of Incline then know them, and find those that are misspelled. */
export function namesFile({ input, layers = [] }: ProjectFile, paths: readonly string[], scenes: ReadonlyMap<string, readonly Named[]>): string {
  const actions = Object.entries(input?.actions ?? {});
  const cameras = new Set([...scenes.values()].flat().flatMap(([, , , texture]) => (texture === undefined ? [] : [pathOfTexture(texture)])));
  const kinds: Record<string, readonly string[]> = {
    buttons: actions.filter(([, { kind }]) => kind === 'button').map(([name]) => name), axes: actions.filter(([, { kind }]) => kind === 'axis').map(([name]) => name),
    layers: layers.map(({ name }) => name),
    assets: [...paths.filter((path) => ['texture', 'sound', 'prefab', 'scene', 'font', 'bitmapFont', 'shader', 'json', 'text'].includes(kindOf(path))), ...cameras],
  };
  const lines = Object.entries(kinds).filter(([, names]) => names.length > 0).map(([kind, names]) => `    ${kind}: ${names.map((name) => JSON.stringify(name)).join(' | ')};`);
  const elements = [...elementsByName(scenes)].map(([name, types]) => `    ${JSON.stringify(name)}: ${types.map((type) => `import('incline').${type}`).join(' | ')};`);
  return `export {};\ndeclare module 'incline' {\n  interface ProjectNames {\n${lines.join('\n')}\n  }\n  interface ProjectElements {\n${elements.join('\n')}\n  }\n}\n`;
}
