/** The textures that the cameras of a project draw on, and the nodes that show them as `camera:` and a name. */
import { type CameraTextureDef, isLiveTexture, type NodeDef } from 'triangle/files';
import { type EditNode, freeName, walk } from './nodes.ts';
import type { OpenProject } from './project.ts';

export interface LiveTexture extends CameraTextureDef {
  /** The scene or prefab of its camera, and the node there. */
  readonly path: string;
  readonly node: EditNode;
}

/** What a node says to show the texture. */
export const pathOfTexture = (name: string): string => `camera:${name}`;

/** The textures of all cameras, also where two have the same name. Those of the file `first` come first. */
export function liveTexturesOf(open: OpenProject, first: string | null = null): LiveTexture[] {
  const paths = open.filesOfKind('scene', 'prefab');
  return [...paths.filter((path) => path === first), ...paths.filter((path) => path !== first)].flatMap((path) => {
    let nodes: readonly EditNode[];
    // One that can't be read says so where it is opened.
    try { nodes = open.scene(path).value.value.nodes; } catch { return []; }
    return [...walk(nodes)].flatMap(({ node }) => (node.def.camera?.texture === undefined ? [] : [{ ...node.def.camera.texture, path, node }]));
  });
}

/** The same description where `from` is called `to`, on the camera that draws it and wherever it is shown. */
export function withTextureName(def: NodeDef, from: string, to: string): NodeDef {
  const { camera } = def;
  const own = camera?.texture?.name === from ? { ...def, camera: { ...camera, texture: { ...camera.texture, name: to } } } : def;
  return withUses(own, pathOfTexture(from), pathOfTexture(to));
}

/** Changes only what shows the texture. */
export function withUses<T>(value: T, from: string, to: string): T {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) {
    const next = value.map((each) => (each === from ? to : withUses(each, from, to)));
    return next.some((each, index) => each !== value[index]) ? (next as T) : value;
  }
  let changed = false;
  const entries = Object.entries(value).map(([key, each]) => {
    // Words that someone reads, and names of nodes.
    const next = key === 'text' || key === 'name' ? (typeof each === 'string' ? each : withUses(each, from, to)) : each === from ? to : withUses(each, from, to);
    changed ||= next !== each;
    return [key, next] as const;
  });
  return changed ? (Object.fromEntries(entries) as T) : value;
}

/** Whether a node or one below it shows the texture. */
export const showsTexture = (nodes: readonly EditNode[], name: string): boolean =>
  [...walk(nodes)].some(({ node: { def } }) => withUses(def, pathOfTexture(name), '') !== def);

/** Takes out what a name can't have. */
export const cleanName = (name: string): string => name.replace(/[./\\:]+/g, ' ').trim();

/** A name for the texture of a node that no other camera has. */
export const newTextureName = (node: string, taken: readonly LiveTexture[]): string =>
  freeName(cleanName(node) || 'Camera', taken.map(({ name }) => name));

export { isLiveTexture };
