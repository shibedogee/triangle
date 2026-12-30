import type { Assets, ScriptClass } from './assets.ts';
import { exposedOptions, type FieldOptions } from './expose.ts';
import { color, parseColor, type Place } from './files/check.ts';
import type { NodeDef, ScriptDef } from './files/scene-file.ts';
import { engineClassOf, Node2D, SceneNode, stateOf } from './node.ts';
import type { NodeState } from './node-state.ts';
import { isOff, makeParts, type NodeContext } from './parts.ts';
import { copy, takeFields } from './script-fields.ts';
import { useSettings } from './ui/element.ts';
import { classOf } from './ui/elements.ts';
import { isUiType } from './ui/settings.ts';

/**
 * Makes a node, and those below it, from its description. Files that it uses must be loaded. The
 * body comes when the node enters a scene.
 */
export function buildNode(def: NodeDef, at: Place, context: NodeContext): SceneNode {
  const { assets } = context;
  const whole = assets.expand(def, at);
  assets.addLiveTextures([whole]);
  return build(whole, at, context);
}

/** The class of the engine that a description asks for. */
const engineClassFor = ({ type }: NodeDef): new () => SceneNode => (isUiType(type) ? classOf(type) : Node2D);

function build(def: NodeDef, at: Place, context: NodeContext): SceneNode {
  const script = isOff(def, 'script') ? undefined : def.script;
  const node = script ? buildScript(def, script, at.key('script'), context.assets) : new (engineClassFor(def))();
  const state = stateOf(node);
  state.name = def.name;
  state.script = script?.file ?? null;
  state.origin = String(at);
  if (state.ui !== null) {
    state.ui.context = context;
    useSettings(state.ui, def, at);
  }
  placeNode(state, def, at, context);
  if (def.body && !isOff(def, 'body')) state.setBodyDef(def.body, at.key('body'));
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
  if (def.scale) node.scale.set(...def.scale);
  node.rotation = def.rotation ?? node.rotation;
  node.skew = def.skew ?? node.skew;
  node.z = def.z ?? node.z;
  node.visible = def.visible ?? node.visible;
  node.opacity = def.opacity ?? node.opacity;
  if (def.enabled !== undefined) node.enabled = def.enabled;
  if (def.runsWhenPaused !== undefined) node.runsWhenPaused = def.runsWhenPaused;
  if (!(node instanceof Node2D)) return;
  if (def.position) node.position.set(...def.position);
  node.drawsAsOne = def.drawsAsOne ?? node.drawsAsOne;
  if (def.layer !== undefined) {
    const { layers } = context;
    const known = [...layers.keys()].join(', ') || 'none';
    state.layer =
      layers.get(def.layer) ??
      at.key('layer').fail(`"${def.layer}" is not a layer of the project. Its layers are: ${known}`, undefined, { kind: 'layer', name: def.layer, known: [...layers.keys()] });
  }
}

function buildScript(def: NodeDef, script: ScriptDef, at: Place, assets: Assets): SceneNode {
  const { name, type = 'Node2D' } = def;
  const Script = assets.script(script.file);
  const Base = engineClassOf(Script);
  if (Base !== engineClassFor(def)) {
    at.fail(`(${script.file}) can't be used here, because "${name}" is a ${type}. Its class has to extend ${type}`, undefined, { kind: 'class', name: Base.name, known: [type] });
  }
  const node = createScript(Script, Base, script.file, name, at);
  setProps(node, script, at);
  return node;
}

function createScript(Script: ScriptClass, Base: typeof SceneNode, file: string, name: string, at: Place): SceneNode {
  try {
    const node = new Script();
    takeFields(node, Base);
    return node;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return at.fail(`(${file}) failed while "${name}" was made: ${reason}`, error);
  }
}

/** Sets the fields that a script exposes to the values that the description gives. */
function setProps(node: SceneNode, { file, props = {} }: ScriptDef, at: Place): void {
  const exposed = exposedOptions(node.constructor as typeof SceneNode);
  for (const [key, value] of Object.entries(props)) {
    const place = at.key('props').key(key);
    const options = exposed.get(key);
    if (options === undefined) {
      const known = [...exposed.keys()];
      return place.fail(`is not a field that ${file} exposes. It exposes: ${known.join(', ') || 'nothing'}`, undefined, { kind: 'field', name: key, known });
    }
    setField(node, key, value, options, place);
  }
}

/** Sets a field that a script exposes. It must have its first value, which says what can be in it. */
export function setField(node: SceneNode, key: string, value: unknown, { type, byName }: FieldOptions, at: Place): void {
  const fields = node as unknown as Record<string, unknown>;
  const initial = fields[key];
  if (type === 'node' && byName !== true && typeof initial !== 'string') {
    const state = stateOf(node);
    state.links?.delete(key);
    // Nodes that the scene file names may not exist yet.
    if (typeof value === 'string') (state.links ??= new Map()).set(key, { name: value, at });
    else if (value === null || value instanceof SceneNode) fields[key] = value;
    else at.fail('must be the name of a node');
    return;
  }
  if (type === 'color' && typeof initial === 'number' && typeof value !== 'number') {
    color(value, at);
    fields[key] = parseColor(value as string);
    return;
  }
  if (isSimple(initial) && typeof value !== typeof initial) {
    at.fail(`must be a ${typeof initial}, like its initial value ${JSON.stringify(initial)}`);
  }
  // The same description can make many nodes, which must not share lists and objects.
  fields[key] = copy(value);
}

function isSimple(value: unknown): boolean {
  return ['number', 'string', 'boolean'].includes(typeof value);
}
