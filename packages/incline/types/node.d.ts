import type { Agent, AgentDef, NavMesh, NavMeshDef } from './navigation.js';
import type { AnimatorDef, Animator } from './animation.js';
import type { AudioEmitter, AudioEmitterDef } from './audio.js';
import type { Body, BodyDef, Mover, MoverDef } from './physics.js';
import type { Camera, CameraDef } from './camera.js';
import type { EffectList } from './effects.js';
import type { LayerName, ProjectNodes, TagName } from './names.js';
import type { LivePoint, Vec2 } from './math.js';
import type { Owned } from './events.js';
import type { Particles, ParticlesDef } from './particles.js';
import type { Follower, FollowerDef, Path, PathDef } from './path.js';
import type { Timeline, TimelineDef } from './timeline.js';
import type { PointerArea, PointerAreaDef } from './input.js';
import type { Scene } from './scene.js';
import type { Drawing, DrawingDef, Parallax, ParallaxDef, Sprite, SpriteDef, Text, TextDef, Trail, TrailDef } from './graphics.js';
import type { Light, LightDef, Occluder, OccluderDef } from './lighting.js';
import type { Tilemap, TilemapDef } from './tilemap.js';
import type { Timer } from './time.js';
import type { Tween, TweenOptions, TweenValues } from './tween.js';

/** The parts that a node in the world can have, by name. It has at most one of each. */
export interface Components {
  /** An image. */
  sprite: Sprite;
  /** Text in the world. */
  text: Text;
  /** Lines and shapes drawn by a script. */
  drawing: Drawing;
  /** Plays the sprite's animations. */
  animator: Animator;
  /** Plays animations that change properties of this node and of others. */
  timeline: Timeline;
  /** A physics body. */
  body: Body;
  /** Walks along the ground and walls without being pushed around by physics. */
  mover: Mover;
  /** Shows the world around the node. */
  camera: Camera;
  /** Plays a sound at the node. */
  audio: AudioEmitter;
  /** Sends out particles. */
  particles: Particles;
  /** A ribbon behind the moving node. */
  trail: Trail;
  /** A grid of tiles. */
  tilemap: Tilemap;
  /** Moves more slowly or faster than the world, to look farther away or nearer. */
  parallax: Parallax;
  /** Lights up the world around the node. */
  light: Light;
  /** Casts a shadow. */
  occluder: Occluder;
  /** A line that other nodes can follow. */
  path: Path;
  /** Goes along a path. */
  follower: Follower;
  /** Reacts to the mouse and to touch. */
  pointer: PointerArea;
  /** The area to walk in, for characters that find their way. */
  navmesh: NavMesh;
  /** Finds its way to a place. */
  agent: Agent;
}

/** What each part is made from, in scene files and in `addComponent`. */
export interface ComponentDefs {
  /** Makes a `Sprite`. */
  sprite: SpriteDef;
  /** Makes a `Text`. */
  text: TextDef;
  /** Makes a `Drawing`. */
  drawing: DrawingDef;
  /** Makes an `Animator`. */
  animator: AnimatorDef;
  /** Makes a `Timeline`. */
  timeline: TimelineDef;
  /** Makes a `Body`. */
  body: BodyDef;
  /** Makes a `Mover`. */
  mover: MoverDef;
  /** Makes a `Camera`. */
  camera: CameraDef;
  /** Makes an `AudioEmitter`. */
  audio: AudioEmitterDef;
  /** Makes `Particles`. */
  particles: ParticlesDef;
  /** Makes a `Trail`. */
  trail: TrailDef;
  /** Makes a `Tilemap`. */
  tilemap: TilemapDef;
  /** Makes a `Parallax`. */
  parallax: ParallaxDef;
  /** Makes a `Light`. */
  light: LightDef;
  /** Makes an `Occluder`. */
  occluder: OccluderDef;
  /** Makes a `Path`. */
  path: PathDef;
  /** Makes a `Follower`. */
  follower: FollowerDef;
  /** Makes a `PointerArea`. */
  pointer: PointerAreaDef;
  /** Makes a `NavMesh`. */
  navmesh: NavMeshDef;
  /** Makes an `Agent`. */
  agent: AgentDef;
}

