/** What the inspector knows about nodes: the settings of their parts and of elements, with limits and first values. */
import { isUiType, type NodeDef, type UiType } from 'triangle/files';
import type { IconName } from './ui/icons.ts';

export type PartName =
  | 'sprite' | 'text' | 'drawing' | 'animator' | 'body' | 'mover' | 'camera' | 'audio' | 'particles' | 'trail'
  | 'tilemap' | 'parallax' | 'light' | 'occluder' | 'pointer' | 'navmesh' | 'agent' | 'path' | 'follower' | 'timeline';

export type FieldKind =
  | 'number' | 'pair' | 'text' | 'multiline' | 'boolean' | 'choice' | 'color' | 'file' | 'node' | 'ramp' | 'colors'
  | 'loop' | 'rect' | 'layer' | 'bus' | 'region' | 'animation' | 'slice' | 'category' | 'categories' | 'font' | 'edges' | 'layers' | 'order';

export interface Field {
  readonly key: string;
  readonly label: string;
  readonly kind: FieldKind;
  /** What the engine uses if the file says nothing. */
  readonly default?: unknown;
  readonly unit?: string;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly choices?: readonly string[];
  /** The choices are words of the engine, which are shown like others: `nineSlice` as "Nine slice". */
  readonly named?: boolean;
  /** Decimals that are always shown. */
  readonly digits?: number;
  /** For `node`: only nodes with this part. */
  readonly part?: PartName;
  /** For `node`: names as short as they can be from the node itself, as the engine looks near it first. */
  readonly near?: boolean;
  /** Kinds of files, as `kindOf` names them. */
  readonly accept?: readonly string[];
  readonly tip?: string;
  /** Leaves the field out while this is false for the part. */
  readonly when?: (part: Readonly<Record<string, unknown>>) => boolean;
}

export interface PartInfo {
  readonly label: string;
  readonly group: 'Drawing' | 'Physics' | 'Sound' | 'Logic';
  readonly about: string;
  readonly icon: IconName;
  readonly fields: readonly Field[];
  /** What a new one starts with. `file` is one that was dropped or chosen. */
  readonly create: (file?: string) => object;
  /** A file that it can't do without. */
  readonly needs?: readonly string[];
}

const BLENDS = ['normal', 'add', 'multiply', 'screen', 'overlay', 'erase'];
const number = (key: string, label: string, fallback: number, more: Partial<Field> = {}): Field =>
  ({ key, label, kind: 'number', default: fallback, ...more });
const boolean = (key: string, label: string, fallback: boolean, more: Partial<Field> = {}): Field =>
  ({ key, label, kind: 'boolean', default: fallback, ...more });
const color = (key: string, label: string, fallback = '#ffffff'): Field => ({ key, label, kind: 'color', default: fallback });
const choice = (key: string, label: string, choices: readonly string[], fallback: string, more: Partial<Field> = {}): Field =>
  ({ key, label, kind: 'choice', choices, named: true, default: fallback, ...more });
const file = (key: string, label: string, accept: string, more: Partial<Field> = {}): Field => ({ key, label, kind: 'file', accept: [accept], ...more });
const ramp = (key: string, label: string, fallback: unknown, more: Partial<Field> = {}): Field =>
  ({ key, label, kind: 'ramp', default: fallback, ...more });
const blend = choice('blend', 'Blend', BLENDS, 'normal');
const alpha = number('alpha', 'Opacity', 1, { min: 0, max: 1, step: 0.05 });

