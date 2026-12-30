/**
 * Shows a scene that is being edited. Nothing runs: there are no scripts and no time, and physics only as a
 * preview that the editor steps through.
 * What can't be shown is left out and listed as a problem, because a scene is often half done.
 */
import { Rect, Vec2 } from '../math.ts';
import type { PhysicsWorld } from '../physics/types.ts';
import { NameError } from '../errors.ts';
import type { CapturedPicture, DrawItem, Picture, Renderer, RendererBackend, View } from '../render/types.ts';
import { type Affine, apply, IDENTITY } from './affine.ts';
import type { PictureSize } from './aspect.ts';
import type { AnimatorDef } from './animator.ts';
import { Assets, type AssetSources } from './assets.ts';
import { findHeld, placeOfJoints } from './body-joints.ts';
import { BodyPreview, type KeptBodies, type PreviewStats, type ShownBody, type Touch } from './body-preview.ts';
import { pictureOf } from './bounds.ts';
import { placeNode } from './build-node.ts';
import { gridOf } from './camera.ts';
import { DisplayState, type Page } from './display.ts';
import { DrawList } from './draw-list.ts';
import { type DrawPlace, drawPlaceOf, isInFront } from './draw-order.ts';
import { FileError, parseColor, Place } from './files/check.ts';
import { kindOf, usesOf } from './files/files.ts';
import { type ProjectFile, readProject } from './files/project-file.ts';
import type { NodeDef } from './files/scene-file.ts';
import { findPicture } from './files/sheet-file.ts';
import { LayerState } from './graphics.ts';
import { InputState } from './input/input.ts';
import { collectLight, collectShades, type Edge, LightingState, shadesFor } from './lighting.ts';
import { checkCameraTexture, type LiveCamera, liveTexturesIn, planTextures } from './live-texture.ts';
import { type BakedMesh, NavMesh, type NavMeshDef } from './nav-mesh.ts';
import { detach, findNear, Node2D, stateOf } from './node.ts';
import type { NodeState } from './node-state.ts';
import { isOff, makePart, type NodeContext, type PartName, partsIn, setPart } from './parts.ts';
import type { SceneTree } from './scene-tree.ts';
import { type Area, findAreas } from './silhouette.ts';
import { shapesOf } from './solid-shapes.ts';
import type { Tilemap } from './tilemap.ts';
import { worldMatrix } from './transform.ts';
import { applySettings, type ElementState } from './ui/element.ts';
import { classOf } from './ui/elements.ts';
import { UiState } from './ui/interface.ts';
import { checkSetting, hasSetting, isUiType, UI_SETTINGS } from './ui/settings.ts';
import { type Surroundings, viewOf } from './view.ts';

/** A node as the editor keeps it. It is never changed: a change makes a new one with the same id. */
export interface ViewNode {
  readonly id: string;
  /** Without its children. */
  readonly def: NodeDef;
  readonly children: readonly ViewNode[];
}

/** Which part of the world the picture shows. */
export interface Outlook {
  /** The middle, in meters. */
  x: number;
  y: number;
  /** Pixels of the page for a meter. */
  scale: number;
}

/** Where the picture of a node is: a rectangle in meters around the node, and how that is placed. */
export interface NodeBox {
  readonly rect: Rect;
  readonly at: Readonly<Affine>;
}

export interface SceneViewSources extends Omit<AssetSources, 'loadScript' | 'loadSound' | 'fetch'> {
  /** Loads files of the project by their path. */
  readonly fetch: (path: string) => Promise<Response>;
}

/** What the editor shows and what it was made from. */
interface Shown {
  readonly state: NodeState;
  source: ViewNode;
  problems: Problems;
}

/** What is wrong with a node, by its part. */
type Problems = Map<string, Error>;

/** What an occluder can take its shape from. `points` are its own. */
export type Shade = 'points' | 'body' | 'tiles' | 'picture';

const BASE = 'https://project.invalid/';
/** What only says where a node is and how it is drawn. A change of these makes no part anew. */
const PLACING = new Set(['name', 'tags', 'position', 'rotation', 'scale', 'skew', 'layer', 'z', 'visible', 'opacity', 'drawsAsOne', 'enabled', 'runsWhenPaused', 'properties', 'script', 'children']);
/** What only a game can do. */
const NOT_SHOWN = new Set<PartName>(['body', 'mover', 'agent', 'audio', 'pointer', 'parallax', 'timeline', 'particles', 'trail']);

/** A description without its scripts, which the editor doesn't run. */
const strip = ({ def, children }: ViewNode): NodeDef => {
  const { script: _script, ...rest } = def;
  return { ...rest, children: children.map(strip) };
};

/** A body that the physics world refuses. */
class BodyError extends Error {
  constructor(cause: Error) {
    super(cause.message, { cause });
  }
}

const errorOf = (error: unknown): Error => (error instanceof Error ? error : new Error(String(error)));

