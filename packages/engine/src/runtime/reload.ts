/** Gives the nodes of a running game the new code of their scripts. */
import type { ScriptClass } from './assets.ts';
import { engineClassOf, type Node2D, replaceInstance, SceneNode, stateOf } from './node.ts';
import type { NodeState } from './node-state.ts';
import { takeFields } from './script-fields.ts';

type Fields = Record<string, unknown>;

/** These belong to every node and stay the same objects. */
const KEPT = new Set(['position', 'scale']);

function isPlain(value: object): value is Fields {
  const parent: unknown = Object.getPrototypeOf(value);
  return parent === Object.prototype || parent === null;
}

/**
 * Whether a value means the same to the new code: numbers, texts, nodes, and lists and objects of
 * them. Functions, and objects such as a state machine, still hold on to the old code.
 */
function isData(value: unknown, seen = new Set<object>()): boolean {
  if (typeof value === 'function') return false;
  if (typeof value !== 'object' || value === null || value instanceof SceneNode || seen.has(value)) return true;
  seen.add(value);
  if (!Array.isArray(value) && !isPlain(value)) return false;
  return Object.values(value).every((each) => isData(each, seen));
}

/** Puts the new instances in the place of the old ones, also in lists and objects. */
function renew(value: unknown, seen = new Set<object>()): unknown {
  if (value instanceof SceneNode) return stateOf(value).node;
  if (typeof value !== 'object' || value === null || seen.has(value)) return value;
  seen.add(value);
  if (Object.isFrozen(value) || !(Array.isArray(value) || isPlain(value))) return value;
  const fields = value as Fields;
  for (const [key, each] of Object.entries(fields)) {
    const now = renew(each, seen);
    if (now !== each) fields[key] = now;
  }
  return value;
}

function holdsNode(value: unknown, seen = new Set<object>()): boolean {
  if (value instanceof SceneNode) return true;
  if (typeof value !== 'object' || value === null || seen.has(value)) return false;
  seen.add(value);
  return (Array.isArray(value) || isPlain(value)) && Object.values(value).some((each) => holdsNode(each, seen));
}

/** Sets a field, unless it is of another type now. Fields in Dart say so. */
function give(fields: Fields, key: string, value: unknown): void {
  try {
    fields[key] = value;
  } catch {
    // Its first value stays.
  }
}

/** A node that nobody uses, to see which values the script starts with. */
function pristine(node: SceneNode): Fields {
  try {
    return new (node.constructor as ScriptClass)() as unknown as Fields;
  } catch {
    return {};
  }
}

/**
 * What the game has changed stays, and so does what the script has set in its hooks. What still has
 * its first value gets the one of the new code. Returns the fields that hold nodes, which come when all nodes are new.
 */
function carryOver(old: SceneNode, fresh: SceneNode): Fields {
  const before = pristine(old);
  const to = fresh as unknown as Fields;
  const withNodes: Fields = {};
  for (const [key, value] of Object.entries(old)) {
    if (KEPT.has(key)) continue;
    const isKnown = key in to;
    if (key in before && (!isKnown || Object.is(value, before[key]))) continue;
    if (isKnown && !isData(value)) continue;
    if (holdsNode(value)) withNodes[key] = value;
    else give(to, key, value);
  }
  return withNodes;
}

/**
 * Replaces the script instances of these nodes. `scriptOf` returns the new class for a path.
 * Listeners, timers and whatever else the old code has started end with it.
 */
export function replaceScripts(
  states: readonly NodeState[],
  scriptOf: (path: string) => ScriptClass,
): void {
  // All are made before the first is replaced, so that a script that throws changes nothing.
  const made = states.flatMap((state) => {
    if (state.script === null) return [];
    const { node, script, name } = state;
    let fresh: SceneNode;
    try {
      fresh = new (scriptOf(script))();
      const [before, now] = [node, fresh].map((each) => engineClassOf(each.constructor));
      if (before !== now) throw new Error(`it extends ${now!.name} now, and not ${before!.name}. Start the game again`);
      takeFields(fresh, now!);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`${script} failed while "${name}" was made again: ${reason}`, { cause: error });
    }
    return [{ state, fresh, withNodes: carryOver(node, fresh) }];
  });
  for (const { state, fresh } of made) {
    // The new code starts again what it needs, so two of each would play or listen.
    state.endOwned();
    replaceInstance(state, fresh);
    state.version += 1;
    if (state.body !== null) (state.body as { owner: Node2D }).owner = fresh as Node2D;
  }
  // Now that all new ones are there, those that held an old one get the new one.
  for (const { fresh, withNodes } of made) for (const [key, value] of Object.entries(withNodes)) give(fresh as unknown as Fields, key, renew(value));
  for (const { node } of states) {
    const fields = node as unknown as Fields;
    for (const key of Object.keys(node)) if (!KEPT.has(key)) give(fields, key, renew(fields[key]));
  }
}
