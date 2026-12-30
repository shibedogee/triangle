/** The bodies of a scene that is being edited, in a world of their own. Physics is all that runs: scripts, animations and time stay off. */
import type { Rect, Vec2 } from '../math.ts';
import type { Body, Joint, PhysicsStats, PhysicsWorld, Shape } from '../physics/types.ts';
import { type Affine, angleToWorld, apply } from './affine.ts';
import { makeJoints } from './body-joints.ts';
import type { Node2D } from './node.ts';
import type { NodeState } from './node-state.ts';
import { type TouchPoint, touchPoints } from './touch-points.ts';
import { adoptBody, parentMatrix, syncBody, worldMatrix } from './transform.ts';

/** The game makes as many steps a second. */
export const STEP = 1 / 60;

export interface PreviewStats extends Readonly<PhysicsStats> {
  readonly joints: number;
  /** Groups of moving bodies that touch each other or are joined, which are worked out together. */
  readonly islands: number;
}

/** Two shapes that touch. */
export interface Touch {
  readonly one: NodeState;
  readonly other: NodeState;
  /** The normals go from the other body into the first one. */
  readonly points: readonly TouchPoint[];
}

/** A body as it is now. */
export interface ShownBody {
  readonly state: NodeState;
  readonly type: Body<Node2D>['type'];
  readonly awake: boolean;
  /** Kilograms. */
  readonly mass: number;
  readonly centerOfMass: Readonly<Vec2>;
  /** The upright rectangle around it. */
  readonly bounds: Rect;
  /** Lines around its shapes, in the world. */
  readonly outlines: readonly { readonly points: readonly Vec2[]; readonly trigger: boolean; readonly kind: Shape<Node2D>['kind'] }[];
  readonly joints: readonly Joint<Node2D>[];
}

/** Where a node was put and how it moved, to go on from there. */
interface Kept {
  readonly start: Readonly<Record<'x' | 'y' | 'rotation', number>>;
  readonly pose: Readonly<Record<'x' | 'y' | 'rotation', number>>;
  readonly velocity: Readonly<Vec2>;
  readonly angularVelocity: number;
}

interface Pair {
  readonly one: NodeState;
  readonly other: NodeState;
  readonly shapes: readonly [number, number];
  /** Out of the first body. */
  readonly normal: Readonly<Vec2>;
}

const startOf = ({ x, y, rotation }: NodeState): Kept['start'] => ({ x, y, rotation });

export class BodyPreview {
  readonly #world: PhysicsWorld<Node2D>;
  readonly #states: NodeState[] = [];
  /** Their place in the list. */
  readonly #numbers = new Map<Body<Node2D>, number>();
  readonly #starts = new Map<NodeState, Kept['start']>();
  /** Shapes that touch, without triggers. */
  readonly #pairs = new Map<string, Pair>();

  /**
   * `states` are all nodes, parents before their children. What can't be made goes to `onProblem`, and the rest
   * runs without it.
   */
  constructor(world: PhysicsWorld<Node2D>, states: readonly NodeState[], onProblem: (state: NodeState, error: unknown) => void) {
    this.#world = world;
    for (const state of states) {
      if (state.bodyDef === null) continue;
      this.#starts.set(state, startOf(state));
      try {
        this.#make(state);
      } catch (error) {
        state.body?.destroy();
        state.body = null;
        onProblem(state, error);
      }
    }
    for (const state of this.#states) {
      try {
        makeJoints(world, state);
      } catch (error) {
        onProblem(state, error);
      }
    }
  }

