import type { AssetPath, LayerName, ProjectNodes, TagName } from './names.js';
import type { Color, Ease, Point } from './math.js';
import type { ComponentDefs, ComponentName, Node2D, NodeFilter, SceneNode } from './node.js';
import type { PhysicsWorld } from './physics.js';
import type { UiSettings, UiType } from './ui.js';
import type { Unsubscribe } from './events.js';

/** The script of a node in a scene file. */
export interface ScriptDef {
  /** Path of the script: `.ts`, `.js`, `.coffee` or `.dart`. */
  readonly file: AssetPath;
  /** Values for the fields that the script exposes. */
  readonly props?: Readonly<Record<string, unknown>>;
}

/** What a node is: something in the world, or an element of the user interface. */
export type NodeType = 'Node2D' | UiType;

/**
 * One node with the nodes below it, as scene and prefab files describe it. `type` says what it is and
 * what else can be said about it: a node in the world has parts such as `sprite`, and an element of the
 * user interface has settings such as `width`, and of the parts only a `timeline`.
 */
export interface NodeDef extends Partial<Readonly<Omit<ComponentDefs, 'text'>>>, Omit<UiSettings, 'text'> {
  /** Default `Node2D`. */
  readonly type?: NodeType;
  /** The words of an element, or the part of a node in the world that shows text. */
  readonly text?: ComponentDefs['text'] | string;
  /** The node's name. */
  readonly name: string;
  /** The node's tags. */
  readonly tags?: readonly TagName[];
  /** Meters from the parent. Default [0, 0]. */
  readonly position?: readonly [x: number, y: number];
  /** Radians, clockwise on screen. Default 0. */
  readonly rotation?: number;
  /** Must be left out on a node with a body, because shapes are not scaled. */
  readonly scale?: readonly [x: number, y: number];
  /** Radians that it leans over. Must be left out on a node with a body too. Default 0. */
  readonly skew?: number;
  /** A layer of the project. The node's z starts at that of the layer, not of the parent. */
  readonly layer?: LayerName;
  /** The draw order: a whole number from -32768 to 32767. Others are rounded, and stop at these limits. Default 0. */
  readonly z?: number;
  /** Default true. */
  readonly visible?: boolean;
  /** Default 1. */
  readonly opacity?: number;
  /** Nothing else is drawn between the node and those below it, as for a character made of parts. */
  readonly drawsAsOne?: boolean;
  /** Default true. */
  readonly enabled?: boolean;
  /** Parts that the game leaves out, as if they weren't here. Their settings stay for another time. */
  readonly off?: readonly (ComponentName | 'script')[];
  /** Default false. */
  readonly runsWhenPaused?: boolean;
  /** Values for `SceneNode.properties`. Anything that JSON can hold. */
  readonly properties?: Readonly<Record<string, unknown>>;
  /** The node's script. */
  readonly script?: ScriptDef;
  /** Makes this node from a prefab. What else is given here replaces what the prefab says. */
  readonly prefab?: AssetPath;
  /** The nodes below. */
  readonly children?: readonly NodeDef[];
}

/** Where and how to put a new node. */
export interface SpawnOptions {
  /** The node to put it below. Default the top of the scene. */
  readonly parent?: SceneNode;
  /**
   * Meters from the parent, in place of the position that the prefab gives. Not for elements of the
   * user interface, which have `x` and `y`.
   */
  readonly position?: Point;
  /** Radians. */
  readonly rotation?: number;
  /** Replaces the name. */
  readonly name?: string;
  /** Replaces the layer. */
  readonly layer?: LayerName;
  /** Values for fields that the script exposes. */
  readonly props?: Readonly<Record<string, unknown>>;
}

