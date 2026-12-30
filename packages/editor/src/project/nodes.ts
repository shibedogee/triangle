/** Scenes and prefabs while they are edited. Nothing here changes: each edit returns new objects. */
import type { NodeDef, SceneFile } from 'triangle/files';
import type { ViewNode } from 'triangle/editor';

export type EditNode = ViewNode;

export interface SceneModel {
  readonly kind: 'scene' | 'prefab';
  readonly name: string;
  /** The light that is everywhere, or null for a scene without lights. */
  readonly ambient: string | null;
  /** A prefab has exactly one. */
  readonly nodes: readonly EditNode[];
}

let count = 0;
export const newId = (): string => `n${(count += 1)}`;

export function fromDef({ children = [], ...def }: NodeDef): EditNode {
  return { id: newId(), def, children: children.map(fromDef) };
}

export function toDef({ def, children }: EditNode): NodeDef {
  return children.length === 0 ? def : { ...def, children: children.map(toDef) };
}

export function readModel(json: unknown, kind: SceneModel['kind'], path: string): SceneModel {
  if (kind === 'prefab') {
    const { node, name } = json as { node: NodeDef; name?: string };
    return { kind, name: name ?? node.name, ambient: null, nodes: [fromDef(node)] };
  }
  const { name = path, nodes = [], lighting } = json as SceneFile;
  return { kind, name, ambient: lighting?.ambient ?? null, nodes: nodes.map(fromDef) };
}

export function writeModel({ kind, name, ambient, nodes }: SceneModel): object {
  if (kind === 'prefab') return { format: 1, name, node: toDef(nodes[0]!) };
  return { format: 1, name, ...(ambient !== null && { lighting: { ambient } }), nodes: nodes.map(toDef) };
}

export function* walk(nodes: readonly EditNode[], depth = 0, parent: EditNode | null = null): Generator<{ node: EditNode; depth: number; parent: EditNode | null }> {
  for (const node of nodes) {
    yield { node, depth, parent };
    yield* walk(node.children, depth + 1, node);
  }
}

export function findNode(nodes: readonly EditNode[], id: string): EditNode | null {
  for (const { node } of walk(nodes)) if (node.id === id) return node;
  return null;
}

export function findParent(nodes: readonly EditNode[], id: string): EditNode | null {
  for (const { node, parent } of walk(nodes)) if (node.id === id) return parent;
  return null;
}

/** Changes what the nodes are, at all depths. Those that stay the same are the same objects. */
export function mapDefs(nodes: readonly EditNode[], change: (def: NodeDef) => NodeDef): readonly EditNode[] {
  const next = nodes.map((node) => {
    const [def, children] = [change(node.def), mapDefs(node.children, change)];
    return def === node.def && children === node.children ? node : { ...node, def, children };
  });
  return next.some((node, index) => node !== nodes[index]) ? next : nodes;
}

export const contains = (node: EditNode, id: string): boolean => node.id === id || node.children.some((child) => contains(child, id));

/** The names from the top of the scene to the node, as `scene.find` takes them. */
export function pathOf(nodes: readonly EditNode[], id: string): string {
  for (const node of nodes) {
    if (node.id === id) return node.def.name;
    if (contains(node, id)) return `${node.def.name}/${pathOf(node.children, id)}`;
  }
  return '';
}

/** The node that a name means for the engine: below the node first, then below its parent, and so on. */
export function findNear(nodes: readonly EditNode[], from: string, name: string): EditNode | null {
  const names = name.split('/');
  const search = (list: readonly EditNode[]): EditNode | null => {
    if (names.length === 1) { for (const { node } of walk(list)) if (node.def.name === name) return node; return null; }
    const along = (level: readonly EditNode[], at: number): EditNode | null => {
      for (const node of level) {
        if (node.def.name !== names[at]) continue;
        const found = at === names.length - 1 ? node : along(node.children, at + 1);
        if (found !== null) return found;
      }
      return null;
    };
    return along(list, 0);
  };
  for (let at = findNode(nodes, from); at !== null; at = findParent(nodes, at.id)) {
    const found = search(at.children);
    if (found !== null) return found;
  }
  return search(nodes);
}

/** The shortest name by which the engine finds a node from another one. */
export function nearName(nodes: readonly EditNode[], from: string, to: string): string {
  const names = pathOf(nodes, to).split('/');
  for (let index = names.length - 1; index >= 0; index--) {
    const name = names.slice(index).join('/');
    if (findNear(nodes, from, name)?.id === to) return name;
  }
  return names.join('/');
}