/** The name of a part, such as `sprite` or `body`. */
export type ComponentName = keyof Components;

/** Which nodes `findAll` returns. A node has to fit everything that is given. */
export interface NodeFilter<T extends SceneNode = Node2D> {
  /** Has this tag. */
  readonly tag?: TagName;
  /** Has this part. */
  readonly component?: ComponentName;
  /** Has this script or one that extends it, or is of this class, such as `Button`. */
  readonly script?: abstract new (...args: never[]) => T;
}

/**
 * What everything in a scene has. There are two kinds of nodes: a `Node2D` is in the world, and the
 * elements of the user interface, such as `Button` and `Label`, are on the screen in front of it.
 * Scripts extend one of those, not this.
 *
 * A field in the class body can also set a property that every node has, such as `z = 5`. What the
 * scene says about the node replaces it. `position`, `scale` and the parts can't be fields.
 *
 * A script that throws doesn't stop the game: the error is reported and the other nodes go on.
 */
export declare abstract class SceneNode {
  /** Makes a node that isn't in the scene yet. `parent.add(node)` puts it there. */
  constructor(name?: string);

  // ---- Hooks: write a method with this name to use one ----

  /**
   * Called once, when all nodes of the scene exist. Nodes below this one come first. What the scene
   * uses is loaded by then, so `await Assets.load(…)` is only for files that a script picks itself.
   *
   * It can be `async`, as all hooks can, but the game doesn't wait for it: `onUpdate` begins with the
   * next frame, also while `onReady` still waits for something.
   */
  onReady(): void;
  /** Called before each picture. `dt` is the time since the last one, in seconds. */
  onUpdate(dt: number): void;
  /**
   * Called before each physics step. `dt` is always 1/60 s. It rests with physics while the game
   * is paused, also with `runsWhenPaused`.
   */
  onFixedUpdate(dt: number): void;
  /**
   * Called when the node is destroyed or its scene ends, if `onReady` was called. Nodes below
   * this one come first. The body and the parent can still be used here.
   */
  onDestroy(): void;
  /**
   * Called instead of `onReady` when the script was changed while the game plays in the editor.
   * Fields that the game has changed keep their values, except `#private` ones and those that hold
   * functions or objects of the old code. The listeners, timers and tweens of the old code have
   * ended, and so has what it gave to `own`. By default this calls `onReady`, which starts them
   * again.
   */
  onHotReload(): void;

  // ---- Who it is ----

  /** Doesn't have to be unique. It must not contain `/`. */
  name: string;
  /** Labels for finding and telling apart nodes. */
  readonly tags: Set<TagName>;
  /** Whether the node has this tag. */
  hasTag(tag: TagName): boolean;
  /**
   * Values that the scene file gives this node, such as the fields of an entity from LDtk. Scripts can
   * change them and add their own. A script that has fields of its own for the scene uses `expose`.
   */
  readonly properties: Record<string, any>;
  /** False from the call to `destroy()` on. */
  readonly alive: boolean;

  // ---- Where it is ----

  /** Radians, clockwise on screen, relative to the parent. */
  rotation: number;
  /** Scales the picture and the nodes below. The shapes of bodies keep their size. */
  readonly scale: LivePoint;
  /**
   * Leans the picture and the nodes below over: radians by which the y axis is turned further than
   * the x axis. A positive one moves the top to the right. The shapes of bodies stay as they are.
   */
  skew: number;
  // ---- How it is drawn ----