export const PARTS: Readonly<Record<PartName, PartInfo>> = {
  sprite: {
    label: 'Sprite', group: 'Drawing', about: 'Shows a texture or animation', icon: 'sprite', needs: ['texture'],
    create: (texture) => ({ texture }),
    fields: [
      file('texture', 'Texture', 'texture'), color('tint', 'Tint'), boolean('flipX', 'Flip X', false), boolean('flipY', 'Flip Y', false),
      { key: 'frame', label: 'Part of image', kind: 'slice', tip: 'A slice of the .sheet file beside the image' },
      { key: 'size', label: 'Size', kind: 'pair', unit: 'm', min: 0.01, step: 0.1, tip: 'By default from the pixels of the image' },
      { key: 'anchor', label: 'Anchor', kind: 'pair', default: [0.5, 0.5], min: 0, max: 1, step: 0.05 }, alpha, blend,
      choice('fit', 'Fit', ['stretch', 'tile', 'nineSlice', 'nineTile'], 'stretch'),
      { key: 'edges', label: 'Edges', kind: 'edges', unit: 'px', when: ({ fit }) => fit === 'nineSlice' || fit === 'nineTile' },
      file('normalMap', 'Normal map', 'texture', { tip: 'An image laid out like the texture, whose colors say which way the surface faces. Lights use it. Green is up' }),
    ],
  },
  text: {
    label: 'Text', group: 'Drawing', about: 'Words in the world, also in a bitmap font', icon: 'text', create: () => ({ text: 'Text' }),
    fields: [
      { key: 'text', label: 'Text', kind: 'multiline' }, { key: 'font', label: 'Font', kind: 'font' },
      number('size', 'Line height', 0.5, { unit: 'm', min: 0.01, step: 0.1 }), color('color', 'Color'),
      { key: 'visibleLetters', label: 'Letters shown', kind: 'number', min: 0, step: 1, tip: 'All of them if it is empty. A timeline can type them one after the other' },
      choice('align', 'Align', ['left', 'center', 'right'], 'center'), { key: 'wrap', label: 'Wrap at', kind: 'number', unit: 'm', min: 0.1, step: 0.5 },
    ],
  },
  tilemap: {
    label: 'Tile map', group: 'Drawing', about: 'A grid of tiles to paint', icon: 'tilemap', create: (map) => (map ? { map } : {}),
    fields: [
      file('map', 'Map', 'json'), boolean('collides', 'Solid tiles', true), { key: 'category', label: 'Category', kind: 'category', default: 'Default' },
      { key: 'collidesWith', label: 'Collides with', kind: 'categories' },
      number('friction', 'Friction', 0.4, { min: 0, step: 0.05 }), number('bounce', 'Bounce', 0, { min: 0, step: 0.05 }), color('tint', 'Tint'), alpha, blend,
    ],
  },
  particles: {
    label: 'Particles', group: 'Drawing', about: 'Smoke, sparks, rain', icon: 'particles', create: () => ({}),
    fields: [
      file('texture', 'Texture', 'texture'), boolean('active', 'Active', true), number('rate', 'Rate', 20, { unit: '/s', min: 0 }),
      number('burst', 'Burst', 0, { min: 0, step: 1 }), boolean('gpu', 'On the graphics card', false, { tip: 'The graphics card moves the particles, so that there can be very many. They look the same' }),
      number('max', 'At most', 500, { min: 1, max: 100_000, step: 10, when: ({ gpu }) => gpu !== true }), number('max', 'At most', 500, { min: 1, max: 1_000_000, step: 10, when: ({ gpu }) => gpu === true }), { key: 'duration', label: 'Duration', kind: 'number', unit: 's', min: 0.01 },
      ramp('lifetime', 'Lifetime', 1, { unit: 's', min: 0.01 }), ramp('speed', 'Speed', 1, { unit: 'm/s' }), ramp('angle', 'Direction', [0, 2 * Math.PI], { unit: '°' }),
      { key: 'acceleration', label: 'Acceleration', kind: 'pair', default: [0, 0], unit: 'm/s²' }, ramp('spin', 'Spin', 0, { unit: 'rad/s' }),
      ramp('size', 'Size over life', 0.2, { unit: 'm', min: 0 }), { key: 'color', label: 'Color over life', kind: 'colors' },
      ramp('alpha', 'Opacity over life', [1, 0], { min: 0, max: 1, step: 0.05 }), blend, choice('space', 'Space', ['world', 'node'], 'world'), boolean('destroyWhenDone', 'Remove when done', false),
    ],
  },
  trail: {
    label: 'Trail', group: 'Drawing', about: 'A ribbon behind a moving node', icon: 'trail', create: () => ({}),
    fields: [
      number('lifetime', 'Lifetime', 0.5, { unit: 's', min: 0.01, step: 0.1 }), ramp('width', 'Width', [0.2, 0], { unit: 'm', min: 0 }), { key: 'color', label: 'Colors', kind: 'colors' },
      ramp('alpha', 'Opacity', [1, 0], { min: 0, max: 1, step: 0.05 }), file('texture', 'Texture', 'texture'), blend,
    ],
  },
  drawing: {
    label: 'Drawing', group: 'Drawing', about: 'Shapes that a script draws', icon: 'drawing', create: () => ({}), fields: [alpha, blend],
  },
  parallax: {
    label: 'Parallax', group: 'Drawing', about: 'Moves slower than the world, as if far away', icon: 'parallax', create: () => ({}),
    fields: [
      { key: 'factor', label: 'Factor', kind: 'pair', default: [0.5, 0.5], step: 0.05, tip: '1 moves with the world, 0 stays with the camera' },
      choice('repeat', 'Repeat', ['none', 'x', 'y', 'both'], 'none'), { key: 'drift', label: 'Drift', kind: 'pair', default: [0, 0], unit: 'm/s', step: 0.1 },
    ],
  },
  light: {
    label: 'Light', group: 'Drawing', about: 'Lights up a scene with ambient light', icon: 'light', create: () => ({}),
    fields: [
      choice('kind', 'Kind', ['point', 'cone', 'directional'], 'point', { tip: 'A point shines all around, and a cone to the right side of the node. Directional light is like the sun: it is everywhere, and goes to the right side of the node' }), color('color', 'Color'), number('intensity', 'Intensity', 1, { min: 0, step: 0.1 }),
      number('radius', 'Radius', 5, { unit: 'm', min: 0.1, when: ({ kind }) => kind !== 'directional' }), number('height', 'Height', 1, { unit: 'm', min: 0, step: 0.1, tip: 'How far it is in front of the picture. The lower, the more the bumps of a normal map show. Directional light comes in at 45° with 1, and flatter with less' }),
      number('angle', 'Cone', 0.8, { unit: '°', min: 0.01, when: ({ kind }) => kind === 'cone' }), boolean('shadows', 'Shadows', false, { tip: 'Whatever has an Occluder casts one' }),
    ],
  },
  occluder: { label: 'Occluder', group: 'Drawing', about: 'Casts a shadow of the body, the solid tiles or the picture', icon: 'occluder', create: () => ({}), fields: [] },
  camera: {
    label: 'Camera', group: 'Drawing', about: 'Decides what the player sees', icon: 'camera', create: () => ({}),
    fields: [
      number('zoom', 'Zoom', 1, { min: 0.01, step: 0.1 }), { key: 'follow', label: 'Follow', kind: 'node' }, number('smoothing', 'Smoothing', 0, { unit: 's', min: 0, step: 0.05 }),
      { key: 'deadZone', label: 'Dead zone', kind: 'pair', default: [0, 0], unit: 'm', min: 0 }, { key: 'limits', label: 'Limits', kind: 'rect', unit: 'm' },
      { key: 'layers', label: 'Shows', kind: 'layers', tip: 'The layers that this camera shows. What is on no layer is only seen with “all”' },
    ],
  },
  animator: {
    label: 'Animator', group: 'Drawing', about: 'Plays the animations of the sprite', icon: 'animator', create: () => ({}),
    fields: [file('source', 'Animations', 'sheet'), { key: 'autoplay', label: 'Starts with', kind: 'animation' }],
  },
  timeline: {
    label: 'Timeline', group: 'Logic', about: 'Changes anything over time, such as a door that opens', icon: 'timeline', create: () => ({}), fields: [],
  },
  body: {
    label: 'Physics body', group: 'Physics', about: 'Falls, collides and can be pushed', icon: 'body',
    create: () => ({ shapes: [{ kind: 'box', width: 1, height: 1 }] }),
    fields: [
      choice('type', 'Type', ['dynamic', 'static', 'kinematic'], 'dynamic'),
      boolean('fixedRotation', 'Fixed rotation', false), boolean('bullet', 'Bullet', false, { tip: 'Extra checks, so that a small fast body can’t pass through a moving one' }), boolean('canSleep', 'Can sleep', true),
      number('gravityScale', 'Gravity scale', 1, { step: 0.1 }), number('linearDamping', 'Damping', 0, { min: 0, step: 0.1 }), number('angularDamping', 'Turn damping', 0, { min: 0, step: 0.1 }),
    ],
  },
  mover: {
    label: 'Mover', group: 'Physics', about: 'Walks along walls and slopes without a body', icon: 'mover', create: () => ({}),
    fields: [
      number('radius', 'Radius', 0.4, { unit: 'm', min: 0.01, step: 0.05 }), number('height', 'Height', 1.6, { unit: 'm', min: 0.02, step: 0.1 }), number('maxSlope', 'Steepest slope', 0.8, { unit: '°', min: 0 }),
      number('snap', 'Snap to ground', 0.1, { unit: 'm', min: 0, step: 0.05 }), { key: 'collidesWith', label: 'Stopped by', kind: 'categories' },
    ],
  },
  path: {
    label: 'Path', group: 'Logic', about: 'A line that others can follow, straight or curved', icon: 'path-node', create: () => ({ points: [[-2, 0], [2, 0]] }),
    fields: [boolean('closed', 'Closed', false, { tip: 'Goes from the last point back to the first' })],
  },
  follower: {
    label: 'Path follower', group: 'Logic', about: 'Goes along a path, as a guard or a lift does', icon: 'follower', create: () => ({ loop: 'pingPong' }),
    fields: [
      { key: 'path', label: 'Path', kind: 'node', part: 'path', near: true, tip: 'The node with the path. If empty, the one above' }, number('speed', 'Speed', 2, { unit: 'm/s', step: 0.1, tip: 'Below 0 it goes backwards' }),
      number('progress', 'Start', 0, { min: 0, max: 1, step: 0.01, tip: 'From 0 to 1. In the scene, drag the node along the path' }), { key: 'loop', label: 'At the end', kind: 'loop', default: true },
      boolean('rotate', 'Turn along', false, { tip: 'Turns the node the way the path goes' }), boolean('active', 'Active', true),
    ],
  },
  navmesh: {
    label: 'Navigation mesh', group: 'Logic', about: 'The ground that characters walk on, without the walls', icon: 'navmesh', create: () => ({ area: [[-5, -3], [5, -3], [5, 3], [-5, 3]] }),
    fields: [
      number('clearance', 'Clearance', 0.3, { unit: 'm', min: 0, step: 0.05, tip: 'How far ways stay away from walls. About half as much as the characters are wide' }),
      { key: 'blockedBy', label: 'Blocked by', kind: 'categories', tip: 'Only static bodies and solid tiles are in the way' },
    ],
  },
  agent: {
    label: 'Path finder', group: 'Logic', about: 'Finds its way to a place, around walls', icon: 'agent', create: () => ({}),
    fields: [{ key: 'chase', label: 'Chases', kind: 'node', near: true, tip: 'Goes after this node from the start. If it is empty, a script says where to go' }, number('speed', 'Speed', 3, { unit: 'm/s', min: 0 }), number('arriveDistance', 'Arrives within', 0.1, { unit: 'm', min: 0, step: 0.05 })],
  },
  audio: {
    label: 'Audio emitter', group: 'Sound', about: 'Plays a sound at its place', icon: 'emitter', needs: ['sound'], create: (clip) => ({ clip }),
    fields: [
      file('clip', 'Clip', 'sound'), { key: 'bus', label: 'Bus', kind: 'bus' }, { key: 'region', label: 'Region', kind: 'region', tip: 'Plays only this part of the clip. Parts are marked in the Audio sheet' }, number('volume', 'Volume', 1, { min: 0, max: 1, step: 0.05 }), number('pitch', 'Pitch', 1, { min: 0.01, step: 0.05 }),
      boolean('loop', 'Loop', false), boolean('autoplay', 'Autoplay', false), boolean('spatial', 'Quieter far away', true),
      number('minDistance', 'Full up to', 2, { unit: 'm', min: 0, when: ({ spatial }) => spatial !== false }), number('maxDistance', 'Silent from', 20, { unit: 'm', min: 0, when: ({ spatial }) => spatial !== false }),
    ],
  },
  pointer: {
    label: 'Pointer area', group: 'Logic', about: 'Reacts to clicks and drags', icon: 'pointer', create: () => ({}),
    fields: [choice('area', 'Area', ['sprite', 'body'], 'sprite'), boolean('draggable', 'Draggable', false), { key: 'cursor', label: 'Cursor', kind: 'text', default: 'pointer' }],
  },
};

