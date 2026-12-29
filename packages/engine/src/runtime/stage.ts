import type { PhysicsWorld } from '../physics/types.ts';
import { physicsOf } from './physics.ts';
import type { View } from '../render/types.ts';
import { buildNode } from './build-node.ts';
import { Camera, lensOf } from './camera.ts';
import { DrawList, type Eye } from './draw-list.ts';
import { parseColor, Place } from './files/check.ts';
import type { SceneFile } from './files/scene-file.ts';
import type { LayerState } from './graphics.ts';
import { collectLight, LightingState } from './lighting.ts';
import { type Node2D, stateOf } from './node.ts';
import type { NodeState } from './node-state.ts';
import type { NodeContext } from './parts.ts';
import { Scene } from './scene.ts';
import { SceneTree } from './scene-tree.ts';
import type { ScriptErrors } from './script-errors.ts';

/** A scene that is running, with everything that belongs to it alone. */
export class Stage {
  readonly scene: Scene;
  readonly tree: SceneTree;
  readonly world: PhysicsWorld<Node2D>;
  readonly lighting = new LightingState();
  readonly #context: NodeContext;
  readonly #file: SceneFile;
  /** For a scene without a camera. */
  readonly #still: Camera;
  readonly #lists: DrawList[] = [];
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
    this.#new = this.#file.nodes.map((def, index) => stateOf(buildNode(def, at.index(index), this.#context)));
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
      camera !== null && camera.split && camera !== main ? [camera] : [],
    );
    this.#cameras = [main, ...others];
    // All cameras move first, because each can move nodes that the others see.
    for (const camera of this.#cameras) camera.update(picture, dt, alpha);
    this.#views = this.#cameras.map((camera, index) => {
      const list = (this.#lists[index] ??= new DrawList());
      list.collect(stateOf(this.tree.root), alpha, this.#eyeOf(camera, density));
      return {
        camera: camera.lookAt,
        items: list.items,
        light: collectLight(this.lighting, this.tree.lit, list.eye, () => this.#context.assets.softDot),
        viewport: camera.viewport,
        effects: camera.effects.active,
        cover: camera.cover,
      };
    });
  }

  #eyeOf(camera: Camera, density: number): Eye {
    const { x, y, width, height } = camera.lookAt;
    const { layers } = this.#context;
    const shown = camera.layers?.map((name) => layers.get(name)).filter((layer) => layer !== undefined);
    return {
      ...{ x, y, width, height },
      sharpness: camera.pixelsPerMeter * density,
      layers: shown === undefined ? null : new Set<LayerState>(shown),
    };
  }

  close(): void {
    this.tree.close();
    this.world.destroy();
  }
}
