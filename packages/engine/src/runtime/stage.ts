import type { PhysicsWorld } from '../physics/types.ts';
import { physicsOf } from './physics.ts';
import type { View } from '../render/types.ts';
import { buildNode } from './build-node.ts';
import { Camera, lensOf } from './camera.ts';
import { DrawList } from './draw-list.ts';
import { parseColor, Place } from './files/check.ts';
import type { SceneFile } from './files/scene-file.ts';
import { LightingState } from './lighting.ts';
import type { LiveCamera } from './live-texture.ts';
import { type Node2D, type SceneNode, stateOf } from './node.ts';
import type { NodeState } from './node-state.ts';
import type { NodeContext } from './parts.ts';
import { Scene } from './scene.ts';
import { SceneTree } from './scene-tree.ts';
import type { ScriptErrors } from './script-errors.ts';
import { type Surroundings, viewOf } from './view.ts';

/** A scene that is running, with everything that belongs to it alone. */
export class Stage {
  readonly scene: Scene;
  readonly tree: SceneTree;
  readonly world: PhysicsWorld<Node2D>;
  readonly lighting = new LightingState();
  /** The nodes that the file has, with how many children each of them had. */
  readonly begun = new WeakMap<SceneNode, number>();
  readonly #context: NodeContext;
  readonly #file: SceneFile;
  /** For a scene without a camera. */
  readonly #still: Camera;
  readonly #lists: DrawList[] = [];
  /** For cameras that draw on a texture. */
  readonly #liveLists = new WeakMap<Camera, DrawList>();
  #alpha = 0;
  #views: View[] = [];
  #cameras: readonly Camera[] = [];
  #new: NodeState[] = [];

  constructor(
    file: SceneFile,
    path: string,
    data: unknown,
    world: PhysicsWorld<Node2D>,
    errors: ScriptErrors,
    context: NodeContext,
  ) {
    this.world = world;
    this.#context = context;
    this.#file = file;
    this.#still = new Camera(lensOf(context), null);
    this.#cameras = [this.#still];
    this.tree = new SceneTree(() => this.scene, world, errors);
    this.scene = new Scene({ name: file.name, path, data }, this.tree, physicsOf(world), context);
    if (file.lighting !== undefined) {
      this.lighting.enabled = true;
      this.lighting.ambient = parseColor(file.lighting.ambient);
    }
  }

  /** Makes the nodes. No script of theirs has run after it, apart from constructors. */
  prepare(): void {
    const { path } = this.scene;
    const at = new Place(path).key('nodes');
    const root = stateOf(this.tree.root);
    const { assets } = this.#context;
    const nodes = this.#file.nodes.map((def, index) => assets.expand(def, at.index(index)));
    // A node can show what the camera of a later one draws.
    assets.addLiveTextures(nodes);
    this.#new = nodes.map((def, index) => stateOf(buildNode(def, at.index(index), this.#context)));
    const note = ({ node, children }: NodeState): void => { this.begun.set(node, children.length); children.forEach(note); };
    this.#new.forEach(note);
    this.tree.prepare(root, this.#new);
  }

  /** Starts the nodes. */
  start(): void {
    const added = this.#new;
    this.#new = [];
    this.tree.wake(added);
    this.tree.removeDestroyed();
  }

  /** The camera that makes the picture. */
  get camera(): Camera {
    return this.tree.camera?.camera ?? this.#still;
  }

  /** The cameras of the last picture. The last one is on top. */
  get cameras(): readonly Camera[] {
    return this.#cameras;
  }

  get views(): readonly View[] {
    return this.#views;
  }

  /** Decides what the picture shows. `density` is how many pixels of the canvas make one of the game. */
  look(picture: number, dt: number, alpha: number, density: number): void {
    const main = this.camera;
    const others = this.tree.cameras.flatMap(({ camera }) =>
      camera !== null && camera.split && camera.texture === null && camera !== main ? [camera] : [],
    );
    this.#cameras = [main, ...others];
    this.#alpha = alpha;
    // All cameras move first, because each can move nodes that the others see.
    for (const camera of this.#cameras) camera.update(picture, dt, alpha);
    for (const { camera } of this.liveCameras) camera.update(picture, dt, alpha);
    this.#views = this.#cameras.map((camera, index) =>
      viewOf(camera, (this.#lists[index] ??= new DrawList()), this.#surroundings, alpha, density));
  }

  /** The cameras that draw on a texture. What `look` of each returns is as of the last picture. */
  get liveCameras(): readonly LiveCamera[] {
    return this.tree.cameras.flatMap(({ camera, isOn }) => {
      if (camera === null || camera.texture === null || !isOn) return [];
      let list = this.#liveLists.get(camera);
      if (list === undefined) this.#liveLists.set(camera, (list = new DrawList()));
      const shown = list;
      return [{ camera, look: () => viewOf(camera, shown, this.#surroundings, this.#alpha, 1) }];
    });
  }

  /**
   * Call after cameras have looked for their textures. The pointer looks for nodes where they were drawn last,
   * and what moves against the camera is at another place for each of them.
   */
  putBack(): void {
    if (!this.tree.hasParallax || this.tree.touchable.length === 0) return;
    for (const camera of this.#cameras) viewOf(camera, new DrawList(), this.#surroundings, this.#alpha, 1);
  }

  get #surroundings(): Surroundings {
    const { lighting, tree } = this;
    const context = this.#context;
    return { root: stateOf(tree.root), lighting, lit: tree.lit, softDot: () => context.assets.softDot, context };
  }

  close(): void {
    this.tree.close();
    this.world.destroy();
  }
}
