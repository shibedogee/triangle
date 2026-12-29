import { EFFECT_SETTINGS } from '../../audio/effects.ts';
import type { BusDef, ClipDef, DuckDef, MasterDef, MixerDef, RegionDef } from '../../audio/types.ts';
import type { RendererPreference, TextureFilter } from '../../render/types.ts';
import { type AspectRules, CROP_LIMIT, MOST_CROP } from '../aspect.ts';
import { asDrawOrder } from '../draw-order.ts';
import { tempoOf, TempoMap } from '../../audio/tempo.ts';
import { type AxisBindings, axisChecks, type BindingDef, checkBindings } from '../input/bindings.ts';
import {
  arrayOf,
  between,
  boolean,
  byKind,
  color,
  fraction,
  integer,
  notNegative,
  number,
  object,
  oneOf,
  optional,
  pair,
  Place,
  parseColor,
  positive,
  record,
  text,
} from './check.ts';

export interface ButtonActionDef {
  readonly kind: 'button';
  /** Each of them is enough. */
  readonly bindings?: readonly BindingDef[];
}

export interface AxisActionDef extends AxisBindings<BindingDef> {
  readonly kind: 'axis';
}

export type InputAction = ButtonActionDef | AxisActionDef;

export interface LayerDef {
  readonly name: string;
  /** Nodes on a layer start at this z. Higher is drawn later. It is rounded, as that of a node. */
  readonly z: number;
  /** `y` draws nodes that are lower on the screen later, for games seen from above. Default `z`. */
  readonly sortBy?: 'z' | 'y';
}

/** What `project.triangle` holds, as JSON. */
export interface ProjectFile {
  readonly format: 1;
  readonly name: string;
  /** Default `1.0`. Saved games remember it. */
  readonly version?: string;
  /**
   * Keeps the saved games of this game apart from those of others on the same site. By default its
   * name, so a game without an id loses them when it gets another name.
   */
  readonly id?: string;
  /** Path of the first scene. Paths in game files start at the folder of the project. */
  readonly startScene: string;
  readonly display?: {
    /** The size of the picture in pixels at zoom 1. Default 1280 x 720. */
    readonly width?: number;
    readonly height?: number;
    /** `#RRGGBB`. Default black. */
    readonly background?: string;
    /**
     * `forced` keeps the shape of the resolution on every screen, with black edges beside it.
     * `adaptive` takes the shape of the screen, and shows about the same amount of the world on each.
     * Default `forced`.
     */
    readonly aspect?: AspectRules['aspect'];
    /**
     * With `adaptive`: the part of the height that the top and bottom may each lose on a wider screen,
     * and of the width at the sides on a narrower one. 0 to 0.25, default 0.07.
     */
    readonly cropLimit?: number;
    /**
     * With `adaptive`: `black` puts black edges beside the picture on screens that would need to lose
     * more, and `extend` shows more of the world there. Default `black`.
     */
    readonly beyondLimit?: AspectRules['beyondLimit'];
    /**
     * Makes each pixel of the game 1, 2, 3 or more whole pixels of the screen, with black edges around
     * the rest. With `adaptive`, the picture first uses the rest to show more. Default `pixelArt`.
     */
    readonly wholeScale?: boolean;
  };
  readonly rendering?: {
    /** Default `auto`. */
    readonly renderer?: RendererPreference;
    /** Default `nearest`. */
    readonly textureFilter?: TextureFilter;
    /**
     * For games made of pixels: sharp pixels, drawn on whole pixels, on a picture that is made larger by
     * whole numbers. It turns on `snapToPixels` and `display.wholeScale` wherever these are left out, and
     * `textureFilter` is `nearest` anyway. Default false.
     */
    readonly pixelArt?: boolean;
    /**
     * Draws everything on whole pixels of the images, `world.pixelsPerMeter` of which make a meter. The
     * nodes themselves still move smoothly. Default `pixelArt`.
     */
    readonly snapToPixels?: boolean;
  };
  readonly world?: {
    /** How many pixels of an image, or of the picture at zoom 1, make a meter. Default 32. */
    readonly pixelsPerMeter?: number;
    /** m/s². Default [0, 9.81]: y points down. */
    readonly gravity?: readonly [number, number];
    /** Default 4. */
    readonly subSteps?: number;
  };
  readonly layers?: readonly LayerDef[];
  readonly text?: {
    /** The font of texts that name none: a font file, or a font that the browser knows. */
    readonly font?: string;
  };
  /** All files of the game. Exports fill it in, so that a file can be found by its name alone. */
  readonly files?: readonly string[];
  readonly audio?: {
    /** The sounds of the game by path. Scripts can play only these. */
    readonly clips?: Readonly<Record<string, ClipDef>>;
    /** The mixer. "Music" and "SFX" are always there. All lead to "Master", the only one with a `ceiling`. */
    readonly buses?: Readonly<Record<string, BusDef & MasterDef>>;
  };
  readonly input?: {
    readonly actions?: Readonly<Record<string, InputAction>>;
  };
}

