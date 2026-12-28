import type { Assets } from './assets.ts';
import { Camera } from './camera.ts';
import { exposedFields } from './expose.ts';
import { parseColor, type Place } from './files/check.ts';
import type { Project } from './files/project-file.ts';
import type { CameraDef, NodeDef, ScriptDef, SpriteDef } from './files/scene-file.ts';
import { Node2D, stateOf } from './node.ts';
import { Sprite } from './sprite.ts';

/** What the parts of a node's description can refer to. */
export interface NodeContext {
  readonly assets: Assets;
  readonly project: Pick<Project, 'layers' | 'world'>;
}

/**
 * Makes a node, and those below it, from its description. Files that it uses must be loaded. The
 * body comes when the node enters a scene.
 */
export function buildNode(def: NodeDef, at: Place, context: NodeContext): Node2D {
  const node = def.script
    ? buildScript(def.script, def.name, at.key('script'), context.assets)
    : new Node2D();
  const state = stateOf(node);
  state.name = def.name;
  state.script = def.script?.file ?? null;
  state.origin = String(at);
  for (const tag of def.tags ?? []) state.tags.add(tag);
  // What the description leaves out stays as the constructor of the script set it.
  if (def.position) node.position.set(...def.position);
  if (def.scale) node.scale.set(...def.scale);
  node.rotation = def.rotation ?? node.rotation;
  node.z = def.z ?? node.z;
  node.visible = def.visible ?? node.visible;
  if (def.layer !== undefined) state.layerZ = findLayer(def.layer, at, context);
  state.bodyDef = def.body ?? null;
  if (def.sprite) state.sprite = buildSprite(def.sprite, at.key('sprite'), context);
  if (def.camera) {
    state.camera = buildCamera(def.camera);
    state.cameraFollow = def.camera.follow ?? null;
  }
  for (const [index, child] of (def.children ?? []).entries()) {
    node.add(buildNode(child, at.key('children').index(index), context));
  }
  return node;
}

function findLayer(layer: string, at: Place, { project }: NodeContext): number {
  const z = project.layers.get(layer);
  if (z !== undefined) return z;
  const known = [...project.layers.keys()].join(', ') || 'none';
  return at.key('layer').fail(`"${layer}" is not a layer of the project. Its layers are: ${known}`);
}

function buildSprite(def: SpriteDef, at: Place, { assets, project }: NodeContext): Sprite {
  const texture = assets.texture(def.texture);
  const { frame } = def;
  if (
    frame !== undefined &&
    (frame.x + frame.width > texture.width || frame.y + frame.height > texture.height)
  ) {
    at.key('frame').fail(
      `reaches outside ${def.texture}, which is ${texture.width} x ${texture.height} pixels`,
    );
  }
  const sprite = new Sprite(texture, project.world.pixelsPerMeter);
  sprite.frame = frame ?? null;
  if (def.size) [sprite.width, sprite.height] = def.size;
  if (def.anchor) [sprite.anchor.x, sprite.anchor.y] = def.anchor;
  sprite.flipX = def.flipX ?? false;
  sprite.flipY = def.flipY ?? false;
  sprite.tint = parseColor(def.tint ?? '#ffffff');
  sprite.alpha = def.alpha ?? 1;
  return sprite;
}

function buildCamera(def: CameraDef): Camera {
  const camera = new Camera();
  camera.zoom = def.zoom ?? 1;
  camera.smoothing = def.smoothing ?? 0;
  camera.limits = def.limits ?? null;
  return camera;
}

function buildScript(def: ScriptDef, name: string, at: Place, assets: Assets): Node2D {
  const Script = assets.script(def.file);
  let node: Node2D;
  try {
    node = new Script();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return at.fail(`(${def.file}) failed while "${name}" was made: ${reason}`, error);
  }
  const fields = node as unknown as Record<string, unknown>;
  const exposed = exposedFields(Script);
  for (const [key, value] of Object.entries(def.props ?? {})) {
    const place = at.key('props').key(key);
    if (!exposed.includes(key)) {
      const known = exposed.join(', ') || 'nothing';
      place.fail(`is not a field that ${def.file} exposes. It exposes: ${known}`);
    }
    const initial = fields[key];
    if (isSimple(initial) && typeof value !== typeof initial) {
      place.fail(`must be a ${typeof initial}, like its initial value ${JSON.stringify(initial)}`);
    }
    // The same description can make many nodes, which must not share lists and objects.
    fields[key] = structuredClone(value);
  }
  return node;
}

function isSimple(value: unknown): boolean {
  return ['number', 'string', 'boolean'].includes(typeof value);
}
