import type { Vec2 } from '../math.ts';
import type { MoverDef, Mover as WorldMover } from '../physics/types.ts';
import type { Affine } from './affine.ts';
import { arrayOf, notNegative, object, optional, type Place, positive, text } from './files/check.ts';
import type { Node2D } from './node.ts';
import type { NodeState } from './node-state.ts';
import type { NodeContext, PartHooks } from './parts.ts';
import type { SceneTree } from './scene-tree.ts';

export type { MoverDef } from '../physics/types.ts';

export const checkMover = object<MoverDef>({
  radius: optional(positive),
  height: optional(positive),
  maxSlope: optional(notNegative),
  snap: optional(notNegative),
  collidesWith: optional(arrayOf(text)),
});

const AIR: Readonly<Vec2> = Object.freeze({ x: 0, y: 0 });

/**
 * Moves a character that goes exactly where the script says and is only stopped by walls, slopes
 * and ground. If the node also has a body, it is never in its way.
 */
export class Mover implements PartHooks {
  readonly #owner: NodeState;
  readonly #def: MoverDef;
  #mover: WorldMover<Node2D> | null = null;
  /** A node can go to another scene, which has another world. */
  #tree: SceneTree | null = null;
  /** Where the node was before the last move and after it, to draw it in between. */
  readonly #before = { x: 0, y: 0 };
  readonly #after = { x: 0, y: 0 };
  #hasMoved = false;

  constructor(owner: NodeState, def: MoverDef) {
    this.#owner = owner;
    this.#def = def;
  }

  #inWorld(): WorldMover<Node2D> {
    const { tree, name } = this.#owner;
    if (this.#mover !== null && this.#tree === tree) return this.#mover;
    if (tree === null) throw new Error(`"${name}" isn't in a scene yet, so it can't move with its mover`);
    this.#tree = tree;
    return (this.#mover = tree.world.createMover(this.#def));
  }

  step(): void {
    if (!this.#hasMoved) Object.assign(this.#before, this.#after);
    this.#hasMoved = false;
  }

  /**
   * Where to draw the node between two steps, in the world, or null if something else moved it
   * after its mover did.
   */
  drawnAt(alpha: number, { tx, ty }: Readonly<Affine>): Vec2 | null {
    const { x, y } = this.#after;
    if (Math.abs(tx - x) > 1e-6 || Math.abs(ty - y) > 1e-6) return null;
    return { x: this.#before.x + (x - this.#before.x) * alpha, y: this.#before.y + (y - this.#before.y) * alpha };
  }

  /**
   * Moves by `velocity * dt` and slides along what is in the way. `velocity` is changed to what is
   * left of it, so it becomes 0 against a wall. Call it in `onFixedUpdate`.
   */
  move(velocity: Vec2, dt: number): void {
    const { node2D: node, body } = this.#owner;
    const position = node.worldPosition;
    if (!this.#hasMoved) Object.assign(this.#before, position);
    this.#hasMoved = true;
    this.#inWorld().move(position, velocity, dt, body);
    node.setWorldPosition(position.x, position.y);
    Object.assign(this.#after, node.worldPosition);
  }

  /** Whether it stood on something after the last move. */
  get grounded(): boolean {
    return this.#mover?.grounded ?? false;
  }

  get onWall(): boolean {
    return this.#mover?.onWall ?? false;
  }

  get onCeiling(): boolean {
    return this.#mover?.onCeiling ?? false;
  }

  /** The node it stands on, or null. */
  get ground(): Node2D | null {
    return this.#mover?.ground ?? null;
  }

  /** Points straight out of the ground, or (0, 0) in the air. */
  get groundNormal(): Readonly<Vec2> {
    return this.#mover?.groundNormal ?? AIR;
  }

  /** Drops down through a one-way platform that it stands on. */
  dropThrough(): void {
    this.#mover?.dropThrough();
  }
}

export function makeMover(def: MoverDef, owner: NodeState, _at: Place, _context: NodeContext): Mover {
  return new Mover(owner, def);
}
