/** What a node made from a prefab has, with the changes that the scene makes to it. */
import { resolvePrefab } from 'triangle/editor';
import { isUiType, type NodeDef, type UiType } from 'triangle/files';
import { partsOf } from '../parts.ts';
import { type EditNode, findNode, findParent, toDef } from '../project/nodes.ts';
import { project } from '../state.ts';

export function prefabDef(path: string): NodeDef {
  const open = project.peek()!;
  if (!open.has(path)) throw new Error(`There is no prefab ${path}`);
  return toDef(open.scene(path).value.value.nodes[0]!);
}

/** The node with everything that it gets from its prefab. What can't be read is left out. */
export function expandedDef(node: EditNode): NodeDef {
  try {
    return resolvePrefab(toDef(node), node.def.name, prefabDef);
  } catch {
    return node.def;
  }
}

/** What the prefab alone says, for the first values in the inspector. */
export function inheritedDef(node: EditNode): Partial<NodeDef> {
  if (node.def.prefab === undefined) return {};
  try {
    return resolvePrefab({ name: node.def.name, prefab: node.def.prefab }, node.def.name, prefabDef);
  } catch {
    return {};
  }
}

/** The tags of a node. Those of its prefab hold as long as it has none of its own. */
export function tagsOf({ tags, prefab }: EditNode['def']): readonly string[] {
  if (tags !== undefined || prefab === undefined) return tags ?? [];
  const open = project.peek()!;
  try {
    return open.has(prefab) ? tagsOf(open.scene(prefab).value.value.nodes[0]!.def) : [];
  } catch {
    return [];
  }
}

/** Which element of the user interface a node is, or null for one in the world. */
export function elementOf(node: Pick<EditNode, 'def'>): UiType | null {
  const { type, prefab } = node.def;
  const all = type !== undefined || prefab === undefined ? type : inheritedDef(node as EditNode).type;
  return isUiType(all) ? all : null;
}

/** The nearest node, from this one up, below which a node is shown. An element shows only other elements. Null is the top. */
export function holderFor(nodes: readonly EditNode[], id: string | null, node: Pick<EditNode, 'def'>): string | null {
  const start = id === null ? null : findNode(nodes, id);
  if (elementOf(node) !== null || (node.def.prefab === undefined && partsOf(node.def).every((name) => name === 'timeline'))) return start?.id ?? null;
  let holder = start;
  for (let above = start; above !== null; above = findParent(nodes, above.id)) if (elementOf(above) !== null) holder = findParent(nodes, above.id);
  return holder?.id ?? null;
}