export const PART_ORDER = Object.keys(PARTS) as PartName[];

/** The parts that a description has. The `text` of an element is no part, but its words. */
export const partsOf = (def: Partial<NodeDef>): PartName[] => PART_ORDER.filter((name) => typeof def[name] === 'object');

// Elements of the user interface

export interface ElementInfo {
  readonly label: string;
  readonly icon: IconName;
  readonly about: string;
  /** What fits this kind, beside its place and size. */
  readonly fields: readonly Field[];
  /** What a new one starts with. */
  readonly create: Partial<NodeDef>;
}

/** Those of all elements that say where they are. */
export const ELEMENT_PLACE = {
  anchor: choice('anchor', 'Anchor', ['topLeft', 'top', 'topRight', 'left', 'center', 'right', 'bottomLeft', 'bottom', 'bottomRight', 'fill'], 'topLeft', { tip: 'The side of the screen, or of the element above, that it holds on to' }),
  x: number('x', 'Position X', 0, { unit: 'px', step: 1 }),
  y: number('y', 'Position Y', 0, { unit: 'px', step: 1 }),
  width: { key: 'width', label: 'Width', kind: 'number', unit: 'px', min: 0, step: 1 },
  height: { key: 'height', label: 'Height', kind: 'number', unit: 'px', min: 0, step: 1 },
} as const satisfies Readonly<Record<string, Field>>;

