/** The picture of the scene that is being edited, and where everything is in it. */
import { effect, signal, type Signal } from '@preact/signals';
import { type Affine, apply, cornersOf, createSceneView, invert, multiply, type NodeBox, type SceneView } from 'triangle/editor';
import { isUiType, kindOf, type NodeDef, type ProjectFile } from 'triangle/files';
import { displayOf, screenBox } from '../project/aspect.ts';
import { type GraphicsApi, missingApi, rendererOf } from '../project/graphics.ts';
import { changeNode, type EditNode, findNode, findParent, isEqual, walk } from '../project/nodes.ts';
import type { OpenProject } from '../project/project.ts';
import { messageOf, placing, project, scene, sceneDoc, scenePath, selection, view as settings, workspace } from '../state.ts';
import { drawOverlay } from './overlay.ts';
import { bonesAt } from './bone-tool.ts';
import { isOn } from './geometry.ts';
import { cameraBox, firstFrame, layersLeftOut } from './frame.ts';
import { isOnArea } from './mesh-tool.ts';
import { curveOf } from './path-tool.ts';
import { elementOf, holderFor } from './prefabs.ts';

export interface Point { readonly x: number; readonly y: number }
export interface Box extends Point { readonly width: number; readonly height: number }

const ROOT: Affine = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };

class Stage {
  /** Null until the graphics API is ready. */
  readonly view: Signal<SceneView | null> = signal(null);
  /** Why there is no picture. `missing` is the graphics API that the browser doesn't have. */
  readonly error: Signal<{ readonly message: string; readonly missing: GraphicsApi | null } | null> = signal(null);
  /** Counts pictures, for what shows places and problems. */
  readonly drawn = signal(0);
  /** Milliseconds that a picture of the scene takes, as a mean of the last ones. */
  readonly took = signal(0);
  /** Layers and nodes that the mouse doesn't reach, only in the editor. */
  readonly locked: Signal<ReadonlySet<string>> = signal(new Set());
  readonly hiddenLayers: Signal<ReadonlySet<string>> = signal(new Set());
  /** The scene that they were chosen for. */
  #layersOf = '';
  readonly scale = signal(32);
  #canvas: HTMLCanvasElement | null = null;
  #overlay: HTMLCanvasElement | null = null;
  #density = 1;
  #width = 1;
  #height = 1;
  #requested = 0;
  #took = 0;
  #shownProject = '';
  #stale = new Set<string>();
  /** Which scene was last fitted into the view. */
  #fitted = '';
  #looks = new Map<string, { x: number; y: number; scale: number }>();

