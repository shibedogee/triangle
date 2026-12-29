import { object, oneOf, optional, Place, text } from './check.ts';
import { checkNode, type NodeDef } from './scene-file.ts';

/** What a `.prefab` file holds, as JSON. */
export interface PrefabFile {
  readonly format: 1;
  /** For people and the editor. */
  readonly name?: string;
  readonly node: NodeDef;
}

const checkPrefab = object<PrefabFile>({ format: oneOf(1), name: optional(text), node: checkNode });

export function readPrefab(json: unknown, file: string): NodeDef {
  checkPrefab(json, new Place(file));
  return (json as PrefabFile).node;
}

/**
 * Puts what a description says over what its prefab says.
 *
 * Settings of a part, such as those of `sprite`, and values for the script are replaced one by one,
 * so a scene only has to name what is different. A child with the name of one in the prefab changes
 * that one, and the others are added.
 */
function merge(prefab: NodeDef, def: NodeDef): NodeDef {
  const result: Record<string, unknown> = { ...prefab };
  for (const [key, value] of Object.entries(def)) {
    const old = result[key];
    if (key === 'prefab') continue;
    if (key === 'children') result[key] = mergeChildren(prefab.children ?? [], def.children ?? []);
    else if (key === 'script' && prefab.script && isSameScript(prefab, def)) {
      const props = { ...prefab.script.props, ...def.script?.props };
      result[key] = { ...prefab.script, ...(Object.keys(props).length > 0 && { props }) };
    } else if (isSettings(old) && isSettings(value)) result[key] = { ...old, ...value };
    else result[key] = value;
  }
  return result as unknown as NodeDef;
}

function isSameScript(prefab: NodeDef, def: NodeDef): boolean {
  return def.script?.file === undefined || def.script.file === prefab.script?.file;
}

function isSettings(value: unknown): value is object {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function mergeChildren(old: readonly NodeDef[], added: readonly NodeDef[]): readonly NodeDef[] {
  const children = [...old];
  for (const child of added) {
    const index = children.findIndex(({ name }) => name === child.name);
    if (index < 0 || child.prefab !== undefined) children.push(child);
    else children[index] = merge(children[index]!, child);
  }
  return children;
}

/** Replaces the prefabs in a description, on all levels, by what is in them, and checks it. */
export function resolvePrefab(
  def: NodeDef,
  at: Place,
  find: (path: string) => NodeDef,
  inside: readonly string[] = [],
): NodeDef {
  let result = def;
  let passed = inside;
  while (result.prefab !== undefined) {
    const { prefab } = result;
    if (passed.includes(prefab)) at.key('prefab').fail(`"${prefab}" contains itself`);
    passed = [...passed, prefab];
    const base = find(prefab);
    const merged = merge(base, result);
    result = base.prefab === undefined ? merged : { ...merged, prefab: base.prefab };
  }
  if (result.children?.some(hasPrefab)) {
    const children = result.children.map((child, index) =>
      hasPrefab(child) ? resolvePrefab(child, at.key('children').index(index), find, passed) : child,
    );
    result = { ...result, children };
  }
  if (result !== def && passed !== inside) checkNode(result, at);
  return result;
}

function hasPrefab(def: NodeDef): boolean {
  return def.prefab !== undefined || (def.children?.some(hasPrefab) ?? false);
}
