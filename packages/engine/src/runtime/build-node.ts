import type { Assets, ScriptClass } from './assets.ts';
import { exposedFields } from './expose.ts';
import type { Place } from './files/check.ts';
import type { NodeDef, ScriptDef } from './files/scene-file.ts';
import { Node2D, stateOf } from './node.ts';
import type { NodeState } from './node-state.ts';
import { makeParts, type NodeContext } from './parts.ts';
import { takeFields } from './script-fields.ts';

/**
 * Makes a node, and those below it, from its description. Files that it uses must be loaded. The
 * body comes when the node enters a scene.
 */
export function buildNode(def: NodeDef, at: Place, context: NodeContext): Node2D {
  return build(context.assets.expand(def, at), at, context);
}

function build(def: NodeDef, at: Place, context: NodeContext): Node2D {
  const node = def.script
    ? buildScript(def.script, def.name, at.key('script'), context.assets)
    : new Node2D();
  const state = stateOf(node);
  state.name = def.name;
  state.script = def.script?.file ?? null;
  state.origin = String(at);
  placeNode(state, def, at, context);
  if (def.body) state.setBodyDef(def.body, at.key('body'));
  makeParts(def, state, at, context);
  for (const [index, child] of (def.children ?? []).entries()) {
    node.add(build(child, at.key('children').index(index), context));
  }
  return node;
}

/** What the description leaves out stays as the constructor of the script set it. */
export function placeNode(state: NodeState, def: NodeDef, at: Place, context: NodeContext): void {
  const { node } = state;
  for (const tag of def.tags ?? []) state.tags.add(tag);
  // The same description can make many nodes, which must not share lists and objects.
  if (def.properties) Object.assign(state.properties, structuredClone(def.properties));
  if (def.position) node.position.set(...def.position);
  if (def.scale) node.scale.set(...def.scale);
  node.rotation = def.rotation ?? node.rotation;
  node.skew = def.skew ?? node.skew;
  node.z = def.z ?? node.z;
  node.visible = def.visible ?? node.visible;
  node.opacity = def.opacity ?? node.opacity;
  node.drawsAsOne = def.drawsAsOne ?? node.drawsAsOne;
  if (def.enabled !== undefined) node.enabled = def.enabled;
  if (def.runsWhenPaused !== undefined) node.runsWhenPaused = def.runsWhenPaused;
  if (def.layer !== undefined) {
    const { layers } = context;
    const known = [...layers.keys()].join(', ') || 'none';
    state.layer =
      layers.get(def.layer) ??
      at.key('layer').fail(`"${def.layer}" is not a layer of the project. Its layers are: ${known}`);
  }
}

function buildScript(def: ScriptDef, name: string, at: Place, assets: Assets): Node2D {
  const Script = assets.script(def.file);
  const node = createScript(Script, def.file, name, at);
  setProps(node, def, at);
  return node;
}

function createScript(Script: ScriptClass, file: string, name: string, at: Place): Node2D {
  try {
    const node = new Script();
    takeFields(node, Node2D);
    return node;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return at.fail(`(${file}) failed while "${name}" was made: ${reason}`, error);
  }
}

/** Sets the fields that a script exposes to the values that the description gives. */
export function setProps(node: Node2D, { file, props = {} }: ScriptDef, at: Place): void {
  const fields = node as unknown as Record<string, unknown>;
  const exposed = exposedFields(node.constructor as typeof Node2D);
  for (const [key, value] of Object.entries(props)) {
    const place = at.key('props').key(key);
    if (!exposed.includes(key)) {
      const known = exposed.join(', ') || 'nothing';
      place.fail(`is not a field that ${file} exposes. It exposes: ${known}`);
    }
    const initial = fields[key];
    if (isSimple(initial) && typeof value !== typeof initial) {
      place.fail(`must be a ${typeof initial}, like its initial value ${JSON.stringify(initial)}`);
    }
    // The same description can make many nodes, which must not share lists and objects.
    fields[key] = structuredClone(value);
  }
}

function isSimple(value: unknown): boolean {
  return ['number', 'string', 'boolean'].includes(typeof value);
}
