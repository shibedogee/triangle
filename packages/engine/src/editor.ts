/** What the visual editor needs of the engine beside `triangle/player` and `triangle/files`, as `triangle/editor`. */
import { createRenderer } from './render/index.ts';
import { loadPhysics as load } from './physics/index.ts';
import type { PhysicsWorld, PhysicsWorldOptions } from './physics/types.ts';
import type { RendererPreference } from './render/types.ts';
import { Place } from './runtime/files/check.ts';
import { resolvePrefab as resolve } from './runtime/files/prefab-file.ts';
import type { ProjectFile } from './runtime/files/project-file.ts';
import type { NodeDef } from './runtime/files/scene-file.ts';
import type { Node2D } from './runtime/node.ts';
import { SceneView } from './runtime/scene-view.ts';

export { crossingOf, cutHoles, type Outline } from './outline.ts';
export { createAudio } from './audio/index.ts';
export { type Tempo, TempoMap, tempoOf } from './audio/tempo.ts';
export { LOUDEST } from './audio/bus.ts';
export { EFFECT_SETTINGS } from './audio/effects.ts';
export { fadeAt } from './audio/stream.ts';
export type { AudioSystem, BusDef, ClipDef, EffectDef, MasterDef, MixerDef, RegionDef, RegionSpan, Sounding, SyncedTrackDef, SyncedTracks, TempoChange } from './audio/types.ts';
export type { Affine } from './runtime/affine.ts';
export { exposedOptions } from './runtime/expose.ts';
export type { ExposeOptions, FieldOptions } from './runtime/expose.ts';
export { Color } from './color.ts';
export { Easing } from './easing.ts';
export { Curve, type Knot, knotOf, type PathPoint } from './curve.ts';
export { DIRECTIONS } from './runtime/files/tile-files.ts';
export { pictureInGrid } from './runtime/files/sheet-file.ts';
export {
  durationOf,
  isColorName,
  kindOfTrack,
  type TimelineAnimation,
  type TimelineEvent,
  type TimelineKey,
  type TimelineTrack,
  type TimelineValue,
  type TrackKind,
  trackName,
  valueAt,
} from './runtime/files/timeline-file.ts';
export { readShader } from './runtime/files/shader-file.ts';
export { effectModule } from './render/effects/module.ts';
export { type BindingDef, nameOf as nameOfBinding } from './runtime/input/bindings.ts';
export { apply } from './runtime/affine.ts';
export { cornersOf, invert, multiply, type NodeBox, type SceneView, type ViewNode } from './runtime/scene-view.ts';
export { type PreviewStats, type ShownBody, STEP } from './runtime/body-preview.ts';
export type { BakedMesh } from './runtime/nav-mesh.ts';
export type { Area } from './runtime/silhouette.ts';
export { typeOfScript } from './runtime/ui/elements.ts';
export * as incline from './incline.ts';

export interface EditorViewOptions {
  readonly canvas: HTMLCanvasElement;
  readonly project: ProjectFile;
  /** Returns a file of the project by its path. */
  readonly fetch: (path: string) => Promise<Response>;
  readonly renderer?: RendererPreference;
}

/** What `SceneView.usePhysics` takes, once Box2D is loaded. */
export const loadPhysics = (): Promise<(options: PhysicsWorldOptions) => PhysicsWorld<Node2D>> => load<Node2D>();

/** Shows scenes while they are edited. */
export async function createSceneView({ canvas, project, fetch, renderer = 'auto' }: EditorViewOptions): Promise<SceneView> {
  return new SceneView(
    await createRenderer(canvas, renderer, project.rendering),
    {
      fetch,
      decodeImage: (blob) => createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }),
      loadFont: async (family, bytes) => {
        const font = await new FontFace(family, bytes).load();
        document.fonts.add(font);
        return { family, remove: () => document.fonts.delete(font) };
      },
      createCanvas: () => new OffscreenCanvas(1, 1),
    },
    project,
  );
}

/** Replaces the prefabs in a description, on all levels, by what is in them. `place` is for messages. */
export function resolvePrefab(def: NodeDef, place: string, find: (path: string) => NodeDef): NodeDef {
  return resolve(def, new Place(place), find);
}