const words: readonly Field[] = [
  { key: 'text', label: 'Text', kind: 'multiline' }, { key: 'font', label: 'Font', kind: 'font' },
  number('fontSize', 'Font size', 24, { unit: 'px', min: 1, step: 1 }), color('color', 'Color'),
];
const align = (fallback: string): Field => choice('align', 'Text align', ['left', 'center', 'right'], fallback);
const gap = (about = 'Gap', tip?: string): Field => number('gap', about, 0, { unit: 'px', min: 0, step: 1, ...(tip && { tip }) });
const autofocus = boolean('autofocus', 'Has the focus first', false, { tip: 'Keys and the gamepad go to it as soon as it is there' });
const isImage = (background: unknown): boolean => typeof background === 'string' && !background.startsWith('#');
/** `background`, `corner` and `padding` are what the engine uses if the file says nothing. */
const box = (background?: string, corner = 0, padding = 0): readonly Field[] => [
  { key: 'background', label: 'Background', kind: 'file', accept: ['texture', 'color'], ...(background && { default: background }) },
  { key: 'edge', label: 'Edge', kind: 'number', unit: 'px', min: 0, step: 1, when: (def) => isImage(def.background), tip: 'How much of each side of the image is not stretched. By default a third' },
  number('corner', 'Corner', corner, { unit: 'px', min: 0, step: 1, when: (def) => !isImage(def.background) }), number('padding', 'Padding', padding, { unit: 'px', min: 0, step: 1 }),
];
const range: readonly Field[] = [number('value', 'Value', 0, { step: 0.05 }), number('min', 'Smallest', 0), number('max', 'Largest', 1)];