/** A running scene. A node's own is `this.scene`. */
export interface Scene {
  /** The scene's name. */
  readonly name: string;
  /** The file it was loaded from. */
  readonly path: AssetPath;
  /** The node that all others are below. */
  readonly root: Node2D;
  /** The scene's physics world. `Physics` is the one of the scene that is running. */
  readonly physics: PhysicsWorld;
  /** What `Scenes.load` was given for this scene, or undefined. */
  readonly data: unknown;
  /** Finds a node by its name, or by its path from the top of the scene. See `SceneNode.find`. */
  find<Name extends keyof ProjectNodes>(name: Name | `${string}/${Name}`): ProjectNodes[Name] | null;
  /** The same, for all other nodes. */
  find<T extends SceneNode = Node2D>(nameOrPath: string): T | null;
  /** All nodes of the scene that fit, in the order of the scene tree. */
  findAll<T extends SceneNode = Node2D>(filter: NodeFilter<T>): T[];
  /**
   * Makes a node from a prefab or a description. Its `onReady` has run when this returns, and its
   * first `onUpdate` comes in the next frame.
   *
   *     this.scene.spawn('prefabs/Slime.prefab', { position: [19, 9] });
   *
   * Prefabs that the scene or an exposed field names are loaded with the scene. Load others with
   * `preload` first.
   */
  spawn<T extends SceneNode = Node2D>(what: AssetPath | NodeDef, options?: SpawnOptions): T;
  /** Loads everything that these prefabs and descriptions use. */
  preload(...what: readonly (AssetPath | NodeDef)[]): Promise<void>;
}

/** How one scene turns into the next. */
export interface Transition {
  /**
   * Default `fade`. `shape` closes and opens a circle or the picture in `mask`, and `pixelate`
   * makes the pixels larger and small again.
   */
  readonly kind?: 'none' | 'fade' | 'shape' | 'pixelate';
  /** The picture for `shape`. The black parts change first and the white ones last. */
  readonly mask?: AssetPath;
  /** Seconds for all of it. Default 0.5. */
  readonly duration?: number;
  /** The color in the middle of a fade. Default black. */
  readonly color?: Color;
  /** Default `linear`. */
  readonly ease?: Ease;
}

/** How to load a scene. */
export interface LoadSceneOptions {
  /** A kind of transition or one with settings. Default `none`. */
  readonly transition?: Transition | Transition['kind'];
  /** Anything that the new scene needs to know. It reads `this.scene.data`. */
  readonly data?: unknown;
  /** Nodes to take along into the new scene, with their fields and the nodes below them. */
  readonly keep?: readonly SceneNode[];
}

/** Goes from scene to scene. */
export declare const Scenes: {
  /** The scene that is running, without those laid on top of it. */
  readonly current: Scene;
  /**
   * Loads a scene and then puts it in place of the present one. The present one goes on until the
   * new one is loaded, and stays if that fails.
   */
  load(path: AssetPath, options?: LoadSceneOptions): Promise<Scene>;
  /** Starts the present scene again from its file. */
  reload(options?: LoadSceneOptions): Promise<Scene>;
  /** Lays a scene on top, such as a menu. The one below goes on, unless the game is paused. */
  open(path: AssetPath, options?: Pick<LoadSceneOptions, 'data'>): Promise<Scene>;
  /** Takes away a scene that was laid on top. */
  close(scene: Scene): void;
  /** Loads a scene's files, so that `load` is quick later. `onProgress` is given 0 to 1. */
  preload(path: AssetPath, onProgress?: (progress: number) => void): Promise<void>;
  /** Called when a scene has taken the place of another and its nodes are ready. */
  onChange(listener: (scene: Scene) => void): Unsubscribe;
};

/** Settings of a `NodePool`. */
export interface NodePoolOptions {
  /** How many to make at once, before they are needed. Default 0. */
  readonly size?: number;
  /** The most that exist at a time. Default no limit. */
  readonly max?: number;
}

/**
 * Uses the same nodes again instead of making new ones, for things that come and go quickly, such
 * as bullets. `destroy()` on such a node gives it back to the pool.
 *
 * Scripts don't have to know: `onReady` runs each time a node is taken and `onDestroy` each time
 * it is given back. Exposed fields start with their first values again. Other fields keep what
 * they had, so set those in `onReady`.
 */
export declare class NodePool<T extends SceneNode = Node2D> {
  /** Makes a pool for the present scene. It ends with the scene. */
  constructor(what: AssetPath | NodeDef, options?: NodePoolOptions);
  /** A node from the pool, or null if `max` of them are in use. */
  take(options?: SpawnOptions): T | null;
  /** How many are in use. */
  readonly used: number;
  /** How many are waiting. */
  readonly free: number;
}