  /** Puts the picture into the page. Called again for another project or graphics API. */
  mount(host: HTMLElement, open: OpenProject): () => void {
    const canvas = document.createElement('canvas');
    const overlay = document.createElement('canvas');
    host.replaceChildren(canvas, overlay);
    this.#canvas = canvas;
    this.#overlay = overlay;
    this.error.value = null;
    let isOver = false;
    let stop = (): void => {};
    const show = async (): Promise<void> => {
      const file = open.runnable();
      const view = await createSceneView({ canvas, project: file, fetch: open.fetch, renderer: settings.graphics.peek() === 'webgl2' ? 'webgl2' : rendererOf(file) });
      if (isOver) return view.destroy();
      this.#shownProject = relevant(file);
      this.view.value = view;
      stop = this.#follow(open, view);
      this.resize(this.#width, this.#height);
    };
    show().catch((error: unknown) => {
      if (isOver) return;
      console.error(error);
      this.error.value = { message: messageOf(error), missing: missingApi(error) };
    });
    return () => {
      isOver = true;
      stop();
      this.view.peek()?.destroy();
      this.view.value = null;
      this.took.value = this.#took = 0;
      this.#fitted = '';
      this.#looks.clear();
      host.replaceChildren();
    };
  }

  #follow(open: OpenProject, view: SceneView): () => void {
    const ends = [
      open.onChange((path) => {
        if (['script', 'sound', 'text', 'shader', 'scene'].includes(kindOf(path))) return;
        if (path === scenePath.peek()) this.#stale.add(path);
        else {
          view.forget([path]);
          this.#show(view);
        }
      }),
      effect(() => {
        void open.paths.value;
        void open.settings.value.value;
        const file = open.runnable();
        const key = relevant(file);
        // The size of the picture is given with each drawing.
        if (key === this.#shownProject) return this.draw();
        this.#shownProject = key;
        try {
          view.useProject(file);
          this.#applyLayers();
          this.#show(view);
        } catch (error) {
          console.warn(error);
        }
      }),
      effect(() => {
        const path = scenePath.value;
        void scene.value;
        if (path !== this.#fitted) {
          if (this.#fitted !== '') this.#looks.set(this.#fitted, { ...view.look });
          // Signs for a small map would lie over the scene.
          if (scene.peek() !== null && this.#layersOf !== `${open.info.id} ${path}`) this.hiddenLayers.value = new Set(layersLeftOut(scene.peek()!.nodes, (open.settings.value.peek().layers ?? []).map(({ name }) => name)));
          this.#layersOf = `${open.info.id} ${path}`;
          view.forget(this.#stale);
          this.#stale.clear();
        }
        this.#show(view);
      }),
      effect(() => {
        void [selection.value, settings.grid.value, settings.colliders.value, settings.contacts.value, settings.bounds.value, settings.joints.value, settings.sleeping.value, settings.bones.value, settings.lights.value, settings.navigation.value, settings.screen.value, this.locked.value];
        view.lights = settings.lights.value;
        this.draw();
      }),
      effect(() => {
        void this.hiddenLayers.value;
        this.#applyLayers();
        this.draw();
      }),
    ];
    return () => ends.forEach((end) => end());
  }

  #applyLayers(): void {
    const view = this.view.peek();
    if (view !== null) view.hiddenLayers = this.hiddenLayers.peek();
  }

  #show(view: SceneView): void {
    const model = scene.peek();
    const path = scenePath.peek() ?? '';
    const done = view.show(model?.nodes ?? [], model?.ambient ?? null);
    const isNew = path !== this.#fitted;
    this.#fitted = path;
    const known = this.#looks.get(path);
    if (isNew && known !== undefined) this.lookAt(known.x, known.y, known.scale);
    else if (isNew) this.fit(true);
    this.draw();
    void done.then((loaded) => {
      if (this.view.peek() !== view) return;
      if (isNew && loaded && known === undefined) this.fit(true);
      this.draw();
    });
  }

  resize(width: number, height: number): void {
    if (width < 1 || height < 1) return;
    this.#width = width;
    this.#height = height;
    this.#density = devicePixelRatio || 1;
    const [w, h] = [Math.round(width * this.#density), Math.round(height * this.#density)];
    this.view.peek()?.resize(w, h);
    if (this.#overlay !== null) [this.#overlay.width, this.#overlay.height] = [w, h];
    this.#paint();
  }

  draw(): void {
    if (this.#requested !== 0) return;
    this.#requested = requestAnimationFrame(() => this.#paint());
  }

  #paint(): void {
    cancelAnimationFrame(this.#requested);
    this.#requested = 0;
    const view = this.view.peek();
    const context = this.#overlay?.getContext('2d');
    if (view === null || !context || this.#canvas === null) return;
    const before = performance.now();
    view.picture = this.display;
    view.draw(this.#density, this.frame);
    const took = performance.now() - before;
    this.#took = this.#took === 0 ? took : this.#took * 0.9 + took * 0.1;
    this.took.value = Math.max(Math.round(this.#took * 10) / 10, 0.1);
    context.setTransform(this.#density, 0, 0, this.#density, 0, 0);
    context.clearRect(0, 0, this.#width, this.#height);
    drawOverlay(context, this.#width, this.#height);
    this.drawn.value += 1;
  }

  // Looking around

  lookAt(x: number, y: number, scale = this.scale.peek()): void {
    const view = this.view.peek();
    if (view === null) return;
    const near = Math.min(Math.max(scale, 0.5), 4000);
    Object.assign(view.look, { x, y, scale: near });
    this.scale.value = near;
    this.draw();
  }

  /** Zooms so that the place under the mouse stays there. */
  zoom(factor: number, at: Point = { x: this.#width / 2, y: this.#height / 2 }): void {
    const view = this.view.peek();
    if (view === null) return;
    const before = this.toWorld(at);
    const scale = Math.min(Math.max(view.look.scale * factor, 0.5), 4000);
    this.lookAt(before.x - (at.x - this.#width / 2) / scale, before.y - (at.y - this.#height / 2) / scale, scale);
  }

  pan(dx: number, dy: number): void {
    const look = this.view.peek()?.look;
    if (look) this.lookAt(look.x - dx / look.scale, look.y - dy / look.scale);
  }

  /** Shows the selected nodes, or all of them, or what the camera sees. */
  fit(all = false): void {
    const model = scene.peek();
    if (model === null) return;
    const chosen = all ? [] : selection.peek();
    let box: Box | null = null;
    for (const id of chosen) box = unite(box, this.boundsOf(id));
    if (box === null && model.kind === 'prefab') for (const { node } of walk(model.nodes)) box = unite(box, this.boundsOf(node.id));
    box ??= this.screenAround(this.frame);
    const [width, height] = [Math.max(box.width, 1), Math.max(box.height, 1)];
    const scale = Math.min((this.#width - 60) / width, (this.#height - 60) / height, 200);
    this.lookAt(box.x + box.width / 2, box.y + box.height / 2, Math.max(scale, 1));
  }

  toWorld({ x, y }: Point): Point {
    const look = this.view.peek()?.look ?? { x: 0, y: 0, scale: 32 };
    return { x: look.x + (x - this.#width / 2) / look.scale, y: look.y + (y - this.#height / 2) / look.scale };
  }

  toScreen({ x, y }: Point): Point {
    const look = this.view.peek()?.look ?? { x: 0, y: 0, scale: 32 };
    return { x: (x - look.x) * look.scale + this.#width / 2, y: (y - look.y) * look.scale + this.#height / 2 };
  }

  // Places

  /** The picture of the game on the screen that is being tried, in pixels. */
  get display(): ReturnType<typeof displayOf> {
    return displayOf(project.peek()?.settings.value.peek(), settings.screen.peek());
  }

  /** What the first camera of the scene shows that isn't for a texture. The user interface is drawn in it. */
  get frame(): Box {
    return firstFrame(scene.peek()?.nodes ?? [], this.display, (id) => this.matrixOf(id));
  }

  /** The whole screen that is being tried around what a camera shows, with the black edges. */
  screenAround({ x, y, width, height }: Box): Box {
    const screen = screenBox(project.peek()?.settings.value.peek(), settings.screen.peek());
    const meter = width / this.display.width;
    const size = { width: screen.width * meter, height: screen.height * meter };
    return { x: x + (width - size.width) / 2, y: y + (height - size.height) / 2, ...size };
  }

  frameOf({ id, def }: EditNode): Box {
    return cameraBox(def, this.matrixOf(id), this.display);
  }

  matrixOf(id: string | null): Readonly<Affine> {
    return (id === null ? null : this.view.peek()?.matrixOf(id)) ?? ROOT;
  }

  parentMatrixOf(id: string): Readonly<Affine> {
    return this.matrixOf(findParent(scene.peek()?.nodes ?? [], id)?.id ?? null);
  }

  boxOf(id: string): NodeBox | null {
    return this.view.peek()?.boxOf(id, this.frame) ?? null;
  }

  /** The upright rectangle around a node and those below it, or around its place alone. */
  boundsOf(id: string): Box | null {
    const node = findNode(scene.peek()?.nodes ?? [], id);
    if (node === null) return null;
    let result: Box | null = null;
    for (const { node: each } of walk([node])) {
      if (each.def.path !== undefined) {
        const at = this.matrixOf(each.id);
        for (const { x, y } of curveOf(each.def.path).outline()) result = unite(result, { ...apply(at, x, y), width: 0, height: 0 });
      }
      if (each.def.navmesh !== undefined) {
        const at = this.matrixOf(each.id);
        for (const corner of each.def.navmesh.area) result = unite(result, { ...apply(at, ...corner), width: 0, height: 0 });
      }
      const box = this.boxOf(each.id);
      if (box === null) continue;
      for (const { x, y } of cornersOf(box.rect, box.at)) result = unite(result, { x, y, width: 0, height: 0 });
    }
    const { tx, ty } = this.matrixOf(id);
    return result ?? { x: tx - 1, y: ty - 1, width: 2, height: 2 };
  }

  /**
   * The nodes at a point of the screen, the one in front first. Those whose picture is see-through there
   * come last, or not at all with `isSolid`. Locked ones are left out.
   */
  pick(screen: Point, isSolid = false): string[] {
    const model = scene.peek();
    const view = this.view.peek();
    if (model === null || view === null) return [];
    const { x, y } = this.toWorld(screen);
    // Nodes without a picture have a mark, which is small and so comes first.
    const marks = [...marked(model.nodes)].filter(({ id }) => {
      const { tx, ty } = this.matrixOf(id);
      const mark = this.toScreen({ x: tx, y: ty });
      return Math.hypot(mark.x - screen.x, mark.y - screen.y) < 9;
    }).map(({ id }) => id);
    const lines = [...walk(model.nodes)].filter(({ node: { id, def } }) => {
      const at = this.matrixOf(id);
      const inverse = def.path && invert(at);
      if (!inverse || marks.includes(id)) return false;
      const curve = curveOf(def.path!);
      const point = apply(inverse, x, y);
      const near = curve.placeAt(curve.nearest(point.x, point.y));
      const spot = this.toScreen(apply(at, near.x, near.y));
      return Math.hypot(spot.x - screen.x, spot.y - screen.y) < 6;
    }).map(({ node }) => node.id);
    if (settings.navigation.peek()) for (const { node } of walk(model.nodes)) if (isOnArea(node, screen)) lines.push(node.id);
    const pictures = view.pick(x, y, this.frame);
    const clear = new Set(pictures.filter((id) => view.isClear(id, x, y, 3 / view.look.scale)));
    const seen = pictures.filter((id) => !clear.has(id));
    return [...new Set([...bonesAt(screen), ...marks, ...lines, ...(workspace.peek() === 'Physics' ? this.#bodiesAt(view, screen) : []), ...seen, ...(isSolid ? [] : clear)])].filter((id) => !this.isLocked(id));
  }

  /** The bodies at a point of the screen, the smallest first. Many have no picture. */
  #bodiesAt(view: SceneView, screen: Point): string[] {
    return view.bodies.filter(({ outlines }) => outlines.some(({ points, kind }) => isOn(screen, points.map((point) => this.toScreen(point)), kind !== 'chain')))
      .sort((one, other) => one.bounds.width * one.bounds.height - other.bounds.width * other.bounds.height).map(({ id }) => id);
  }

  isLocked(id: string): boolean {
    const locked = this.locked.peek();
    if (locked.size === 0) return false;
    let layer: string | undefined;
    for (let node = findNode(scene.peek()?.nodes ?? [], id); node !== null; node = findParent(scene.peek()?.nodes ?? [], node.id)) {
      if (locked.has(node.id)) return true;
      layer ??= node.def.layer;
    }
    return layer !== undefined && locked.has(`layer ${layer}`);
  }

  /** What a node turns around: its own place, or the middle of an element. */
  pivotOf(node: EditNode): Point {
    const box = elementOf(node) === null ? null : this.boxOf(node.id);
    if (box !== null) return apply(box.at, box.rect.width / 2, box.rect.height / 2);
    const { tx, ty } = this.matrixOf(node.id);
    return { x: tx, y: ty };
  }

  /** Where a node has to be inside its parent to be at a place in the world. */
  toLocal(id: string, world: Point): Point | null {
    const inverse = invert(this.parentMatrixOf(id));
    return inverse && apply(inverse, world.x, world.y);
  }
}

/** Nodes that would be invisible without a mark. */
export function marked(nodes: readonly EditNode[]): EditNode[] {
  return [...walk(nodes)].map(({ node }) => node).filter(({ def }) =>
    def.prefab === undefined && def.sprite === undefined && def.text === undefined && !isUiType(def.type) && def.tilemap === undefined
    && (def.camera !== undefined || def.audio !== undefined || def.particles !== undefined || def.light !== undefined || def.drawing !== undefined || def.path !== undefined || def.navmesh !== undefined || (def.script !== undefined && def.body === undefined)));
}

/** The settings and files that change the picture. */
function relevant({ layers, world, rendering, text, files, display }: ProjectFile): string {
  return JSON.stringify([layers, world?.pixelsPerMeter, rendering, text, display?.background, files?.filter((path) => kindOf(path) !== 'script')]);
}

export function unite(one: Box | null, other: Box | null): Box | null {
  if (one === null || other === null) return one ?? other;
  const x = Math.min(one.x, other.x);
  const y = Math.min(one.y, other.y);
  return { x, y, width: Math.max(one.x + one.width, other.x + other.width) - x, height: Math.max(one.y + one.height, other.y + other.height) - y };
}

export const round = (value: number, digits = 4): number => Number(value.toFixed(digits)) + 0;

/** The way from one angle to another, at most half a turn. */
export const turnBetween = (from: number, to: number): number => Math.atan2(Math.sin(to - from), Math.cos(to - from));

export const stage = new Stage();

placing.holder = holderFor;

/** Keeps a node where it is in the world when it gets another parent. */
placing.keep = (node, parent): NodeDef => {
  const { id, def } = node;
  const inverse = invert(stage.matrixOf(parent));
  if (inverse === null || elementOf(node) !== null) return def;
  const { a, b, c, d, tx, ty } = multiply(inverse, stage.matrixOf(id));
  const flip = a * d - b * c < 0 ? -1 : 1;
  const scale = [round(Math.hypot(a, b)), round(Math.hypot(c, d) * flip)] as const;
  const next = { position: [round(tx), round(ty)] as const, rotation: round(Math.atan2(b, a), 6) };
  const skew = round(turnBetween(Math.atan2(b, a), Math.atan2(-c * flip, d * flip)), 6);
  const { position, rotation, scale: _scale, skew: _skew, ...rest } = def;
  return {
    ...rest,
    position: isEqual(position, next.position) ? position! : next.position,
    ...(next.rotation !== 0 && { rotation: rotation === next.rotation ? rotation : next.rotation }),
    ...(def.body === undefined && (scale[0] !== 1 || scale[1] !== 1) && { scale }),
    ...(def.body === undefined && Math.abs(skew) > 1e-4 && { skew }),
  };
};

/** Shows a part of the scene that isn't in the document, such as while dragging. */
export const preview = (nodes: readonly EditNode[], id: string, change: (def: NodeDef) => NodeDef): readonly EditNode[] =>
  changeNode(nodes, id, (node) => ({ ...node, def: change(node.def) }));

export { sceneDoc };