/** A checked project with nothing left out. */
export interface Project {
  readonly name: string;
  readonly version: string;
  readonly id: string;
  readonly startScene: string;
  readonly display: AspectRules & {
    /** 0xRRGGBB. */
    readonly background: number;
  };
  readonly rendering: {
    readonly renderer: RendererPreference;
    readonly textureFilter: TextureFilter;
    readonly snapToPixels: boolean;
  };
  readonly world: {
    readonly pixelsPerMeter: number;
    readonly gravity: readonly [number, number];
    readonly subSteps: number;
  };
  readonly layers: ReadonlyMap<string, Required<Omit<LayerDef, 'name'>>>;
  readonly text: { readonly font: string };
  readonly files: readonly string[];
  readonly audio: MixerDef;
  readonly actions: Readonly<Record<string, InputAction>>;
}

/** The settings of an effect in the file have the same limits as in scripts. */
const checkEffect = byKind(
  Object.fromEntries(
    Object.entries(EFFECT_SETTINGS).map(([kind, settings]) => {
      const checks = Object.entries(settings).map(([name, [, min, max]]) => [name, optional(between(min, max))]);
      return [kind, object({ kind: text, enabled: optional(boolean), ...Object.fromEntries(checks) })];
    }),
  ),
);

const checkBus = object<BusDef & MasterDef>({
  volume: optional(fraction),
  ceiling: optional(between(EFFECT_SETTINGS.limiter.ceiling![1], EFFECT_SETTINGS.limiter.ceiling![2])),
  maxVoices: optional(integer(1, Infinity)),
  effects: optional(arrayOf(checkEffect)),
  duck: optional(
    object<DuckDef>({
      by: text,
      db: optional(notNegative),
      attack: optional(notNegative),
      release: optional(notNegative),
    }),
  ),
});

const checkClip = object<ClipDef>({
  bus: optional(text),
  bpm: optional(positive),
  beatsPerBar: optional(integer(1, Infinity)),
  firstBeat: optional(notNegative),
  tempoChanges: optional(
    arrayOf(
      object<{ beat?: number; time?: number; bpm: number; beatsPerBar?: number }>({
        ...{ beat: optional(notNegative), time: optional(notNegative) },
        ...{ bpm: positive, beatsPerBar: optional(integer(1, Infinity)) },
      }),
    ),
  ),
  regions: optional(record(object<RegionDef>({ from: notNegative, to: positive, event: optional(text), color: optional(color) }))),
});

const checkProject = object<ProjectFile>({
  format: oneOf(1),
  name: text,
  version: optional(text),
  id: optional(text),
  startScene: text,
  display: optional(
    object<NonNullable<ProjectFile['display']>>({
      width: optional(positive),
      height: optional(positive),
      background: optional(color),
      aspect: optional(oneOf('forced', 'adaptive')),
      cropLimit: optional(between(0, MOST_CROP)),
      beyondLimit: optional(oneOf('black', 'extend')),
      wholeScale: optional(boolean),
    }),
  ),
  rendering: optional(
    object<NonNullable<ProjectFile['rendering']>>({
      renderer: optional(oneOf('auto', 'webgpu', 'webgl2')),
      textureFilter: optional(oneOf('nearest', 'linear')),
      pixelArt: optional(boolean),
      snapToPixels: optional(boolean),
    }),
  ),
  world: optional(
    object<NonNullable<ProjectFile['world']>>({
      pixelsPerMeter: optional(positive),
      gravity: optional(pair(number)),
      subSteps: optional(integer(1, Infinity)),
    }),
  ),
  layers: optional(
    arrayOf(object<LayerDef>({ name: text, z: number, sortBy: optional(oneOf('z', 'y')) })),
  ),
  text: optional(object<NonNullable<ProjectFile['text']>>({ font: optional(text) })),
  files: optional(arrayOf(text)),
  audio: optional(
    object<NonNullable<ProjectFile['audio']>>({
      clips: optional(record(checkClip)),
      buses: optional(record(checkBus)),
    }),
  ),
  input: optional(
    object<NonNullable<ProjectFile['input']>>({
      actions: optional(
        record(
          byKind({
            button: object<ButtonActionDef>({
              kind: text,
              bindings: optional(checkBindings),
            }),
            axis: object<AxisActionDef>({
              kind: text,
              ...axisChecks,
            }),
          }),
        ),
      ),
    }),
  ),
});

