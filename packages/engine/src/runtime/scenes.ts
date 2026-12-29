import type { PhysicsWorld } from '../physics/types.ts';
import { type Node2D, type SceneNode, stateOf } from './node.ts';
import type { NodeContext } from './parts.ts';
import { activeNode, current } from './running.ts';
import type { Scene } from './scene.ts';
import type { ScriptErrors } from './script-errors.ts';
import { Signal, type Unsubscribe } from './signal.ts';
import { Stage } from './stage.ts';
import { Curtain, type Transition } from './transitions.ts';

/** How to load a scene. */
export interface LoadSceneOptions {
  /** A kind of transition or one with settings. Default `none`. */
  readonly transition?: Transition | Transition['kind'];
  /** Anything that the new scene needs to know. It reads `this.scene.data`. */
  readonly data?: unknown;
  /** Nodes to take along into the new scene, with their fields and the nodes below them. */
  readonly keep?: readonly SceneNode[];
}

/** What the game does for the scenes. */
export interface SceneHost {
  /** False once the game has ended. */
  isAlive(): boolean;
  /** Whether frames are being made, without which a transition never ends. */
  isMoving(): boolean;
  createWorld(): Promise<PhysicsWorld<Node2D>>;
  /** Runs something that calls scripts, and only between two frames. */
  undisturbed(run: () => void): void;
  /** Called between the end of the old first scene and the start of the new one. */
  restarted(): void;
}

/** The scenes of a running game: one, and those that are laid on top of it. */
export class SceneStack {
  readonly context: NodeContext;
  readonly curtain = new Curtain();
  readonly changed = new Signal<Scene>();
  readonly #host: SceneHost;
  readonly #errors: ScriptErrors;
  readonly #first: string;
  #main!: Stage;
  #overlays: readonly Stage[] = [];
  /** Changes happen one after the other. */
  #last: Promise<unknown> = Promise.resolve();
  #restarting: Promise<void> | null = null;

  constructor(first: string, context: NodeContext, errors: ScriptErrors, host: SceneHost) {
    this.#first = first;
    this.context = context;
    this.#errors = errors;
    this.#host = host;
  }

  get main(): Stage {
    return this.#main;
  }

  get current(): Scene {
    return this.#main.scene;
  }

  /** The lowest first. */
  get stages(): readonly Stage[] {
    return this.#overlays.length === 0 ? [this.#main] : [this.#main, ...this.#overlays];
  }

  #create(path: string, data: unknown, world: PhysicsWorld<Node2D>): Stage {
    return new Stage(this.context.assets.scene(path), path, data, world, this.#errors, this.context);
  }