  /** A hidden node hides the nodes below it too. Scripts and bodies go on. */
  visible: boolean;
  /** Fades the node and everything below it as one picture. 0 is invisible, 1 is solid. */
  opacity: number;
  /**
   * Higher is drawn later. It is added to the z of the parent, or to that of the node's own layer.
   * At equal z, a node is drawn after its parent and its earlier siblings.
   *
   * It is always a whole number from -32768 to 32767. Others are rounded, and stop at these limits.
   */
  z: number;
  // ---- What it does ----

  /** False stops `onUpdate`, `onFixedUpdate`, timers and tweens here and below. It stays visible. */
  enabled: boolean;
  /** True lets this node and those below go on while the game is paused, as a pause menu must. */
  runsWhenPaused: boolean;
  /** Calls the function once, after this many seconds, unless the node is destroyed before. */
  after(seconds: number, callback: () => void): Timer;
  /** Calls the function every so many seconds, for as long as the node exists. */
  every(seconds: number, callback: () => void): Timer;
  /**
   * `await this.wait(2)` goes on after two seconds of play. If the node is destroyed before that,
   * the code after it never runs.
   */
  wait(seconds: number): Promise<void>;
  /** `await this.nextFrame()` goes on in the next frame. Ends with the node, as `wait` does. */
  nextFrame(): Promise<void>;
  /** Changes numbers smoothly: `this.tween(this.position, { x: 5 }, { duration: 0.3 })`. */
  tween<T extends object>(target: T, to: TweenValues<T>, options?: TweenOptions): Tween;
  /** The same for what every node has, such as `this.tween(this, { opacity: 0 })`. */
  tween(target: SceneNode, to: TweenValues<SceneNode>, options?: TweenOptions): Tween;
  /**
   * Ends something together with this node: a listener, a tween, a voice, another node.
   * `this.own(Events.on('coin', …))`. Returns what it was given.
   */
  own<T extends Owned>(thing: T): T;

  // ---- Other nodes ----

  /** The scene that the node is in. Throws in a constructor, where there is none yet. */
  readonly scene: Scene;
  /** The node above, or null at the top. */
  readonly parent: SceneNode | null;
  /** A copy of the list, so nodes can be added and destroyed while going through it. */
  readonly children: readonly SceneNode[];
  /**
   * Puts a node below this one, taking it from its present parent if it has one. Its position,
   * rotation, scale and skew stay the same numbers, now relative to this node. If this node is in a
   * scene and the other wasn't, its `onReady` runs before `add` returns.
   */
  add<T extends SceneNode>(child: T): T;
  /**
   * Finds a node below this one. A name is looked for on all levels, and the nodes below a node
   * come before its next sibling. A path such as `Door/Handle` starts at this node's children.
   *
   * The script editor knows by their names what the project's scenes have: elements of the user interface, and
   * nodes with a script. For others, TypeScript can be told what it finds: `this.find<Label>('Coins')`.
   */
  find<Name extends keyof ProjectNodes>(name: Name | `${string}/${Name}`): ProjectNodes[Name] | null;
  /** The same, for all other nodes. */
  find<T extends SceneNode = Node2D>(nameOrPath: string): T | null;
  /** All nodes below this one that fit, in the order of the scene tree. */
  findAll<T extends SceneNode = Node2D>(filter: NodeFilter<T>): T[];
  /**
   * Destroys the node, its body and all nodes below it. From now on `alive` is false, no more
   * `onUpdate` or `onFixedUpdate` is called on them, and `find` doesn't find them. They leave the
   * scene, with `onDestroy`, when all nodes have had their turn.
   */
  destroy(): void;

  // ---- Its parts ----

  /** Whether the node has this part. */
  has(component: ComponentName): boolean;
  /**
   * Gives the node a part, in place of the one of that kind that it has. An element of the user
   * interface can only have a `timeline`.
   */
  addComponent<K extends ComponentName>(component: K, def?: ComponentDefs[K]): Components[K];
  /** Takes a part away. Does nothing if the node doesn't have it. */
  removeComponent(component: ComponentName): void;

  /** Plays animations that change properties of this node and of others. */
  readonly timeline: Timeline;

