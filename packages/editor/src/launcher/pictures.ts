/** Makes the small pictures that the list of projects shows, and keeps the entry of the open project up to date. */
import { effect } from '@preact/signals';
import { type Affine, Color, createSceneView, type SceneView } from 'triangle/editor';
import { kindOf, type ProjectFile } from 'triangle/files';
import { state } from '../play/play.ts';
import { displayOf } from '../project/aspect.ts';
import { readModel } from '../project/nodes.ts';
import { decode, isMade, type OpenProject, PROJECT_FILE } from '../project/project.ts';
import { type Bytes, openDatabase } from '../project/store.ts';
import { firstFrame, layersLeftOut } from '../scene/frame.ts';
import { shaderFile } from '../shader/by-hand.ts';
import { startNaga } from '../shader/naga.ts';
import { Refresher } from './refresher.ts';

type Files = ReadonlyMap<string, Bytes>;

/** The largest picture. A card is about half as wide, and some screens have two pixels for one. */
const LARGEST = { width: 512, height: 288 };
/** It is drawn larger and then made small, which is smoother. */
const FINER = 2;
/** The longest that closing a project waits for its picture. */
const PATIENCE = 5000;

const NONE: ProjectFile = { format: 1, name: 'None', startScene: 'none.scene', display: { width: 16, height: 16 } };
const ORIGIN: Affine = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };

let files: Files = new Map();
let viewer: Promise<SceneView> | null = null;

async function fetch(path: string): Promise<Response> {
  if (/\.(wgsl|glsl)$/.test(path)) await startNaga();
  const made = await shaderFile(path, (each) => { const data = files.get(each); return data === undefined ? null : decode(data); }, []);
  const data = files.get(path);
  return made ?? (data === undefined ? new Response(null, { status: 404 }) : new Response(data));
}

/** One view for all pictures, since browsers allow only some canvases with WebGL at a time. */
function openViewer(): Promise<SceneView> {
  const make = (renderer: 'webgl2' | 'webgpu'): Promise<SceneView> => createSceneView({ canvas: document.createElement('canvas'), project: NONE, fetch, renderer });
  return make('webgl2').catch(() => make('webgpu'));
}

async function draw(source: Files): Promise<string | null> {
  const project = JSON.parse(decode(source.get(PROJECT_FILE)!)) as ProjectFile;
  const path = source.has(project.startScene) ? project.startScene : [...source.keys()].find((each) => kindOf(each) === 'scene');
  if (path === undefined) return null;
  const view = await (viewer ??= openViewer());
  files = source;
  try {
    view.useProject({ ...project, files: [...source.keys()].filter((each) => each !== PROJECT_FILE && !isMade(each, (file) => decode(source.get(file)!))) });
    const { nodes, ambient } = readModel(JSON.parse(decode(source.get(path)!)), 'scene', path);
    const display = displayOf(project, 'project');
    const shrink = Math.min(LARGEST.width / display.width, LARGEST.height / display.height);
    const [width, height] = [Math.max(Math.round(display.width * shrink), 1), Math.max(Math.round(display.height * shrink), 1)];
    view.background = Color.parse(project.display?.background ?? '#000000');
    view.hiddenLayers = new Set(layersLeftOut(nodes, (project.layers ?? []).map(({ name }) => name)));
    await view.show(nodes, ambient);
    const frame = firstFrame(nodes, display, (id) => view.matrixOf(id) ?? ORIGIN);
    Object.assign(view.look, { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2, scale: (width * FINER) / frame.width });
    view.resize(width * FINER, height * FINER);
    const shot = await view.capture(1, frame);
    const large = new OffscreenCanvas(shot.width, shot.height);
    large.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(shot.data.buffer), shot.width, shot.height), 0, 0);
    return await toAddress(width, height, (context) => context.drawImage(large, 0, 0, width, height));
  } catch (error) {
    // The browser may have taken the graphics card away, so the next picture gets a new view.
    viewer = null;
    view.destroy();
    throw error;
  } finally {
    files = new Map();
    // Frees what was loaded.
    if (viewer !== null) view.useProject(NONE);
  }
}

/** Makes a `data:` address of a picture. */
export async function toAddress(width: number, height: number, paint: (context: OffscreenCanvasRenderingContext2D) => void): Promise<string> {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d')!;
  context.imageSmoothingQuality = 'high';
  paint(context);
  // Safari can't write WebP and makes a PNG.
  const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.85 });
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

let last: Promise<unknown> = Promise.resolve();

/** The first scene of a project as its camera shows it, without the game running. Null for a project without scenes. */
export function pictureOf(source: Files): Promise<string | null> {
  const made = last.then(() => draw(source));
  last = made.catch(() => {});
  return made;
}

// The project that is open

const refreshers = new WeakMap<OpenProject, Refresher>();

/** While a project is open, its entry in the list gets its name, when it was changed, and a new picture now and then. */
export function keepInList(open: OpenProject): () => void {
  const { id, kind, picture } = open.info;
  const refresher = new Refresher(async () => {
    const next = await pictureOf(open.stored);
    if (next !== null) await (await openDatabase()).changeProjects([id], (now) => ({ ...now, picture: next }));
  });
  refreshers.set(open, refresher);
  let hasChanged = false;
  let looksNew = false;
  const settle = (): void => {
    if (!hasChanged || open.dirty.peek().length > 0) return;
    hasChanged = false;
    const { name, rendering } = open.settings.value.peek();
    void openDatabase().then((database) => database.changeProjects([id], (now) => ({ ...now, name, renderer: rendering?.renderer ?? 'auto', opened: Date.now() }))).catch(console.warn);
    if (looksNew) refresher.changed();
    looksNew = false;
    if (document.hidden) refresher.hurry();
  };
  const hidden = (): void => { if (document.hidden) refresher.hurry(); };
  const ends = [
    open.onChange((path) => {
      hasChanged = true;
      looksNew ||= !['script', 'sound', 'text'].includes(kindOf(path));
      settle();
    }),
    effect(() => { void open.dirty.value; settle(); }),
    effect(() => refresher.pause(state.value !== 'stopped')),
  ];
  document.addEventListener('visibilitychange', hidden);
  // The files of a folder may have changed since.
  if (picture === undefined || kind === 'folder') {
    refresher.changed();
    refresher.hurry();
  }
  return () => {
    ends.forEach((end) => end());
    refresher.stop();
    document.removeEventListener('visibilitychange', hidden);
  };
}

/** Makes the picture anew if anything has changed since the last one, before the project is closed. */
export async function finishPicture(open: OpenProject): Promise<void> {
  await Promise.race([refreshers.get(open)?.finish(), new Promise((resolve) => setTimeout(resolve, PATIENCE))]);
}
