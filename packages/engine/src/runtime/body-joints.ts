/** The joints that scenes have at the bodies of their nodes. */
import type { Vec2 } from '../math.ts';
import type { Joint, JointDef, PhysicsWorld, Pose } from '../physics/types.ts';
import type { BodyJointDef } from './files/body-file.ts';
import { Place } from './files/check.ts';
import { findNear, Node2D, stateOf } from './node.ts';
import type { NodeState } from './node-state.ts';

/** The node that a joint names. Throws an error that says where, if it isn't there or has no body. */
export function findHeld(state: NodeState, name: string, at: Place): NodeState {
  const node = findNear(state, name) ?? at.fail(`names the node "${name}", which isn't in the scene`, undefined, { kind: 'node', name, known: [] });
  if (!(node instanceof Node2D) || stateOf(node).bodyDef === null) at.fail(`names the node "${name}", which has no body`, undefined, { kind: 'node', name, known: [] });
  return stateOf(node);
}

/** Where the joints of a node's body are described. */
export function placeOfJoints(state: NodeState): Place {
  return (state.origin === null ? new Place(`"${state.name}"`) : Place.parse(state.origin)).key('body').key('joints');
}

/**
 * Makes the joints of a node's body. Those of all nodes that came with it have to be there, still where
 * they start.
 */
export function makeJoints(world: Pick<PhysicsWorld<Node2D>, 'join'>, state: NodeState): Joint<Node2D>[] {
  const { body, bodyDef } = state;
  if (body === null || bodyDef?.joints === undefined) return [];
  const places = placeOfJoints(state);
  const start = { x: body.position.x, y: body.position.y, rotation: body.rotation };
  return bodyDef.joints.map((def, index) => {
    const at = places.index(index);
    const held = def.b === undefined ? null : findHeld(state, def.b, at.key('b'));
    try {
      return world.join({ ...inWorld(def, start), a: body, b: held?.body ?? null } as JointDef<NonNullable<NodeState['body']>>);
    } catch (error) {
      return at.fail(`can't be made: ${error instanceof Error ? error.message : String(error)}`, error);
    }
  });
}

/** What is said from where the node starts, as the physics world wants it. */
function inWorld(def: BodyJointDef, start: Pose): object {
  if (def.kind === 'mouse') return { ...def, target: placeFrom(start, def.target ?? [0, 0]) };
  return def.b === undefined && def.anchorB !== undefined ? { ...def, anchorB: placeFrom(start, def.anchorB) } : def;
}

function placeFrom({ x, y, rotation }: Pose, [dx, dy]: readonly [number, number]): Vec2 {
  const [cos, sin] = [Math.cos(rotation), Math.sin(rotation)];
  return { x: x + dx * cos - dy * sin, y: y + dx * sin + dy * cos };
}