const NO_PAGE: Page = {
  visible: true, fullscreen: false, setFullscreen: async () => false, orientation: 'landscape',
  safeArea: { left: 0, top: 0, right: 0, bottom: 0 }, measure() {}, touch: false, languages: [], reducedMotion: false,
  online: true, cursor: 'default', vibrate() {}, openUrl() {}, copyText: async () => false, openFile: async () => null, saveFile: async () => false,
  openField: () => { throw new Error('Nothing can be typed here'); },
  onChange: null, disconnect() {},
};

export class SceneView {
  readonly look: Outlook = { x: 0, y: 0, scale: 32 };
  /** Whether the lights of the scene are shown. */
  lights = true;
  /** What is behind everything, as `0xRRGGBB`. */
  background = 0x12141a;
  readonly #renderer: Renderer;
  readonly #sources: SceneViewSources;
  #assets!: Assets;
  #context!: NodeContext;
  #ui!: UiState;
  /** One object, which everything has that needs the size of the picture. */
  readonly #picture = { width: 1, height: 1 };
  readonly #root = stateOf(new Node2D('Root'));
  readonly #shown = new Map<string, Shown>();
  readonly #lighting = new LightingState();
  readonly #list = new DrawList();
  #nodes: readonly ViewNode[] = [];
  /** Files that could not be loaded, with the reason. They are tried again once they change. */
  readonly #failed = new Map<string, Error>();
  /** Whether baked navigation meshes are out of date, by the id of their node. Empty after each change. */
  readonly #staleMeshes = new Map<string, boolean>();
  #loading = 0;
  /** What is known of the textures that cameras draw on, to see when one gets another name or size. */
  #elements!: NodeContext;
  #liveKey = '';
  /** Makes the world of the physics preview. Null while there is none. */
  #createWorld: (() => PhysicsWorld<Node2D>) | null = null;
  #bodies: BodyPreview | null = null;
  /** How the bodies moved until the scene was changed. */
  #kept: KeptBodies | null = null;
  #steps = 0;
  /** What is behind that which cameras draw on textures, whatever color the editor has behind the scene. */
  #gameBackground = 0;
  readonly #liveLists: DrawList[] = [];

  constructor(renderer: Renderer, sources: SceneViewSources, project: ProjectFile) {
    this.#renderer = renderer;
    this.#sources = sources;
    this.useProject(project);
  }

  get backend(): RendererBackend {
    return this.#renderer.backend;
  }

  /** Call when the settings or the list of files have changed. All files are loaded again. */
  useProject(file: ProjectFile): void {
    const old = this.#assets as Assets | undefined;
    this.clear();
    old?.destroy();
    this.#liveKey = '';
    this.#failed.clear();
    const project = readProject(file);
    this.#gameBackground = project.display.background;
    this.picture = project.display;
    const { fetch, ...rest } = this.#sources;
    this.#assets = new Assets(
      {
        ...rest,
        fetch: (url) => fetch(decodeURIComponent(new URL(url).pathname.slice(1))),
        loadScript: async () => ({ default: class extends Node2D {} }),
        loadSound: async () => {},
      },
      this.#renderer,
      { baseUrl: BASE, filter: project.rendering.textureFilter, files: project.files, looksAtImages: true },
    );
    const layers = new Map([...project.layers].map(([name, { z, sortBy }]) => [name, new LayerState(name, z, sortBy)]));
    this.#context = { assets: this.#assets, project, picture: this.#picture, layers };
    const { font } = project.text;
    const canWrite = (): boolean => !['font', 'bitmapFont'].includes(kindOf(font)) || (!this.#failed.has(font) && this.#assets.hasAll(font));
    // Elements write their words when they are drawn, which can be before the project's font is there.
    this.#elements = { ...this.#context, project: { ...project, text: { get font() { return canWrite() ? font : 'sans-serif'; } } } };
    this.#ui = new UiState(new DisplayState(this.#picture, NO_PAGE), new InputState({}), project.rendering.snapToPixels);
  }

  /** How large the picture of the game is, in pixels: that of the project, or on a screen of another shape. */
  get picture(): PictureSize {
    return this.#picture;
  }

