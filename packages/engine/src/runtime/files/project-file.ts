import type { BusDef, ClipDef, DuckDef, EffectDef, MixerDef } from '../../audio/types.ts';
import type { RendererPreference, TextureFilter } from '../../render/types.ts';
import {
  arrayOf,
  byKind,
  type Check,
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

/** Several keys can do the same. All of them are values of `KeyboardEvent.code`. */
export interface ButtonActionDef {
  readonly kind: 'button';
  readonly keys?: readonly string[];
  /**
   * Buttons of the standard gamepad: 0 to 3 are the bottom, right, left and top button, 4 to 7
   * the shoulders, 9 is start, and 12 to 15 are up, down, left and right.
   */
  readonly gamepadButtons?: readonly number[];
}

export interface AxisActionDef {
  readonly kind: 'axis';
  /** Keys for -1, which is left or up. */
  readonly negative?: readonly string[];
  /** Keys for 1, which is right or down. */
  readonly positive?: readonly string[];
  /** Of the standard gamepad: 0 and 1 are x and y of the left stick, 2 and 3 of the right one. */
  readonly gamepadAxis?: number;
}

export type InputAction = ButtonActionDef | AxisActionDef;

export interface LayerDef {
  readonly name: string;
  /** Nodes on a layer start at this z. Higher is drawn later. */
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
  };
  readonly rendering?: {
    /** Default `auto`. */
    readonly renderer?: RendererPreference;
    /** Default `nearest`. */
    readonly textureFilter?: TextureFilter;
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
    /** The mixer. "Music" and "SFX" are always there. */
    readonly buses?: Readonly<Record<string, BusDef>>;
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
  readonly display: {
    readonly width: number;
    readonly height: number;
    /** 0xRRGGBB. */
    readonly background: number;
  };
  readonly rendering: {
    readonly renderer: RendererPreference;
    readonly textureFilter: TextureFilter;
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

const keyCode: Check = (value, at) => {
  // The full list of codes is long and grows, but none of them is a single character like "a".
  if (typeof value !== 'string' || !/^[A-Z][A-Za-z0-9]+$/.test(value)) {
    at.fail('must be a KeyboardEvent.code such as "KeyA", "ArrowLeft" or "Space"');
  }
};

const checkBus = object<BusDef>({
  volume: optional(fraction),
  maxVoices: optional(integer(1, Infinity)),
  effects: optional(
    arrayOf(
      byKind({
        reverb: object<Extract<EffectDef, { kind: 'reverb' }>>({
          kind: text,
          size: optional(fraction),
          mix: optional(fraction),
        }),
        delay: object<Extract<EffectDef, { kind: 'delay' }>>({
          kind: text,
          time: optional(positive),
          feedback: optional(fraction),
          mix: optional(fraction),
        }),
      }),
    ),
  ),
  duck: optional(
    object<DuckDef>({
      by: text,
      db: optional(notNegative),
      attack: optional(notNegative),
      release: optional(notNegative),
    }),
  ),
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
    }),
  ),
  rendering: optional(
    object<NonNullable<ProjectFile['rendering']>>({
      renderer: optional(oneOf('auto', 'webgpu', 'webgl2')),
      textureFilter: optional(oneOf('nearest', 'linear')),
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
      clips: optional(record(object<ClipDef>({ bus: optional(text) }))),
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
              keys: optional(arrayOf(keyCode)),
              gamepadButtons: optional(arrayOf(integer(0, 16))),
            }),
            axis: object<AxisActionDef>({
              kind: text,
              negative: optional(arrayOf(keyCode)),
              positive: optional(arrayOf(keyCode)),
              gamepadAxis: optional(integer(0, 3)),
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
  const buses: Readonly<Record<string, BusDef>> = { Music: {}, SFX: {}, ...audio?.buses };
  const checkName = (name: string | undefined, place: Place): void => {
    if (name !== undefined && !Object.hasOwn(buses, name)) {
      place.fail(`is "${name}", but the buses are: ${Object.keys(buses).join(', ')}`);
    }
  };
  for (const [path, { bus }] of Object.entries(clips)) {
    checkName(bus, at.key('clips').key(path).key('bus'));
  }
  for (const [name, { duck }] of Object.entries(buses)) {
    const place = at.key('buses').key(name).key('duck').key('by');
    checkName(duck?.by, place);
    // Sound that goes round in a circle is silent in browsers.
    const passed = new Set([name]);
    for (let by = duck?.by; by !== undefined; by = buses[by]?.duck?.by) {
      if (passed.has(by)) place.fail(`leads back to "${by}"`);
      passed.add(by);
    }
  }
  return { clips, buses };
}

/** Checks a parsed project file and fills in the default values. `file` is for messages. */
export function readProject(json: unknown, file = 'project.triangle'): Project {
  const at = new Place(file);
  checkProject(json, at);
  const project = json as ProjectFile;
  const { name, startScene, display, rendering, world, audio, input } = project;
  const layers = new Map<string, Required<Omit<LayerDef, 'name'>>>();
  for (const [index, { name, z, sortBy = 'z' }] of (project.layers ?? []).entries()) {
    if (layers.has(name)) at.key('layers').index(index).key('name').fail(`"${name}" is used twice`);
    layers.set(name, { z, sortBy });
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
    },
    rendering: {
      renderer: rendering?.renderer ?? 'auto',
      textureFilter: rendering?.textureFilter ?? 'nearest',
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