/** The kinds of elements, in the order in which they are offered. */
export const ELEMENTS: Readonly<Record<UiType, ElementInfo>> = {
  Label: { label: 'Label', icon: 'ui-label', about: 'Words on the screen', create: { text: 'Label' }, fields: [...words, align('left'), ...box()] },
  Button: { label: 'Button', icon: 'ui-button', about: 'Can be pressed', create: { text: 'Button' }, fields: [...words, align('center'), ...box('#3A4256', 6, 10), autofocus] },
  Picture: { label: 'Picture', icon: 'ui-picture', about: 'An image on the screen', create: {}, fields: [file('texture', 'Image', 'texture'), ...box()] },
  Panel: { label: 'Panel', icon: 'ui-panel', about: 'A box for others', create: { width: 240, height: 160, background: '#1C1F26' }, fields: box('#20242F') },
  Row: { label: 'Row', icon: 'ui-row', about: 'Puts what is in it side by side', create: { gap: 8 }, fields: [gap(), ...box()] },
  Column: { label: 'Column', icon: 'ui-column', about: 'Puts what is in it below each other', create: { gap: 8 }, fields: [gap(), ...box()] },
  Grid: { label: 'Grid', icon: 'ui-grid', about: 'Rows and columns', create: { gap: 8 }, fields: [number('columns', 'Columns', 2, { min: 1, step: 1 }), gap(), ...box()] },
  ScrollArea: { label: 'Scroll area', icon: 'ui-scroll', about: 'A longer list in a small space', create: { width: 240, height: 200 }, fields: [color('color', 'Color of the bar'), ...box()] },
  Toggle: { label: 'Toggle', icon: 'ui-toggle', about: 'On or off', create: { text: 'Toggle' }, fields: [boolean('checked', 'Checked', false), ...words, gap('Gap', 'Between the box and the words. With 0, it comes from the font size'), ...box(undefined, 6), autofocus] },
  Slider: { label: 'Slider', icon: 'ui-slider', about: 'A bar that can be dragged', create: { value: 0.5, width: 200, height: 20 }, fields: [...range, number('stepSize', 'Step', 0, { min: 0, tip: 'It goes from one multiple of this to the next. 0 is any number' }), color('color', 'Color'), ...box('#3A4256', 6), autofocus] },
  ProgressBar: { label: 'Progress bar', icon: 'ui-progress', about: 'Shows a number, such as health', create: { value: 0.6, width: 200, height: 16 }, fields: [...range, color('color', 'Color'), ...box('#20242F', 6)] },
  TextInput: {
    label: 'Text input', icon: 'ui-input', about: 'A line to type in', create: { width: 220, height: 36 },
    fields: [words[0]!, { key: 'placeholder', label: 'Placeholder', kind: 'text', tip: 'What it shows while it is empty' }, { key: 'maxLength', label: 'Letters at most', kind: 'number', min: 1, step: 1 }, ...words.slice(1), ...box('#14171F', 6, 8), autofocus],
  },
};
export const ELEMENT_ORDER = Object.keys(ELEMENTS) as UiType[];

