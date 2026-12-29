/** What a node made from a prefab has, with the changes that the scene makes to it. */
import { resolvePrefab } from 'triangle/editor';
import type { NodeDef } from 'triangle/files';
import { type EditNode, toDef } from '../project/nodes.ts';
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