/** Fills in the two buses that are always there, and checks the names of buses. */
function readMixer(audio: ProjectFile['audio'], at: Place): MixerDef {
  const clips = audio?.clips ?? {};
  const { Master: master = {}, ...others } = audio?.buses ?? {};
  const buses: Readonly<Record<string, BusDef & MasterDef>> = { Music: {}, SFX: {}, ...others };
  const checkName = (name: string | undefined, place: Place): void => {
    if (name !== undefined && !Object.hasOwn(buses, name)) {
      place.fail(`is "${name}", but the buses are: ${Object.keys(buses).join(', ')}`, undefined, { kind: 'bus', name, known: Object.keys(buses) });
    }
  };
  for (const [path, clip] of Object.entries(clips)) {
    const place = at.key('clips').key(path);
    checkName(clip.bus, place.key('bus'));
    for (const [name, { from, to }] of Object.entries(clip.regions ?? {})) {
      if (to <= from) place.key('regions').key(name).key('to').fail(`is ${to}, but the region begins at ${from}`);
    }
    if (clip.tempoChanges === undefined) continue;
    if (clip.bpm === undefined) place.key('tempoChanges').fail('needs the "bpm" that the clip begins with');
    try {
      new TempoMap(tempoOf(clip)!);
    } catch (error) {
      place.key('tempoChanges').fail(`has a mistake: ${(error as Error).message}`);
    }
  }
  for (const key of ['maxVoices', 'duck'] as const) {
    if (master[key] !== undefined) at.key('buses').key('Master').key(key).fail('is only for the buses that lead to it');
  }
  for (const [name, { duck, ceiling }] of Object.entries(buses)) {
    if (ceiling !== undefined) at.key('buses').key(name).key('ceiling').fail('is only for "Master". Add a limiter to its effects');
    const place = at.key('buses').key(name).key('duck').key('by');
    checkName(duck?.by, place);
    // Sound that goes round in a circle is silent in browsers.
    const passed = new Set([name]);
    for (let by = duck?.by; by !== undefined; by = buses[by]?.duck?.by) {
      if (passed.has(by)) place.fail(`leads back to "${by}"`);
      passed.add(by);
    }
  }
  return { clips, buses, master };
}

/** Checks a parsed project file and fills in the default values. `file` is for messages. */
export function readProject(json: unknown, file = 'project.triangle'): Project {
  const at = new Place(file);
  checkProject(json, at);
  const project = json as ProjectFile;
  const { name, startScene, display, rendering, world, audio, input } = project;
  const pixelArt = rendering?.pixelArt ?? false;
  const layers = new Map<string, Required<Omit<LayerDef, 'name'>>>();
  for (const [index, { name, z, sortBy = 'z' }] of (project.layers ?? []).entries()) {
    if (layers.has(name)) at.key('layers').index(index).key('name').fail(`"${name}" is used twice`);
    layers.set(name, { z: asDrawOrder(z), sortBy });
  }
  return {
    name,
    version: project.version ?? '1.0',
    id: project.id ?? name,
    startScene,
    display: {
      width: display?.width ?? 1280,
      height: display?.height ?? 720,
      background: parseColor(display?.background ?? '#000000'),
      aspect: display?.aspect ?? 'forced',
      cropLimit: display?.cropLimit ?? CROP_LIMIT,
      beyondLimit: display?.beyondLimit ?? 'black',
      wholeScale: display?.wholeScale ?? pixelArt,
    },
    rendering: {
      renderer: rendering?.renderer ?? 'auto',
      textureFilter: rendering?.textureFilter ?? 'nearest',
      snapToPixels: rendering?.snapToPixels ?? pixelArt,
    },
    world: {
      pixelsPerMeter: world?.pixelsPerMeter ?? 32,
      gravity: world?.gravity ?? [0, 9.81],
      subSteps: world?.subSteps ?? 4,
    },
    layers,
    text: { font: project.text?.font ?? 'sans-serif' },
    files: project.files ?? [],
    audio: readMixer(audio, at.key('audio')),
    actions: input?.actions ?? {},
  };
}