  /** Opens the first scene, whose files are loaded. */
  begin(world: PhysicsWorld<Node2D>): void {
    this.#main = this.#create(this.#first, undefined, world);
    this.#host.undisturbed(() => {
      this.#main.prepare();
      this.#main.start();
    });
  }

  load(path: string, options: LoadSceneOptions = {}): Promise<Scene> {
    return this.#enqueue(() => this.#change(path, options, () => {}));
  }

  /** Starts over with the first scene. Until it can, the present one goes on. */
  restart(): Promise<void> {
    this.#restarting ??= this.#enqueue(() =>
      this.#change(this.#first, {}, () => this.#host.restarted()),
    )
      .then(
        () => {},
        (error: unknown) => {
          // The page may have ended the game meanwhile, and then nobody waits for this.
          if (this.#host.isAlive()) throw error;
        },
      )
      .finally(() => {
        this.#restarting = null;
      });
    return this.#restarting;
  }

  #enqueue<T>(change: () => Promise<T>): Promise<T> {
    const result = this.#last.then(change);
    this.#last = result.catch(() => {});
    return result;
  }

  async #prepareWorld(path: string): Promise<PhysicsWorld<Node2D>> {
    await this.context.assets.loadScene(path);
    this.#assertAlive();
    const world = await this.#host.createWorld();
    if (this.#host.isAlive()) return world;
    world.destroy();
    return this.#assertAlive() as never;
  }

  #assertAlive(): void {
    if (!this.#host.isAlive()) throw new Error('The game has ended');
  }

  async #change(
    name: string,
    { transition = 'none', data, keep = [] }: LoadSceneOptions,
    between: () => void,
  ): Promise<Scene> {
    const { assets } = this.context;
    const path = assets.resolve(name);
    const wanted = typeof transition === 'string' ? { kind: transition } : transition;
    const [world] = await Promise.all([
      this.#prepareWorld(path),
      wanted.mask === undefined ? undefined : assets.load([wanted.mask]),
    ]);
    try {
      if (this.#host.isMoving()) {
        await this.curtain.close(wanted, wanted.mask === undefined ? null : assets.texture(wanted.mask));
      }
      this.#assertAlive();
      const next = this.#create(path, data, world);
      this.#host.undisturbed(() => this.#swap(next, keep, between));
      this.#assertAlive();
      return next.scene;
    } catch (error) {
      if (this.#main.world !== world) world.destroy();
      throw error;
    } finally {
      void this.curtain.open();
    }
  }

  #swap(next: Stage, keep: readonly SceneNode[], between: () => void): void {
    const old = this.#main;
    const kept = keep.map((node) => stateOf(node));
    for (const { tree, destroyed, name } of kept) {
      if (destroyed || tree !== old.tree) throw new Error(`Can't keep "${name}": it isn't in the scene`);
    }
    // A node that is below another one comes along with it.
    const top = kept.filter((state) => {
      for (let above = state.parent; above !== null; above = above.parent) {
        if (kept.includes(above)) return false;
      }
      return true;
    });
    old.tree.removeDestroyed();
    old.tree.release(top);
    next.tree.adopt(top);
    try {
      next.prepare();
    } catch (error) {
      next.tree.release(top);
      old.tree.adopt(top);
      throw error;
    }
    for (const stage of [...this.#overlays, old]) stage.close();
    if (!this.#host.isAlive()) {
      next.close();
      return;
    }
    this.#overlays = [];
    this.#main = next;
    between();
    next.start();
    this.changed.emit(next.scene);
  }

  open(name: string, { data }: Pick<LoadSceneOptions, 'data'> = {}): Promise<Scene> {
    return this.#enqueue(async () => {
      const path = this.context.assets.resolve(name);
      const world = await this.#prepareWorld(path);
      const stage = this.#create(path, data, world);
      this.#host.undisturbed(() => {
        try {
          stage.prepare();
        } catch (error) {
          stage.close();
          throw error;
        }
        this.#overlays = [...this.#overlays, stage];
        stage.start();
      });
      return stage.scene;
    });
  }

  close(scene: Scene): void {
    if (scene === this.current) {
      throw new Error('Only a scene that was laid on top can be closed. Use Scenes.load to go to another one');
    }
    const stage = this.#overlays.find((each) => each.scene === scene);
    if (stage === undefined) return;
    this.#overlays = this.#overlays.filter((each) => each !== stage);
    // Its own scripts may be the ones that ask for it, so it ends after their hooks.
    void Promise.resolve().then(() => {
      if (this.#host.isAlive()) this.#host.undisturbed(() => stage.close());
    });
  }

  end(): void {
    for (const stage of [...this.#overlays, this.#main]) stage.close();
  }
}

const scenes = (): SceneStack => current('Scenes').scenes;

/** Goes from scene to scene. */
export const Scenes = Object.freeze({
  /** The scene that is running, without those laid on top of it. */
  get current(): Scene {
    return scenes().current;
  },
  /**
   * Loads a scene and then puts it in place of the present one. The present one goes on until the
   * new one is loaded, and stays if that fails.
   */
  load: (path: string, options?: LoadSceneOptions): Promise<Scene> => scenes().load(path, options),
  /** Starts the present scene again from its file. */
  reload: (options?: LoadSceneOptions): Promise<Scene> => {
    const { path, data } = scenes().current;
    return scenes().load(path, { data, ...options });
  },
  /** Lays a scene on top, such as a menu. The one below goes on, unless the game is paused. */
  open: (path: string, options?: Pick<LoadSceneOptions, 'data'>): Promise<Scene> =>
    scenes().open(path, options),
  /** Takes away a scene that was laid on top. */
  close: (scene: Scene): void => scenes().close(scene),
  /** Loads a scene's files, so that `load` is quick later. `onProgress` is given 0 to 1. */
  preload: (path: string, onProgress?: (progress: number) => void): Promise<void> =>
    scenes().context.assets.loadScene(path, onProgress),
  /** Called when a scene has taken the place of another and its nodes are ready. */
  onChange: (listener: (scene: Scene) => void): Unsubscribe => scenes().changed.on(listener),
});

/** The scene of the script that runs now, or else the main one. */
export function sceneOfCaller(): Scene {
  return activeNode()?.tree?.scene ?? scenes().current;
}