  set picture({ width, height }: PictureSize) {
    Object.assign(this.#picture, { width, height });
  }

  /** The layers that are left out here. Cameras that draw on textures still show them there. */
  hiddenLayers: ReadonlySet<string> = new Set();

  get layers(): ReadonlyMap<string, LayerState> {
    return this.#context.layers;
  }

  /** Forgets files that have changed, and everything that was made from them. */
  forget(paths: Iterable<string>): void {
    const changed = [...paths];
    this.clear();
    // A file can have failed because of another one that it uses.
    this.#failed.clear();
    this.#assets.release(changed);
  }

  clear(): void {
    this.#endBodies();
    for (const { state } of this.#shown.values()) detach(state);
    this.#shown.clear();
    for (const child of [...this.#root.children]) detach(child);
  }

  /**
   * Shows these nodes with what is loaded, and then loads the rest. The promise is done once
   * everything is there, and says whether anything was loaded.
   */
  async show(nodes: readonly ViewNode[], ambient: string | null): Promise<boolean> {
    this.#nodes = nodes;
    this.#lighting.enabled = ambient !== null;
    this.#lighting.ambient = parseColor(ambient ?? '#ffffff');
    this.#reconcile();
    let loadedAny = false;
    // A prefab names files only once it is loaded, so this goes on until nothing is missing.
    for (let round = 0; round < 8; round++) {
      const missing = this.#missing();
      if (missing.length === 0) break;
      this.#loading += 1;
      await Promise.all(missing.map((path) =>
        this.#assets.load([path]).then(() => { loadedAny = true; }, (error) => void this.#failed.set(path, errorOf(error)))));
      this.#loading -= 1;
      this.clear();
      this.#reconcile();
    }
    return loadedAny;
  }

  get loading(): boolean {
    return this.#loading > 0;
  }

  #missing(): string[] {
    const wanted = new Set(usesOf(this.#nodes.map(strip), '').keys());
    const { font } = this.#context.project.text;
    if (/\.(ttf|otf|woff2?|fnt)$/i.test(font)) wanted.add(font);
    return [...wanted].filter((name) => {
      if (/\.(mp3|wav|ogg|m4a|aac|flac|opus|webm)$/i.test(name) || this.#failed.has(name)) return false;
      try {
        return !this.#assets.hasAll(name);
      } catch (error) {
        this.#failed.set(name, errorOf(error));
        return false;
      }
    });
  }

  /** Makes the textures of the cameras. If any of them has changed, so does everything that shows one. */
  #makeLiveTextures(): void {
    const defs = this.#nodes.flatMap((node) => {
      try {
        return liveTexturesIn([this.#assets.expand(strip(node), new Place(node.def.name))]);
      } catch {
        // Something in it can't be loaded, or not yet.
        return liveTexturesIn([strip(node)]);
      }
    });
    const key = JSON.stringify(defs.map(({ name, width, height }) => [name, width, height]));
    if (key === this.#liveKey) return;
    this.#liveKey = key;
    this.clear();
    this.#assets.forgetLiveTextures();
    for (const def of defs) {
      try {
        checkCameraTexture(def, new Place('camera'));
        this.#assets.liveTexture(def);
      } catch { /* The camera itself says what is wrong with it. */ }
    }
  }

  #reconcile(): void {
    this.#endBodies();
    this.#makeLiveTextures();
    this.#staleMeshes.clear();
    const seen = new Set<string>();
    this.#place(this.#root, this.#nodes, seen);
    for (const [id, { state }] of this.#shown) {
      if (seen.has(id)) continue;
      detach(state);
      this.#shown.delete(id);
    }
    this.#follow();
    this.#checkJoints();
    this.#makeBodies();
  }

  // Physics

  /**
   * Gives the scene bodies that can be simulated, in worlds that `createWorld` makes, or takes them away with
   * null. The nodes then are where the scene has them.
   */
  usePhysics(createWorld: (() => PhysicsWorld<Node2D>) | null): void {
    this.#endBodies();
    this.#createWorld = createWorld;
    if (createWorld === null) this.resetPhysics();
    else this.#makeBodies();
  }

  /** How many steps of a sixtieth of a second were simulated. */
  get physicsSteps(): number {
    return this.#steps;
  }

  /** Simulates that much of the scene. Changes to the scene don't start it over. */
  stepPhysics(count = 1): void {
    if (this.#bodies === null) return;
    for (let step = 0; step < count; step++) this.#bodies.step();
    this.#steps += count;
  }

  /** Puts everything back to where the scene has it. */
  resetPhysics(): void {
    this.#endBodies();
    this.#kept = null;
    this.#steps = 0;
    this.#makeBodies();
  }

  get physicsStats(): PreviewStats | null {
    return this.#bodies?.stats ?? null;
  }

  /** The bodies as they are now, with the ids of their nodes. What a prefab puts below a node counts as that node. */
  get bodies(): readonly (ShownBody & { readonly id: string; readonly inside: boolean })[] {
    const ids = this.#idsByState();
    return (this.#bodies?.bodies ?? []).flatMap((body) => { const owner = ids.get(body.state); return owner === undefined ? [] : [{ ...body, ...owner }]; });
  }

  /** Where bodies touch, with the ids of their nodes. */
  get touches(): readonly (Touch & { readonly ids: readonly [string, string] })[] {
    const ids = this.#idsByState();
    return (this.#bodies?.touches ?? []).map((touch) => ({ ...touch, ids: [ids.get(touch.one)?.id ?? '', ids.get(touch.other)?.id ?? ''] }));
  }

  #idsByState(): Map<NodeState, { readonly id: string; readonly inside: boolean }> {
    const ids = new Map<NodeState, { readonly id: string; readonly inside: boolean }>();
    const visit = (state: NodeState, id: string): void => {
      for (const child of state.children) if (!ids.has(child)) { ids.set(child, { id, inside: true }); visit(child, id); }
    };
    for (const [id, { state }] of this.#shown) ids.set(state, { id, inside: false });
    for (const [id, { state, source }] of this.#shown) if (source.def.prefab !== undefined) visit(state, id);
    return ids;
  }

  #makeBodies(): void {
    if (this.#createWorld === null) return;
    const kept = this.#kept;
    this.#kept = null;
    const ids = this.#idsByState();
    this.#bodies = new BodyPreview(this.#createWorld(), this.#all(), (state, error) => {
      const shown = this.#shown.get(ids.get(state)?.id ?? '');
      if (shown !== undefined && !shown.problems.has('body')) shown.problems.set('body', new BodyError(errorOf(error)));
    });
    if (kept !== null && this.#steps > 0) this.#bodies.goOn(kept, this.#nameBodies());
  }

  /** Takes the bodies away, and remembers how they moved for those that come next. */
  #endBodies(): void {
    if (this.#bodies === null) return;
    this.#kept = this.#steps > 0 ? this.#bodies.keep(this.#nameBodies()) : null;
    this.#bodies.end();
    this.#bodies = null;
    for (const { problems } of this.#shown.values()) if (problems.get('body') instanceof BodyError) problems.delete('body');
  }

  /** Names that nodes keep when they are made anew. */
  #nameBodies(): (state: NodeState) => string | undefined {
    const names = new Map<NodeState, string>();
    const visit = (state: NodeState, name: string): void => {
      state.children.forEach((child, index) => { if (!names.has(child)) names.set(child, `${name}/${index} ${child.name}`); visit(child, names.get(child)!); });
    };
    for (const [id, { state }] of this.#shown) names.set(state, id);
    for (const { state, source } of this.#shown.values()) if (source.def.prefab !== undefined) visit(state, names.get(state)!);
    return (state) => names.get(state);
  }

  /** Joints name other nodes, which can be missing. */
  #checkJoints(): void {
    for (const { state, problems } of this.#shown.values()) {
      if (problems.get('body') instanceof FileError) problems.delete('body');
      state.bodyDef?.joints?.forEach(({ b }, index) => {
        if (b === undefined || problems.has('body')) return;
        try {
          findHeld(state, b, placeOfJoints(state).index(index).key('b'));
        } catch (error) {
          problems.set('body', errorOf(error));
        }
      });
    }
  }

  /** Puts the nodes that follow a path where they start on it. */
  #follow(): void {
    const own = new Map([...this.#shown.values()].map((shown) => [shown.state, shown]));
    for (const state of this.#all()) {
      const { follower } = state;
      if (follower === null) continue;
      const shown = own.get(state);
      shown?.problems.delete('follower');
      try {
        follower.path = null;
        follower.link((name) => findNear(state, name));
      } catch (error) {
        shown?.problems.set('follower', errorOf(error));
      }
      if (follower.path !== null && follower.active) follower.settle();
      else if (shown !== undefined) this.#putInPlace(shown, shown.source.def);
    }
  }

  /** Makes the nodes below `parent` be these. */
  #place(parent: NodeState, nodes: readonly ViewNode[], seen: Set<string>): void {
    const states = nodes.map((node) => {
      seen.add(node.id);
      const known = this.#shown.get(node.id);
      if (known !== undefined && known.source === node) {
        for (const { id } of listBelow(node)) seen.add(id);
        return known.state;
      }
      const isSame = known !== undefined && samePartsOf(known.source, node);
      const shown = isSame ? known : this.#make(node);
      if (known !== undefined && !isSame) detach(known.state);
      this.#shown.set(node.id, shown);
      shown.source = node;
      this.#putInPlace(shown, node.def);
      if (node.def.prefab === undefined) this.#place(shown.state, node.children, seen);
      else this.#nameInside(shown.state, node.children, seen);
      return shown.state;
    });
    for (const child of [...parent.children]) detach(child);
    for (const state of states) {
      if (state.parent !== null) detach(state);
      state.parent = parent;
      parent.children.push(state);
    }
  }

  /** What was made from a prefab has the nodes that the scene adds or changes in it already. */
  #nameInside(state: NodeState, nodes: readonly ViewNode[], seen: Set<string>): void {
    for (const node of nodes) {
      const child = state.children.findLast(({ name }) => name === node.def.name);
      if (child === undefined) continue;
      seen.add(node.id);
      this.#shown.set(node.id, { state: child, source: node, problems: new Map() });
      this.#nameInside(child, node.children, seen);
    }
  }

  #putInPlace(shown: Shown, def: NodeDef): void {
    const { state } = shown;
    const { layer, ...rest } = def;
    const { node } = state;
    const base = def.prefab === undefined ? {} : this.#expand(def, shown.problems);
    const all: NodeDef = { ...base, ...rest };
    state.name = def.name;
    node.scale.set(...(all.scale ?? [1, 1]));
    node.rotation = all.rotation ?? 0;
    node.skew = all.skew ?? 0;
    node.z = all.z ?? 0;
    node.visible = all.visible ?? true;
    node.opacity = all.opacity ?? 1;
    if (!(node instanceof Node2D)) {
      node.enabled = all.enabled ?? true;
      return;
    }
    // It is shown all the same, but a navigation mesh takes no notice of its body.
    state.enabled = all.enabled ?? true;
    node.position.set(...(all.position ?? [0, 0]));
    node.drawsAsOne = all.drawsAsOne ?? false;
    const name = layer ?? (base as NodeDef).layer;
    state.layer = name === undefined ? null : (this.#context.layers.get(name) ?? null);
    shown.problems.delete('layer');
    if (name !== undefined && state.layer === null) {
      const problem = `"${name}" is not a layer of the project`;
      shown.problems.set('layer', new NameError(problem, 'layer', name, this.#context.layers.keys()));
    }
  }

  #expand(def: NodeDef, problems: Problems): Partial<NodeDef> {
    try {
      return this.#assets.expand(def, new Place(def.name));
    } catch (error) {
      const reason = this.#failed.get(def.prefab!);
      if (reason !== undefined || !this.loading) problems.set('prefab', reason ?? errorOf(error));
      return {};
    }
  }

  #make(source: ViewNode): Shown {
    const { def } = source;
    const problems: Problems = new Map();
    if (def.prefab === undefined) return { state: this.#makeNode(def, problems), source, problems };
    const strip = (each: ViewNode): NodeDef => ({ ...each.def, children: each.children.map(strip) });
    const full = this.#expand({ ...def, children: source.children.map(strip) }, problems);
    const state = this.#makeNode({ ...def, ...full }, problems);
    for (const child of full.children ?? []) this.#makeInside(state, child, problems);
    return { state, source, problems };
  }

  /** A node with what can be seen of it. */
  #makeNode(def: NodeDef, problems: Problems): NodeState {
    const state = stateOf(new (isUiType(def.type) ? classOf(def.type) : Node2D)(def.name));
    if (state.ui !== null) this.#makeElement(state.ui, def, problems);
    // There is no body, but a navigation mesh goes around it.
    state.bodyDef = isOff(def, 'body') ? null : (def.body ?? null);
    this.#makeParts(state, def, problems);
    return state;
  }

  #makeElement(element: ElementState, def: NodeDef, problems: Problems): void {
    element.context = this.#elements;
    const reason = this.#failed.get(this.#context.project.text.font);
    if (reason !== undefined && def.font === undefined && hasSetting(element.type, 'font')) problems.set('font', reason);
    const onProblem = (key: string, error: unknown): void => {
      const reason = this.#failed.get(String(def[key as 'texture']));
      if (reason !== undefined || !this.loading) problems.set(key, reason ?? errorOf(error));
    };
    const at = new Place(def.name);
    const usable = UI_SETTINGS.filter((key) => {
      if (def[key] === undefined) return false;
      try {
        checkSetting(element.type, key, def[key], at);
        return true;
      } catch (error) {
        onProblem(key, error);
        return false;
      }
    });
    applySettings(element, Object.fromEntries(usable.map((key) => [key, def[key]])), onProblem);
  }

  #makeInside(parent: NodeState, def: NodeDef, problems: Problems): void {
    const state = this.#makeNode(def, problems);
    try {
      placeNode(state, { ...def, tags: undefined } as unknown as NodeDef, new Place(def.name), this.#context);
    } catch (error) {
      problems.set(def.name, errorOf(error));
    }
    state.parent = parent;
    parent.children.push(state);
    for (const child of def.children ?? []) this.#makeInside(state, child, problems);
  }

  #makeParts(state: NodeState, def: NodeDef, problems: Problems): void {
    for (const name of partsIn(def)) {
      const part = def[name];
      if (name === 'body' || NOT_SHOWN.has(name)) continue;
      try {
        if (name === 'animator') this.#showStart(state, part as AnimatorDef);
        else makePart(name, part, state, new Place(def.name), this.#context);
      } catch (error) {
        if (name !== 'animator') setPart(state, name, null);
        const file = [...this.#failed].find(([path]) => JSON.stringify(part).includes(JSON.stringify(path)));
        if (file !== undefined || !this.loading) problems.set(name, file?.[1] ?? errorOf(error));
      }
    }
  }

  /** Animations don't play here. A sprite shows the first frame of the one that the game starts with. */
  #showStart({ sprite }: NodeState, { source, animations, autoplay }: AnimatorDef): void {
    if (sprite === null || autoplay === undefined) return;
    const sheet = source === undefined ? sprite.sheet : this.#assets.sheet(source);
    const animation = animations?.[autoplay] ?? sheet?.animations?.[autoplay];
    if (animation === undefined) {
      const known = Object.keys({ ...sheet?.animations, ...animations });
      throw new NameError(`There is no animation "${autoplay}" to start with`, 'animation', autoplay, known);
    }
    sprite.frame = findPicture(animation.frames[0]!, sheet, sprite.texture.width);
  }

  /** What is wrong with nodes, by their id and the part. */
  get problems(): ReadonlyMap<string, ReadonlyMap<string, Error>> {
    const all = new Map<string, ReadonlyMap<string, Error>>();
    for (const [id, { problems }] of this.#shown) if (problems.size > 0) all.set(id, problems);
    return all;
  }

  // Picture

  /** The size in pixels of the screen. `density` is how many of them make one of the page. */
  resize(width: number, height: number): void {
    this.#renderer.resize(Math.max(width, 1), Math.max(height, 1));
  }

  /** `frame` is what the camera of the game shows, where the user interface is drawn. */
  draw(density: number, frame: Rect): void {
    this.#renderer.render(this.#pictureOf(density, frame));
  }

  /** What `draw` draws, as pixels. */
  capture(density: number, frame: Rect): Promise<CapturedPicture> {
    const picture = this.#pictureOf(density, frame);
    // Only this draws what the cameras see on their textures.
    if (picture.textures?.length) this.#renderer.render(picture);
    return this.#renderer.capture(picture);
  }

  #pictureOf(density: number, frame: Rect): Picture {
    const { canvas } = this.#renderer;
    const { x, y, scale } = this.look;
    const width = canvas.width / density / scale;
    const height = canvas.height / density / scale;
    const hidden = new Set([...this.hiddenLayers].flatMap((name) => this.layers.get(name) ?? []));
    const eye = { x, y, width, height, sharpness: scale * density, layers: null, hidden, grid: gridOf(this.#context) };
    this.#list.collect(this.#root, 1, eye);
    const lit = this.#all().filter(({ light, occluder, visible }) => visible && (light !== null || occluder !== null));
    const camera = { x, y, width, height, rotation: 0 };
    const views: View[] = [{
      camera,
      items: this.#list.items,
      light: this.lights ? collectLight(this.#lighting, lit, this.#list, () => this.#assets.softDot) : null,
    }];
    if (this.#all().some(({ ui }) => ui !== null)) {
      const pixels = this.#picture.width / frame.width;
      this.#ui.begin();
      const items = this.#ui.views(this.#tree, density / pixels * scale).flatMap(({ items }): DrawItem[] => [...items]);
      const middle = { x: (x - frame.x) * pixels, y: (y - frame.y) * pixels };
      views.push({ camera: { ...middle, width: width * pixels, height: height * pixels, rotation: 0 }, items });
    }
    const { textures } = planTextures(this.#liveCameras(lit), { views, background: this.#gameBackground }, 0);
    return { textures, views, background: this.background };
  }

  /** The cameras that draw on a texture, where they are when the game starts. */
  #liveCameras(lit: readonly NodeState[]): readonly LiveCamera[] {
    const around: Surroundings = {
      root: this.#root,
      lighting: this.lights ? this.#lighting : new LightingState(),
      lit,
      softDot: () => this.#assets.softDot,
      context: this.#context,
    };
    return this.#all().filter(({ camera }) => camera?.texture != null).map((state, index) => {
      const camera = state.camera!;
      const look = (): View => {
        const target = camera.followName === null ? null : this.#root.node.find(camera.followName);
        const own = worldMatrix(state);
        const { tx, ty } = target instanceof Node2D ? worldMatrix(stateOf(target)) : own;
        camera.lookFrom(tx, ty, Math.atan2(own.b, own.a));
        return viewOf(camera, (this.#liveLists[index] ??= new DrawList()), around, 1, 1);
      };
      return { camera, look };
    });
  }

  get #tree(): SceneTree {
    return { root: this.#root.node, hasInterface: true } as unknown as SceneTree;
  }

  #all(): readonly NodeState[] {
    const list: NodeState[] = [];
    const visit = (state: NodeState): void => {
      list.push(state);
      state.children.forEach(visit);
    };
    visit(this.#root);
    return list;
  }

  // Places

  matrixOf(id: string): Readonly<Affine> | null {
    const shown = this.#shown.get(id);
    return shown === undefined ? null : { ...worldMatrix(shown.state) };
  }

  /** The picture of the node alone, or with those that a prefab puts below it. `frame` is as in `draw`. */
  boxOf(id: string, frame: Rect): NodeBox | null {
    const shown = this.#shown.get(id);
    if (shown === undefined) return null;
    const { state } = shown;
    const at = { ...worldMatrix(state) };
    if (state.ui !== null) {
      const { width, height, at: place } = state.ui.box;
      const pixels = frame.width / this.#picture.width;
      const inWorld: Affine = {
        a: place.a * pixels, b: place.b * pixels, c: place.c * pixels, d: place.d * pixels,
        tx: place.tx * pixels + frame.x, ty: place.ty * pixels + frame.y,
      };
      return { rect: { x: 0, y: 0, width, height }, at: inWorld };
    }
    const own = pictureOf(state);
    if (own !== null || shown.source.def.prefab === undefined) return own && { rect: own, at };
    let rect: Rect | null = null;
    const inverse = invert(at);
    if (inverse === null) return null;
    const visit = (child: NodeState): void => {
      const picture = pictureOf(child);
      if (picture !== null) {
        const place = multiply(inverse, worldMatrix(child));
        for (const { x, y } of cornersOf(picture, place)) rect = grow(rect, x, y);
      }
      child.children.forEach(visit);
    };
    state.children.forEach(visit);
    return rect && { rect, at };
  }

  /** The nodes whose picture is at a place in the world, the one in front first. */
  pick(x: number, y: number, frame: Rect): readonly string[] {
    const found: { readonly id: string; readonly isUi: boolean; readonly place: DrawPlace }[] = [];
    const visit = (nodes: readonly ViewNode[], isUi: boolean): void => {
      for (const { id, def, children } of nodes) {
        const state = this.#shown.get(id)?.state;
        if (state === undefined || !state.visible || state.layer?.visible === false) continue;
        const inUi = isUi || state.ui !== null;
        const box = this.boxOf(id, frame);
        const inverse = box && invert(box.at);
        if (box !== null && inverse !== null) {
          const point = apply(inverse, x, y);
          if (Rect.contains(box.rect, point.x, point.y)) found.push({ id, isUi: inUi, place: drawPlaceOf(state) });
        }
        if (def.prefab === undefined) visit(children, inUi);
      }
    };
    visit(this.#nodes, false);
    // From back to front. They are in the order of the tree so far, and the user interface is over everything.
    const sorted: typeof found = [];
    for (const each of found) {
      const isOver = (other: (typeof found)[number]): boolean => (each.isUi || other.isUi ? each.isUi : isInFront(each.place, other.place));
      sorted.splice(sorted.findLastIndex(isOver) + 1, 0, each);
    }
    return sorted.reverse().map(({ id }) => id);
  }

  /**
   * Whether the picture of a node has nothing to see at a place in the world, such as beside a round
   * body. `margin` is how far around the place to look, in meters. Only plain images are looked at.
   */
  isClear(id: string, x: number, y: number, margin: number): boolean {
    const state = this.#shown.get(id)?.state;
    const sprite = state?.sprite;
    if (state === undefined || !sprite || sprite.fit !== 'stretch') return false;
    const mask = this.#assets.silhouettes.maskOf(sprite.texture) ?? null;
    const at = worldMatrix(state);
    const inverse = invert(at);
    if (mask === null || inverse === null) return false;
    const { bounds, texture } = sprite;
    const part = sprite.frame ?? { x: 0, y: 0, width: texture.width, height: texture.height };
    const point = apply(inverse, x, y);
    /** From and to which pixel of the mask to look, along one side. */
    const span = (place: number, start: number, length: number, scale: number, isFlipped: boolean, first: number, pixels: number, share: number): readonly [number, number] => {
      const along = (place - start) / length;
      const middle = (isFlipped ? 1 - along : along) * pixels;
      const around = (margin / scale / length) * pixels;
      const inside = (value: number): number => Math.min(Math.max(value, 0), pixels - 1e-6);
      return [Math.floor((first + inside(middle - around)) * share), Math.floor((first + inside(middle + around)) * share)];
    };
    const [left, right] = span(point.x, bounds.x, bounds.width, Math.hypot(at.a, at.b), sprite.flipX, part.x, part.width, mask.width / texture.width);
    const [top, bottom] = span(point.y, bounds.y, bounds.height, Math.hypot(at.c, at.d), sprite.flipY, part.y, part.height, mask.height / texture.height);
    for (let row = top; row <= bottom; row++) for (let column = left; column <= right; column++) if (mask.isSolid[row * mask.width + column] === 1) return false;
    return true;
  }

  /**
   * The areas where the sprite or the tiles of a node have something to see, in meters around the node.
   * Null for a node with neither.
   */
  areasOf(id: string): Area[] | null {
    const { sprite, tilemap } = this.#shown.get(id)?.state ?? {};
    if (!sprite && !tilemap) return null;
    const list = new DrawList().begin({ x: 0, y: 0, width: 1e9, height: 1e9, sharpness: 1, layers: null });
    sprite?.draw(list, IDENTITY, 0);
    tilemap?.draw(list, IDENTITY, 0);
    return findAreas(list.items, (texture) => this.#assets.silhouettes.maskOf(texture) ?? null);
  }

  /** Makes a navigation mesh for a node from the bodies and tiles of the scene. Null if the node isn't shown. */
  bakeMesh(id: string, { baked: _old, ...def }: NavMeshDef): BakedMesh | null {
    const state = this.#shown.get(id)?.state;
    return state === undefined ? null : new NavMesh(state, def).bake();
  }

  /** Whether the navigation mesh in the description of a node was baked from something else than what is there now. */
  isMeshStale(id: string): boolean {
    let isStale = this.#staleMeshes.get(id);
    if (isStale === undefined) {
      const { state, source } = this.#shown.get(id) ?? {};
      const from = source?.def.navmesh?.baked?.from;
      isStale = from !== undefined && state?.navmesh != null && state.navmesh.key !== from;
      this.#staleMeshes.set(id, isStale);
    }
    return isStale;
  }

  /** What an occluder at a node takes its shape from, or null if there is nothing that could cast a shadow. */
  shadeOf(id: string): Shade | null {
    const { state, source } = this.#shown.get(id) ?? {};
    if (state === undefined) return null;
    if (source?.def.occluder?.points !== undefined) return 'points';
    if (shapesOf(state).some(({ trigger }) => !trigger)) return 'body';
    const edges: Edge[] = [];
    state.tilemap?.collectEdges(edges, IDENTITY);
    if (edges.length > 0) return 'tiles';
    return (state.sprite?.outlines.length ?? 0) > 0 ? 'picture' : null;
  }

  /** Whether anything in the scene can throw a shadow in the light of a node, also something in a prefab. */
  isShaded(id: string): boolean {
    const light = this.#shown.get(id)?.state;
    if (light === undefined) return false;
    return shadesFor(light, collectShades(this.#all().filter(({ visible }) => visible))).length > 0;
  }

  /** Whether bodies collide with some of the tiles of a node. */
  hasSolidTiles(id: string): boolean {
    let isSolid = false;
    this.#solidTilesOf(id)?.forEach(({ solid }) => { isSolid ||= solid; });
    return isSolid;
  }

  /** The lines around the solid tiles of a node, in the world. Not around those that are only one-way. */
  solidEdgesOf(id: string): readonly Edge[] {
    const edges: Edge[] = [];
    this.#solidTilesOf(id)?.collectEdges(edges, this.matrixOf(id)!);
    return edges;
  }

  #solidTilesOf(id: string): Tilemap | null {
    const shown = this.#shown.get(id);
    return shown === undefined || shown.source.def.tilemap?.collides === false ? null : shown.state.tilemap;
  }

  /** Whether one node is drawn over another one. */
  isInFront(id: string, other: string): boolean {
    const found: { readonly id: string; readonly place: DrawPlace }[] = [];
    const visit = (nodes: readonly ViewNode[]): void => {
      for (const node of nodes) {
        const state = node.id === id || node.id === other ? this.#shown.get(node.id)?.state : undefined;
        if (state !== undefined) found.push({ id: node.id, place: drawPlaceOf(state) });
        visit(node.children);
      }
    };
    visit(this.#nodes);
    const [first, second] = found;
    if (first === undefined || second === undefined) return false;
    return isInFront(second.place, first.place) === (second.id === id);
  }

  /** The size of an image that is loaded, in pixels. */
  imageSize(path: string): { readonly width: number; readonly height: number } | null {
    try {
      return this.#assets.texture(path);
    } catch {
      return null;
    }
  }

  /** The size of a cell of a node's tilemap, and which cell is at a place in the world. */
  cellAt(id: string, x: number, y: number): { readonly column: number; readonly row: number } | null {
    const tilemap = this.#shown.get(id)?.state.tilemap;
    const inverse = invert(this.matrixOf(id) ?? { a: 0, b: 0, c: 0, d: 0, tx: 0, ty: 0 });
    if (!tilemap || inverse === null) return null;
    const point = apply(inverse, x, y);
    return { column: Math.floor(point.x / tilemap.tileSize.x), row: Math.floor(point.y / tilemap.tileSize.y) };
  }

  /** How far along its path a node that follows one is nearest to a place in the world, from 0 to 1. */
  progressAt(id: string, x: number, y: number): number | null {
    const follower = this.#shown.get(id)?.state.follower;
    const path = follower?.path?.path;
    return path === undefined || !follower!.active || path.length === 0 ? null : path.nearest(x, y) / path.length;
  }

  tileSizeOf(id: string): Readonly<Vec2> | null {
    return this.#shown.get(id)?.state.tilemap?.tileSize ?? null;
  }

  destroy(): void {
    this.clear();
    this.#kept = null;
    this.#assets.destroy();
    this.#renderer.destroy();
  }
}

function listBelow(node: ViewNode): ViewNode[] {
  return node.children.flatMap((child) => [child, ...listBelow(child)]);
}

/** Whether a node still has the same picture, though it may be somewhere else. */
function samePartsOf(one: ViewNode, other: ViewNode): boolean {
  if (one.def.prefab !== other.def.prefab) return false;
  if (one.def.prefab !== undefined && one.children !== other.children) return false;
  const keys = new Set([...Object.keys(one.def), ...Object.keys(other.def)]);
  for (const key of keys) {
    if (!PLACING.has(key) && one.def[key as keyof NodeDef] !== other.def[key as keyof NodeDef]) return false;
  }
  return true;
}

export function invert({ a, b, c, d, tx, ty }: Readonly<Affine>): Affine | null {
  const size = a * d - b * c;
  if (!Number.isFinite(1 / size)) return null;
  return {
    a: d / size, b: -b / size, c: -c / size, d: a / size,
    tx: (c * ty - d * tx) / size, ty: (b * tx - a * ty) / size,
  };
}

export function multiply(one: Readonly<Affine>, other: Readonly<Affine>): Affine {
  const { x: tx, y: ty } = apply(one, other.tx, other.ty);
  return {
    a: one.a * other.a + one.c * other.b, b: one.b * other.a + one.d * other.b,
    c: one.a * other.c + one.c * other.d, d: one.b * other.c + one.d * other.d, tx, ty,
  };
}

export function cornersOf({ x, y, width, height }: Rect, at: Readonly<Affine>): Vec2[] {
  return [apply(at, x, y), apply(at, x + width, y), apply(at, x + width, y + height), apply(at, x, y + height)];
}

function grow(rect: Rect | null, x: number, y: number): Rect {
  if (rect === null) return { x, y, width: 0, height: 0 };
  const left = Math.min(rect.x, x);
  const top = Math.min(rect.y, y);
  return {
    x: left, y: top,
    width: Math.max(rect.x + rect.width, x) - left, height: Math.max(rect.y + rect.height, y) - top,
  };
}