/** `nineSlice` as "Nine slice". */
export const wordsOf = (name: string): string => name.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`).replace(/^./, (letter) => letter.toUpperCase());

/** Angles are radians in files and degrees in the editor. */
export const toShown = (value: number, unit?: string): number => (unit === '°' ? (value * 180) / Math.PI : value);
export const fromShown = (value: number, unit?: string): number => (unit === '°' ? (value * Math.PI) / 180 : value);

/** What says most about what a node is for comes first. */
export const KIND_ORDER: readonly PartName[] = ['camera', 'tilemap', 'particles', 'text', 'parallax', 'light', 'sprite', 'body', 'audio', 'drawing', 'trail', 'navmesh', 'path', 'timeline'];

const SHORT: Partial<Readonly<Record<PartName, string>>> = { body: 'Physics', camera: 'Camera2D', tilemap: 'Tilemap', audio: 'Audio' };

/** What a node is called in the tree. */
export function typeOf(def: NodeDef): { readonly label: string; readonly icon: IconName } {
  if (def.prefab !== undefined) return { label: 'Prefab', icon: 'prefab' };
  if (isUiType(def.type)) return ELEMENTS[def.type];
  const has = partsOf(def);
  const name = KIND_ORDER.find((each) => has.includes(each));
  if (name !== undefined) return { label: SHORT[name] ?? PARTS[name].label, icon: PARTS[name].icon };
  return def.script === undefined ? { label: 'Node2D', icon: 'node' } : { label: 'Script', icon: 'node-script' };
}

const COMMON_SHAPE: readonly Field[] = [
  { key: 'offset', label: 'Offset', kind: 'pair', default: [0, 0], unit: 'm', step: 0.05 }, number('angle', 'Angle', 0, { unit: '°' }),
  number('density', 'Density', 1, { unit: 'kg/m²', min: 0, step: 0.1 }), number('friction', 'Friction', 0.4, { min: 0, step: 0.05, digits: 2 }), number('bounce', 'Bounce', 0, { min: 0, step: 0.05, digits: 2 }),
  number('rollingResistance', 'Roll resistance', 0, { min: 0, step: 0.05 }), number('surfaceSpeed', 'Belt speed', 0, { unit: 'm/s', step: 0.1 }),
  boolean('trigger', 'Trigger', false, { tip: 'Detects overlap only' }), boolean('oneWay', 'One way', false, { tip: 'Can be jumped through from below' }),
  { key: 'category', label: 'Category', kind: 'category', default: 'Default' }, { key: 'collidesWith', label: 'Collides with', kind: 'categories' },
];
const size = (key: string, label: string): Field => ({ key, label, kind: 'number', unit: 'm', min: 0.01, step: 0.05 });

export const SHAPE_FIELDS: Readonly<Record<string, readonly Field[]>> = {
  box: [size('width', 'Width'), size('height', 'Height'), ...COMMON_SHAPE],
  circle: [size('radius', 'Radius'), ...COMMON_SHAPE],
  capsule: [size('radius', 'Radius'), size('height', 'Height'), ...COMMON_SHAPE],
  polygon: COMMON_SHAPE,
  chain: [boolean('loop', 'Closed', false), ...COMMON_SHAPE],
};
