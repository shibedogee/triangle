/** Who uses a file: nodes of scenes and prefabs with the part that names it, and other files. */
import { kindOf } from 'triangle/files';
import { ELEMENTS, PARTS, partsOf } from '../parts.ts';
import type { IconName } from '../ui/icons.ts';
import { pathOf, walk } from './nodes.ts';
import type { OpenProject } from './project.ts';
import { Moves } from './references.ts';

export interface NodeUse { readonly path: string; readonly id: string; readonly name: string; /** With the names of those above it. */ readonly place: string; readonly part: string; readonly icon: IconName }
export type FileUse = NodeUse | { readonly path: string };

export function usesOfFile(open: OpenProject, file: string): FileUse[] {
  const moves = new Moves(new Map([[file, `${file}?`]]), open.paths.peek());
  return open.usersOf(file).flatMap((path): FileUse[] => {
    if (!['scene', 'prefab'].includes(kindOf(path))) return [{ path }];
    const names = (value: object): boolean => moves.in(path, value) !== value;
    let nodes;
    try { ({ nodes } = open.scene(path).value.peek()); } catch { return [{ path }]; }
    const found = [...walk(nodes)].flatMap(({ node: { id, def } }): NodeUse[] => {
      if (!names(def)) return [];
      const at = { path, id, name: def.name, place: pathOf(nodes, id) };
      const parts = partsOf(def).filter((part) => names({ [part]: def[part] })).map((part) => ({ ...at, part: PARTS[part].label, icon: PARTS[part].icon }));
      if (parts.length > 0) return parts;
      const element = def.type === undefined ? undefined : ELEMENTS[def.type as keyof typeof ELEMENTS];
      if (def.script !== undefined && names({ script: def.script })) return [{ ...at, part: 'Script', icon: 'node-script' }];
      return [{ ...at, part: element?.label ?? (def.prefab === undefined ? 'Node' : 'Prefab'), icon: element?.icon ?? 'node' }];
    });
    return found.length > 0 ? found : [{ path }];
  });
}