/** Every name of another node in a description, given to `change`. `near` names go by `findNear`, others from the top. */
function mapNames(def: NodeDef, change: (name: string, near: boolean) => string): NodeDef {
  let result = def;
  const { camera, follower, agent, body } = def;
  if (body?.joints !== undefined) {
    const joints = body.joints.map((joint) => {
      const b = joint.b === undefined ? undefined : change(joint.b, true);
      return b === joint.b ? joint : { ...joint, b: b! };
    });
    if (joints.some((joint, index) => joint !== body.joints![index])) result = { ...result, body: { ...body, joints } };
  }
  if (camera?.follow !== undefined) {
    const follow = change(camera.follow, false);
    if (follow !== camera.follow) result = { ...result, camera: { ...camera, follow } };
  }
  if (follower?.path !== undefined) {
    const path = change(follower.path, true);
    if (path !== follower.path) result = { ...result, follower: { ...follower, path } };
  }
  if (agent?.chase !== undefined) {
    const chase = change(agent.chase, true);
    if (chase !== agent.chase) result = { ...result, agent: { ...agent, chase } };
  }
  const { timeline } = def;
  if (timeline?.animations !== undefined) {
    let changed = false;
    const animations = Object.fromEntries(Object.entries(timeline.animations).map(([key, animation]) => [key, {
      ...animation,
      tracks: animation.tracks.map((track) => {
        const node = track.node === undefined ? undefined : change(track.node, true);
        changed ||= node !== track.node;
        return node === track.node ? track : { ...track, node: node! };
      }),
    }]));
    if (changed) result = { ...result, timeline: { ...timeline, animations } };
  }
  return result;
}

/** After layers got other names, or none if they are gone. */
export function withLayers(def: NodeDef, names: ReadonlyMap<string, string | undefined>): NodeDef {
  let result = def.layer !== undefined && names.has(def.layer) ? withKey(def, 'layer', names.get(def.layer)) : def;
  const { camera } = def;
  if (camera?.layers?.some((name) => names.has(name))) {
    result = { ...result, camera: { ...camera, layers: camera.layers.flatMap((name) => (names.has(name) ? (names.get(name) ?? []) : name)) } };
  }
  return result;
}

/** After nodes were renamed or moved, those that name them get the new names. */
export function keepNames(before: readonly EditNode[], after: readonly EditNode[]): readonly EditNode[] {
  let result = after;
  for (const { node: { id, def } } of walk(after)) {
    const next = mapNames(def, (name, near) => {
      const target = near ? findNear(before, id, name) : findNear(before, '', name);
      if (target === null || findNode(after, target.id) === null) return name;
      return findNear(after, near ? id : '', name)?.id === target.id ? name : nearName(after, near ? id : '', target.id);
    });
    if (next !== def) result = changeNode(result, id, (node) => ({ ...node, def: next }));
  }
  return result;
}

/** Keeps every node as it is that isn't on the way to a changed one, so that only those are drawn anew. */
export function changeNode(nodes: readonly EditNode[], id: string, change: (node: EditNode) => EditNode): readonly EditNode[] {
  let changed = false;
  const result = nodes.map((node) => {
    const next = node.id === id ? change(node) : { ...node, children: changeNode(node.children, id, change) };
    const same = next === node || (node.id !== id && next.children === node.children);
    changed ||= !same;
    return same ? node : next;
  });
  return changed ? result : nodes;
}

export function removeNodes(nodes: readonly EditNode[], ids: ReadonlySet<string>): readonly EditNode[] {
  const kept = nodes.filter(({ id }) => !ids.has(id));
  let changed = kept.length !== nodes.length;
  const result = kept.map((node) => {
    const children = removeNodes(node.children, ids);
    if (children === node.children) return node;
    changed = true;
    return { ...node, children };
  });
  return changed ? result : nodes;
}

/** `parent` null is the top of the scene. `index` counts in what is left after a removal. */
export function insertNodes(nodes: readonly EditNode[], parent: string | null, index: number, added: readonly EditNode[]): readonly EditNode[] {
  if (parent === null) return nodes.toSpliced(index, 0, ...added);
  return changeNode(nodes, parent, (node) => ({ ...node, children: node.children.toSpliced(index, 0, ...added) }));
}

export function copyNode(node: EditNode): EditNode {
  return { ...node, id: newId(), children: node.children.map(copyNode) };
}

/** `Slime` becomes `Slime 2` beside another one. */
export function freeName(name: string, taken: Iterable<string>): string {
  const names = new Set(taken);
  if (!names.has(name)) return name;
  const base = name.replace(/ \d+$/, '');
  let number = 2;
  while (names.has(`${base} ${number}`)) number += 1;
  return `${base} ${number}`;
}

export const childNames = (nodes: readonly EditNode[], parent: string | null): string[] =>
  (parent === null ? nodes : (findNode(nodes, parent)?.children ?? [])).map(({ def }) => def.name);

/** Of these nodes, those that are not below another one of them. */
export function topmost(nodes: readonly EditNode[], ids: readonly string[]): EditNode[] {
  const wanted = new Set(ids);
  const found: EditNode[] = [];
  const visit = (list: readonly EditNode[]): void => {
    for (const node of list) if (wanted.has(node.id)) found.push(node); else visit(node.children);
  };
  visit(nodes);
  return found;
}

/** Sets a key, or takes it out for `undefined`. */
export function withKey<T extends object>(value: T, key: string, next: unknown): T {
  const { [key]: _old, ...rest } = value as Record<string, unknown>;
  if (next === undefined) return rest as T;
  return (key in value ? { ...value, [key]: next } : { ...rest, [key]: next }) as T;
}

export const isEqual = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);