  // ---- For the class itself ----

  /**
   * The fields that the inspector and scene files can set, as a list of names or as an object with
   * `ExposeOptions` for each. It does what the decorator `@expose` does, for languages without
   * decorators:
   *
   *     static exposed = ['speed', 'jumpForce'];              // TypeScript and JavaScript
   *     @exposed: { speed: { min: 0, max: 20 } }              # CoffeeScript, in the class body
   */
  static exposed?: readonly string[] | Readonly<Record<string, object>>;
}

/**
 * One thing in the world. A script's default export is a class that extends this one, or that of an
 * element of the user interface, such as `Button`, and the node in the scene is an instance of it.
 *
 * The parts of a node, such as `sprite` and `body`, are properties. Reading one that the node
 * doesn't have throws an error that names it. `has` checks first.
 */
export declare class Node2D extends SceneNode {
  // ---- Where it is ----

  /** Meters from the parent. Moving a node takes its body along at once, without colliding. */
  readonly position: LivePoint;
  /** Where the node is in the world, as a new point that doesn't follow the node. */
  readonly worldPosition: Vec2;
  /** The rotation in the world, in radians. */
  readonly worldRotation: number;
  /** Puts the node at a place in the world, whatever its parent is. */
  setWorldPosition(x: number, y: number): void;
  /** Turns the node so that its right side points to a place in the world. */
  lookAt(x: number, y: number): void;
  /** Changes a point in the world into one relative to this node. */
  toLocal(x: number, y: number): Vec2;
  /** Changes a point relative to this node into one in the world. */
  toWorld(x: number, y: number): Vec2;

  // ---- How it is drawn ----

  /** The drawing layer, or null to be on the one of the parent. */
  layer: LayerName | null;
  /**
   * Keeps the node and everything below it together, for a character that is made of parts: nothing
   * else is drawn between them. Among others, only the z and the place of this node count. The z of
   * those below puts them in order among themselves. Default false.
   */
  drawsAsOne: boolean;
  /** Changes how the node and everything below it look, such as a glow. The first runs first. */
  readonly effects: EffectList;
  /**
   * Draws this node and those below only where the picture of another node is. Effects come after
   * it, so a glow can go beyond the mask.
   */
  mask: Node2D | null;

  // ---- Other nodes ----

  /** The node above, or null at the top. */
  readonly parent: Node2D | null;
  /** A copy of the list, so nodes can be added and destroyed while going through it. */
  readonly children: readonly Node2D[];

  // ---- Its parts ----

  /** The node's image. */
  readonly sprite: Sprite;
  /** The node's text. */
  readonly text: Text;
  /** The lines and shapes that scripts draw at the node. */
  readonly drawing: Drawing;
  /** Plays the animations of the node's sprite. */
  readonly animator: Animator;
  /** The node's physics body. Bodies exist from `onReady` on. */
  readonly body: Body;
  /** Moves a character along the ground and walls. */
  readonly mover: Mover;
  /** The node's camera. */
  readonly camera: Camera;
  /** The sound at the node. For sounds without a place, use `Audio`. */
  readonly audio: AudioEmitter;
  /** The node's particles. */
  readonly particles: Particles;
  /** The ribbon behind the node. */
  readonly trail: Trail;
  /** The node's grid of tiles. */
  readonly tilemap: Tilemap;
  /** How the node moves against the camera. */
  readonly parallax: Parallax;
  /** The node's light. */
  readonly light: Light;
  /** What casts the node's shadow. */
  readonly occluder: Occluder;
  /** The line that others can follow. */
  readonly path: Path;
  /** Takes the node along a path. */
  readonly follower: Follower;
  /** Clicks, touches and drags on the node. */
  readonly pointer: PointerArea;
  /** The area to walk in, for characters that find their way. */
  readonly navmesh: NavMesh;
  /** Finds the node's way to a place. */
  readonly agent: Agent;
}