  #make(state: NodeState): void {
    const { tx: x, ty: y } = worldMatrix(state);
    const body = this.#world.createBody(state.bodyDef!, state.node2D, { x, y, rotation: angleToWorld(parentMatrix(state), state.rotation) });
    adoptBody(state, body);
    state.tilemap?.collideAnew();
    if (!isEnabled(state)) body.enabled = false;
    const own = this.#states.push(state) - 1;
    this.#numbers.set(body, own);
    const nameOf = (other: number, shape: number, otherShape: number): string => (own < other ? `${own} ${shape} ${other} ${otherShape}` : `${other} ${otherShape} ${own} ${shape}`);
    body.onContact((_owner, { otherBody, shape, otherShape, normal, isTrigger }) => {
      const other = this.#numbers.get(otherBody)!;
      if (isTrigger || other < own) return;
      this.#pairs.set(nameOf(other, shape, otherShape), { one: state, other: this.#states[other]!, shapes: [shape, otherShape], normal });
    });
    body.onContactEnd((_owner, { otherBody, shape, otherShape }) => {
      this.#pairs.delete(nameOf(this.#numbers.get(otherBody)!, shape, otherShape));
    });
  }

  step(): void {
    this.#world.step(STEP);
    for (const state of this.#states) syncBody(state);
  }

  get stats(): PreviewStats {
    const joints = new Set(this.#states.flatMap(({ body }) => body?.joints ?? []));
    return { ...this.#world.stats, joints: joints.size, islands: this.#countIslands(joints) };
  }

  #countIslands(joints: ReadonlySet<Joint<Node2D>>): number {
    const above = new Map<Body<Node2D>, Body<Node2D>>();
    for (const { body } of this.#states) if (body !== null && body.alive && body.enabled && body.type === 'dynamic') above.set(body, body);
    const topOf = (body: Body<Node2D>): Body<Node2D> => { let top = body; while (above.get(top) !== top) top = above.get(top)!; return top; };
    const link = (one: Body<Node2D> | null | undefined, other: Body<Node2D> | null | undefined): void => {
      if (one && other && above.has(one) && above.has(other)) above.set(topOf(one), topOf(other));
    };
    for (const { one, other } of this.#pairs.values()) link(one.body, other.body);
    for (const { a, b } of joints) link(a.body, b?.body);
    return [...above].filter(([body, top]) => body === top).length;
  }

  get touches(): readonly Touch[] {
    return [...this.#pairs.values()].flatMap(({ one, other, shapes, normal }) => {
      const [first, second] = [one.body?.shapes[shapes[0]], other.body?.shapes[shapes[1]]];
      if (first === undefined || second === undefined) return [];
      const points = touchPoints(inWorld(one, first), inWorld(other, second), { x: -normal.x, y: -normal.y });
      return points.length === 0 ? [] : [{ one, other, points }];
    });
  }

  get bodies(): readonly ShownBody[] {
    return this.#states.flatMap((state): ShownBody[] => {
      const { body } = state;
      if (body === null) return [];
      const outlines = body.shapes.map((shape) => ({ points: inWorld(state, shape), trigger: shape.trigger, kind: shape.kind }));
      return [{ state, type: body.type, awake: body.awake, mass: body.mass, centerOfMass: body.centerOfMass, bounds: body.bounds, outlines, joints: body.joints.filter(({ a }) => a === state.node) }];
    });
  }

  /** Where the bodies are, by the names that `nameOf` gives them. */
  keep(nameOf: (state: NodeState) => string | undefined): Map<string, Kept> {
    const kept = new Map<string, Kept>();
    for (const state of this.#states) {
      const { body } = state;
      const name = nameOf(state);
      if (body === null || name === undefined) continue;
      kept.set(name, { start: this.#starts.get(state)!, pose: { x: body.position.x, y: body.position.y, rotation: body.rotation }, velocity: { x: body.velocity.x, y: body.velocity.y }, angularVelocity: body.angularVelocity });
    }
    return kept;
  }

  /** Goes on from there with all bodies whose node still starts at the same place. */
  goOn(kept: ReadonlyMap<string, Kept>, nameOf: (state: NodeState) => string | undefined): void {
    for (const state of this.#states) {
      const { body } = state;
      const before = kept.get(nameOf(state) ?? '');
      if (body === null || before === undefined || body.type === 'static') continue;
      const start = this.#starts.get(state)!;
      if (start.x !== before.start.x || start.y !== before.start.y || start.rotation !== before.start.rotation) continue;
      body.teleport(before.pose.x, before.pose.y, before.pose.rotation);
      Object.assign(body.velocity, before.velocity);
      body.angularVelocity = before.angularVelocity;
    }
    for (const state of this.#states) syncBody(state);
  }

  /** Puts all nodes back to where they start, without bodies. */
  end(): void {
    this.#world.destroy();
    for (const state of this.#starts.keys()) state.body = null;
    for (const [state, start] of this.#starts) Object.assign(state, start);
  }
}

export type KeptBodies = ReturnType<BodyPreview['keep']>;

const isEnabled = (state: NodeState | null): boolean => state === null || (state.enabled && isEnabled(state.parent));

function inWorld(state: NodeState, shape: Shape<Node2D>): readonly Vec2[] {
  const { position: { x, y }, rotation } = state.body!;
  const [cos, sin] = [Math.cos(rotation), Math.sin(rotation)];
  const at: Affine = { a: cos, b: sin, c: -sin, d: cos, tx: x, ty: y };
  return shape.outline.map((point) => apply(at, point.x, point.y));
}
