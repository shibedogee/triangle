/** The elements of the user interface in a project's scenes, for the types of its scripts. */
import { isUiType, type NodeDef, type SceneFile, type UiType } from 'triangle/files';

/** What a node is. Null is something in the world, or not known. */
export type Named = readonly [name: string, type: UiType | null, prefab: string | undefined];

/** All nodes of a scene or prefab file, with what they are. The first is the root of a prefab. */
export function namedIn(text: string): readonly Named[] {
  const found: Named[] = [];
  const collect = ({ name, type, prefab, children = [] }: NodeDef, isInstance = false): void => {
    // What is said about a node of a prefab doesn't say what it is.
    if (!isInstance || type !== undefined || prefab !== undefined) found.push([name, isUiType(type) ? type : null, prefab]);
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
