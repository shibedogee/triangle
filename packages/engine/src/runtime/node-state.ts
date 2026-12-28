import type { Body, BodyDef } from '../physics/types.ts';
import { type Affine, createAffine, type Placement } from './affine.ts';
import type { Camera } from './camera.ts';
import type { Node2D } from './node.ts';
import type { SceneTree } from './scene-tree.ts';
import type { Sprite } from './sprite.ts';

/** The last pose taken from or given to a node's body, and the parent it was worked out for. */
export interface SeenPose extends Placement {
  readonly parent: Affine;
}

/**
 * What the engine keeps for a node. It is apart from `Node2D` so that the class that scripts
 * extend shows only what scripts may use, and a script's own fields can't clash with it.
 */
export class NodeState implements Placement {
  readonly node: Node2D;
  name: string;
  readonly tags = new Set<string>();

  parent: NodeState | null = null;
  readonly children: NodeState[] = [];
  /** Null until the node is in a scene. It stays set after the node is destroyed. */
  tree: SceneTree | null = null;
  /** True from the call to `destroy()` on, also for the nodes below the destroyed one. */
  destroyed = false;
  /** True between the calls of `onReady` and `onDestroy`. */
  ready = false;

  /** Position, rotation and scale inside the parent. See transform.ts for how bodies change it. */
  x = 0;
  y = 0;
  rotation = 0;
  scaleX = 1;
  scaleY = 1;
  /** Up to date only right after `worldMatrix(state)`. */
  readonly world = createAffine();
  /** Where the node was last drawn, with moving bodies between two steps. */
  readonly drawn = createAffine();

  z = 0;
  /** The z of the node's layer. It replaces the z that comes from the parent. */
  layerZ: number | null = null;
  visible = true;
  sprite: Sprite | null = null;

  /** The body that the node gets when it enters a scene. */
  bodyDef: BodyDef | null = null;
  body: Body<Node2D> | null = null;
  readonly seen: SeenPose = { x: 0, y: 0, rotation: 0, parent: createAffine() };

  camera: Camera | null = null;
  /** The name or path in `camera.follow` of the scene file, until the node enters a scene. */
  cameraFollow: string | null = null;

  /** The path of the node's script, for error messages. */
  script: string | null = null;
  /** Where the node was described, such as `scenes/level.scene: nodes[2]`, for error messages. */
  origin: string | null = null;

  constructor(node: Node2D, name: string) {
    this.node = node;
    this.name = name;
  }
}
